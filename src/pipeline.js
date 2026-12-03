'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { acquireCase } = require('./acquire/downloader');
const { installCase } = require('./acquire/install');
const { extractPackage } = require('./static/extractor');
const { diffPackages } = require('./static/differ');
const { buildMatrix } = require('./plan/matrixBuilder');
const { runSandbox } = require('./sandbox/dockerRunner');
const { runHostSandbox } = require('./sandbox/devRunner');
const { computeImpact } = require('./analysis/impact');
const { verdict, attachStrict } = require('./analysis/verdict');
const { scoreTarget, priority, packageLabel } = require('./analysis/scoring');
const { buildReport, writeJsonReport } = require('./report/jsonReport');
const { writeMarkdownReport } = require('./report/markdownReport');

const REPO_ROOT = path.resolve(__dirname, '..');
const HOOK_DIR = path.join(REPO_ROOT, 'runtime');

function readJson(file, fallback) {
  if (!fs.existsSync(file)) {
    return fallback;
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}

function loadScenarios(file) {
  if (!file || !fs.existsSync(file)) {
    return [{ name: 'default', env: {} }];
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Array.isArray(raw)) {
    return raw;
  }
  if (raw && Array.isArray(raw.scenarios)) {
    return raw.scenarios;
  }
  return [{ name: 'default', env: raw }];
}

function collectExercisedIds(traces, introduced) {
  const ids = new Set();
  const byClassLine = new Map();
  for (const site of introduced) {
    byClassLine.set(`${site.class}@${site.file}:${site.line}`, site);
    byClassLine.set(site.id, site);
  }
  for (const t of traces) {
    if (t.site && byClassLine.has(t.site)) {
      ids.add(t.site);
      ids.add(byClassLine.get(t.site).id);
    }
    for (const site of introduced) {
      if (t.site === site.id) {
        ids.add(site.id);
      }
      if (t.class === site.class && t.site && t.site.startsWith(`${site.class}@${site.file}`)) {
        ids.add(site.id);
      }
    }
  }
  return ids;
}

function mergeEvidence(runs) {
  const canaryLeaks = [];
  const sinkholed = [];
  for (const run of runs) {
    const ev = run.evidence || {};
    canaryLeaks.push(...(ev.canaryLeaks || []));
    sinkholed.push(...(ev.sinkholed || []));
  }
  return { canaryLeaks, sinkholed };
}

function safeRunId(runId) {
  return String(runId).replace(/[^A-Za-z0-9_.@-]/g, '-');
}

async function executeRun(run, ctx) {
  const runOut = path.join(ctx.resultsDir, safeRunId(run.runId));
  fs.mkdirSync(runOut, { recursive: true });
  const common = {
    workdir: ctx.workdir,
    runOut,
    hookDir: HOOK_DIR,
    pkgName: ctx.pkgName,
    block: run.block,
    scenario: run.scenario,
    env: run.env,
    mode: run.mode,
    runId: run.runId,
    fromRegistry: ctx.fromRegistry,
    synthetic: !ctx.fromRegistry,
    timeoutMs: ctx.timeoutMs,
  };
  if (ctx.useDocker) {
    await runSandbox(common);
  } else {
    await runHostSandbox(common);
  }
  return {
    ...run,
    outcomes: readJson(path.join(runOut, 'outcomes.json'), { tests: {} }),
    traces: readJson(path.join(runOut, 'trace.json'), []),
    evidence: readJson(path.join(runOut, 'evidence.json'), { canaryLeaks: [], sinkholed: [] }),
  };
}

async function runAnalyze(opts) {
  const fromRegistry = Boolean(opts.pkg) && !opts.oldDir;
  const useDocker = opts.docker !== false;
  if (!useDocker && fromRegistry) {
    const { runDev } = require('./sandbox/devRunner');
    runDev({ fromRegistry: true, pkg: opts.pkg });
  }

  const caseId = opts.caseId || opts.pkg || path.basename(opts.newDir || opts.oldDir || 'case');
  const acquired = acquireCase({
    workRoot: opts.workRoot || path.join(REPO_ROOT, 'work'),
    caseId,
    pkg: opts.pkg,
    old: opts.old,
    new: opts.new,
    oldDir: opts.oldDir,
    newDir: opts.newDir,
  });
  installCase(acquired.caseDir);

  let testsDir = opts.tests;
  if (!testsDir && opts.newDir) {
    const guess = path.join(path.dirname(path.resolve(opts.newDir)), 'functional');
    if (fs.existsSync(guess)) {
      testsDir = guess;
    }
  }
  if (testsDir && fs.existsSync(testsDir)) {
    copyDir(testsDir, path.join(acquired.caseDir, 'functional'));
  }

  const workdir = acquired.caseDir;
  const oldExtract = extractPackage(acquired.oldDir);
  const newExtract = extractPackage(acquired.newDir);
  const diff = diffPackages(oldExtract, newExtract);

  let scenarios = loadScenarios(opts.scenarios);
  if (!opts.scenarios && opts.newDir) {
    const guess = path.join(path.dirname(path.resolve(opts.newDir)), 'scenarios.json');
    if (fs.existsSync(guess)) {
      scenarios = loadScenarios(guess);
    }
  }

  const outRoot = path.resolve(opts.out || path.join(REPO_ROOT, 'results', caseId));
  fs.mkdirSync(outRoot, { recursive: true });

  const ctx = {
    workdir,
    resultsDir: path.join(outRoot, 'runs'),
    pkgName: opts.pkg || (newExtract.packageJson && newExtract.packageJson.name) || caseId,
    fromRegistry,
    useDocker,
    timeoutMs: opts.timeoutMs || 120000,
  };
  fs.mkdirSync(ctx.resultsDir, { recursive: true });

  const baselineMatrix = buildMatrix({
    introduced: diff.introduced,
    exercisedIds: new Set(),
    scenarios,
    strictPass: false,
    skipUnexercised: true,
  });
  const baselineSpecs = baselineMatrix.runs.filter((r) => r.kind === 'baseline');
  const baselineRuns = [];
  for (const spec of baselineSpecs) {
    baselineRuns.push(await executeRun(spec, ctx));
  }
  const primaryName = (scenarios[0] && scenarios[0].name) || 'default';
  const defaultBaselines = baselineRuns.filter((r) => r.scenario === primaryName);
  const primaryTraces = [];
  for (const run of defaultBaselines.length ? defaultBaselines : baselineRuns) {
    primaryTraces.push(...(run.traces || []));
  }
  const exercisedIds = collectExercisedIds(primaryTraces, diff.introduced);

  const restMatrix = buildMatrix({
    introduced: diff.introduced,
    exercisedIds,
    scenarios,
    strictPass: Boolean(opts.strictPass),
    skipUnexercised: true,
  });
  const restSpecs = restMatrix.runs.filter((r) => r.kind !== 'baseline');
  const restRuns = [];
  for (const spec of restSpecs) {
    restRuns.push(await executeRun(spec, ctx));
  }

  const allRuns = [...baselineRuns, ...restRuns];
  const evidence = mergeEvidence(allRuns);
  const warnings = [];
  const targets = [];
  const coverageGaps = [];

  const byScenario = new Map();
  for (const run of allRuns) {
    if (!byScenario.has(run.scenario)) {
      byScenario.set(run.scenario, []);
    }
    byScenario.get(run.scenario).push(run);
  }

  const primary = scenarios[0] ? scenarios[0].name : 'default';
  const primaryRuns = byScenario.get(primary) || allRuns;
  const bRuns = primaryRuns.filter((r) => r.kind === 'baseline');
  const bTraces = bRuns.flatMap((r) => r.traces || []);

  const { stableTestsFromBaselines } = require('./analysis/outcomeCompare');
  const { stableTests, flaky } = stableTestsFromBaselines(bRuns);
  const testNames = Object.keys((bRuns[0] && bRuns[0].outcomes && bRuns[0].outcomes.tests) || {});

  function runsFor(pred) {
    return primaryRuns.filter(pred);
  }

  for (const site of diff.introduced) {
    const siteRunsSoft = runsFor((r) => r.kind === 'site' && r.mode === 'soft' && r.block[0] === site.id);
    const siteRunsStrict = runsFor((r) => r.kind === 'site' && r.mode === 'strict' && r.block[0] === site.id);
    const target = { ...site, kind: 'site', target: site.id, id: site.id };
    if (!siteRunsSoft.length) {
      const scored = scoreTarget(target, { introduced: diff.introduced, evidence });
      coverageGaps.push({
        target: site.id,
        S: scored.S,
        note: 'never executed by any test',
        coverage_gap_priority: scored.S,
      });
      continue;
    }
    const impact = computeImpact({
      target,
      baselineRuns: bRuns,
      interventionRuns: siteRunsSoft,
      baselineTraces: bTraces,
    });
    const vSoft = verdict(impact);
    let strictModeResult = null;
    if (siteRunsStrict.length) {
      const strictImpact = computeImpact({
        target,
        baselineRuns: bRuns,
        interventionRuns: siteRunsStrict,
        baselineTraces: bTraces,
      });
      const attached = attachStrict(vSoft, strictImpact);
      strictModeResult = attached.strictModeResult;
    }
    const scored = scoreTarget(target, { introduced: diff.introduced, evidence });
    const N = impact.N;
    const R = vSoft === 'not_exercised' || N == null ? null : priority(scored.S, N);
    if ((impact.spill || []).length) {
      warnings.push(`spill on ${site.id}: ${impact.spill.join(', ')}`);
    }
    targets.push({
      target: site.id,
      exercisedBy: (impact.exercised || []).length,
      changed: (impact.changed || []).length,
      N,
      verdict: vSoft,
      S: scored.S,
      R,
      evidence: scored.evidence,
      strictModeResult,
      unstable: impact.unstable || false,
    });
  }

  const classes = [...new Set(diff.introduced.map((s) => s.class))];
  for (const cls of classes) {
    const classRuns = runsFor((r) => r.kind === 'class' && r.mode === 'soft' && r.block[0] === cls);
    if (!classRuns.length) {
      continue;
    }
    const target = { kind: 'class', class: cls, id: cls, target: cls };
    const impact = computeImpact({
      target,
      baselineRuns: bRuns,
      interventionRuns: classRuns,
      baselineTraces: bTraces,
    });
    const vSoft = verdict(impact);
    const scored = scoreTarget(target, { introduced: diff.introduced, evidence });
    const N = impact.N;
    const R = N == null ? null : priority(scored.S, N);
    targets.push({
      target: cls,
      exercisedBy: (impact.exercised || []).length,
      changed: (impact.changed || []).length,
      N,
      verdict: vSoft,
      S: scored.S,
      R,
      evidence: scored.evidence,
      strictModeResult: null,
      unstable: impact.unstable || false,
    });
  }

  const label = packageLabel({ targets, coverageGaps, evidence });
  const notTested = [
    scenarios.length === 1 && scenarios[0].name === 'default' ? 'scenarios other than default' : null,
    'install scripts executed',
    `async frames lost: ${bTraces.filter((t) => t.unattributed).length}`,
  ].filter(Boolean);

  const report = buildReport({
    package: ctx.pkgName,
    old: opts.old || oldExtract.packageJson && oldExtract.packageJson.version,
    new: opts.new || newExtract.packageJson && newExtract.packageJson.version,
    label,
    introduced: diff.introduced,
    targets,
    coverageGaps,
    warnings,
    testSummary: { total: testNames.length, stable: Object.keys(stableTests).length, flaky: flaky.length },
    notTested,
  });
  writeJsonReport(report, outRoot);
  writeMarkdownReport(report, outRoot);
  fs.writeFileSync(path.join(outRoot, 'diff.json'), `${JSON.stringify(diff, null, 2)}\n`);
  return { report, diff, outRoot, evidence };
}

module.exports = { runAnalyze };
