'use strict';

const ENV_NAME_RE = /key|token|secret|pass|aws|npm/i;
const SENSITIVE_PATH_RE = /\.env|\.ssh|\.npmrc|id_rsa|\/etc\/passwd|credentials/i;
const ENCODED_RE = /^(?:[A-Za-z0-9+/]{16,}={0,2}|[0-9a-fA-F]{16,})$/;
const INSTALL_CMD_RE = /\b(curl|wget|node|bash|sh|npx|python|chmod|http|https)\b/i;

function argBlob(site) {
  return (site.args || []).filter((a) => a != null).map(String).join(' ');
}

function isLoopbackHost(host) {
  if (!host) {
    return false;
  }
  const h = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0:0:0:0:0:0:0:1';
}

function hostFromArg(value) {
  if (!value || typeof value !== 'string') {
    return null;
  }
  try {
    if (/^https?:\/\//i.test(value)) {
      return new URL(value).hostname;
    }
  } catch {
    return null;
  }
  if (/^[a-z0-9.-]+$/i.test(value) && value.includes('.')) {
    return value;
  }
  return null;
}

function looksEncoded(site) {
  if (site.dynamic) {
    return true;
  }
  const kinds = site.argKinds || [];
  if (kinds.includes('dynamic') || kinds.includes('identifier')) {
    return true;
  }
  return (site.args || []).some((a) => typeof a === 'string' && ENCODED_RE.test(a));
}

function looksObfuscated(site, extra = {}) {
  if (looksEncoded(site)) {
    return true;
  }
  const blob = `${site.callee || ''} ${argBlob(site)} ${extra.sourceSnippet || ''}`;
  if (/Buffer\.from\s*\(|atob\s*\(|fromCharCode|\\x[0-9a-f]{2}/i.test(blob)) {
    return true;
  }
  if (/'chil'\s*\+\s*'d_process'|"fs"\s*\+\s*"\s*"/.test(blob) || /\+\s*['"](fs|net|http|child_process)/.test(blob)) {
    return true;
  }
  return Boolean(extra.obfuscation);
}

function isHardcodedExternalHost(site) {
  for (const a of site.args || []) {
    const host = hostFromArg(a);
    if (host && !isLoopbackHost(host)) {
      return true;
    }
  }
  return false;
}

function basePoints(site) {
  const cls = site.class;
  const blob = argBlob(site);
  if (cls === 'env.read' && (site.args || []).some((a) => typeof a === 'string' && ENV_NAME_RE.test(a))) {
    return 0.7;
  }
  if (cls === 'fs.read' && SENSITIVE_PATH_RE.test(blob)) {
    return 0.8;
  }
  if (cls === 'net.request' && isHardcodedExternalHost(site)) {
    return 0.6;
  }
  if ((cls === 'proc.exec' || cls === 'code.eval') && looksEncoded(site)) {
    return 0.6;
  }
  if (cls === 'install.hook' && INSTALL_CMD_RE.test(blob)) {
    return 0.6;
  }
  return 0.3;
}

function evidenceFlags(site, extra = {}) {
  const flags = [];
  const blob = argBlob(site);
  if (site.class === 'fs.read' && SENSITIVE_PATH_RE.test(blob)) {
    flags.push('reads sensitive path');
    if (/\.env/.test(blob)) {
      flags.push('reads .env');
    }
  }
  if (site.class === 'env.read') {
    flags.push(`env.read ${(site.args || []).join(',')}`);
  }
  if (site.class === 'net.request' && isHardcodedExternalHost(site)) {
    flags.push('hardcoded non-package host');
  }
  if (looksObfuscated(site, extra)) {
    flags.push('obfuscation');
  }
  if (extra.canaryLeak) {
    flags.push('canary leak');
  }
  if (extra.sourceAndSink) {
    flags.push('source and sink in same function');
  }
  return flags;
}

function scoreSite(site, extra = {}) {
  let S = basePoints(site);
  if (extra.sourceAndSink) {
    S += 0.2;
  }
  if (looksObfuscated(site, extra)) {
    S += 0.1;
  }
  if (extra.canaryLeak) {
    S = 1.0;
  }
  if (S > 1) {
    S = 1;
  }
  return S;
}

function sourceSinkFns(sites) {
  const byFn = new Map();
  for (const site of sites) {
    const fn = site.function || '';
    if (!byFn.has(fn)) {
      byFn.set(fn, { source: false, sink: false });
    }
    const rec = byFn.get(fn);
    if (site.class === 'fs.read' || site.class === 'env.read') {
      rec.source = true;
    }
    if (site.class === 'net.request' || site.class === 'proc.exec') {
      rec.sink = true;
    }
  }
  const fns = new Set();
  for (const [fn, rec] of byFn) {
    if (rec.source && rec.sink) {
      fns.add(fn);
    }
  }
  return fns;
}

function canarySites(evidence = {}) {
  const set = new Set();
  for (const leak of evidence.canaryLeaks || []) {
    if (leak.site) {
      set.add(leak.site);
    }
  }
  return set;
}

function scoreTarget(target, { introduced = [], evidence = {} } = {}) {
  const members = target.kind === 'class'
    ? introduced.filter((s) => s.class === target.class)
    : introduced.filter((s) => s.id === target.id || s.id === target.target || s === target);
  const sites = members.length ? members : target.class || target.file ? [target] : [];
  const sourceSink = sourceSinkFns(introduced);
  const leaks = canarySites(evidence);
  let S = 0;
  const flags = [];
  for (const site of sites.length ? sites : [target]) {
    const extra = {
      sourceAndSink: sourceSink.has(site.function),
      canaryLeak: leaks.has(site.id) || leaks.has(target.id) || leaks.has(target.target),
    };
    S = Math.max(S, scoreSite(site, extra));
    flags.push(...evidenceFlags(site, extra));
  }
  if ((evidence.canaryLeaks || []).length && (target.kind === 'class' ? sites.some((s) => leaks.has(s.id)) : leaks.has(target.id) || leaks.has(target.target))) {
    S = 1.0;
  }
  return { S, evidence: [...new Set(flags)] };
}

function priority(S, N) {
  if (N == null) {
    return null;
  }
  return S * (1 - N);
}

function coverageGapPriority(S) {
  return S;
}

function packageLabel({ targets = [], coverageGaps = [], evidence = {} }) {
  const canary = (evidence.canaryLeaks || []).length > 0;
  if (canary) {
    return 'investigate';
  }
  for (const t of targets) {
    if ((t.R || 0) >= 0.5) {
      return 'investigate';
    }
  }
  for (const g of coverageGaps) {
    if ((g.S || 0) >= 0.7) {
      return 'investigate';
    }
  }
  return 'review_low';
}

module.exports = {
  basePoints,
  scoreSite,
  scoreTarget,
  priority,
  coverageGapPriority,
  packageLabel,
  sourceSinkFns,
  looksObfuscated,
  isHardcodedExternalHost,
  evidenceFlags,
};
