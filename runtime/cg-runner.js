'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const { storage, setPkgRoot } = require('./callsite');
const { reset, getTests } = require('./cg-harness');

const DEFAULT_TIMEOUT_MS = 5000;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function canonicalize(value, seen = new WeakSet()) {
  if (value === undefined) {
    return null;
  }
  if (typeof value === 'function') {
    return '[fn]';
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return { type: 'Buffer', hex: value.toString('hex') };
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);
    if (Array.isArray(value)) {
      return value.map((v) => canonicalize(v, seen));
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key], seen);
    }
    return out;
  }
  return value;
}

function hashResult(value) {
  return sha256(JSON.stringify(canonicalize(value)));
}

function installHarnessAlias() {
  const harnessPath = path.join(__dirname, 'cg-harness.js');
  const orig = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, parent, isMain, options) {
    if (request === 'cg-harness') {
      return harnessPath;
    }
    return orig.call(this, request, parent, isMain, options);
  };
}

function walkTests(dir) {
  if (!dir || !fs.existsSync(dir)) {
    return [];
  }
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTests(full));
    } else if (name.endsWith('.test.js')) {
      out.push(full);
    }
  }
  return out;
}

function captureStdout() {
  const orig = process.stdout.write.bind(process.stdout);
  let buf = '';
  process.stdout.write = (chunk, enc, cb) => {
    buf += chunk == null ? '' : String(chunk);
    if (typeof enc === 'function') {
      enc();
      return true;
    }
    if (typeof cb === 'function') {
      cb();
    }
    return true;
  };
  return {
    stop() {
      process.stdout.write = orig;
      return buf;
    },
  };
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`test timeout after ${ms}ms`);
      err.code = 'ETIMEDOUT';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function runOne(entry) {
  const timeout = entry.opts.timeoutMs || DEFAULT_TIMEOUT_MS;
  const cap = captureStdout();
  const started = Date.now();
  let status = 'pass';
  let error = null;
  let result = undefined;
  try {
    const ret = await storage.run({ test: entry.name }, async () =>
      withTimeout(Promise.resolve().then(() => entry.fn()), timeout),
    );
    result = ret;
    if (entry.opts.expectThrow) {
      status = 'fail';
      error = { class: 'AssertionError', message: 'expected throw' };
    }
  } catch (err) {
    if (err && err.code === 'ETIMEDOUT') {
      status = 'timeout';
      error = { class: 'TimeoutError', message: err.message };
    } else if (entry.opts.expectThrow) {
      status = 'pass';
      result = null;
      error = null;
    } else {
      status = 'fail';
      error = {
        class: err && err.name ? err.name : 'Error',
        message: err && err.message ? String(err.message) : String(err),
      };
    }
  }
  const stdout = cap.stop();
  return {
    status,
    error,
    resultHash: hashResult(result),
    stdoutHash: sha256(stdout),
    ms: Date.now() - started,
  };
}

async function runSuite(options = {}) {
  const pkgRoot = path.resolve(options.pkgRoot || process.argv[2] || process.env.CG_PKG_ROOT || process.cwd());
  setPkgRoot(pkgRoot);
  process.env.CG_PKG_ROOT = pkgRoot;
  const testsDir = path.resolve(options.testsDir || process.env.CG_TESTS || path.join(pkgRoot, '..', 'functional'));
  const outDir = path.resolve(options.outDir || process.env.CG_OUT || '/out');
  const runId = process.env.CG_RUN_ID || 'run';
  let block = [];
  try {
    block = JSON.parse(process.env.CG_BLOCK || '[]');
  } catch {
    block = [];
  }
  const scenario = process.env.CG_SCENARIO || 'default';

  installHarnessAlias();
  reset();
  for (const file of walkTests(testsDir)) {
    require(file);
  }

  const tests = {};
  for (const entry of getTests()) {
    tests[entry.name] = await runOne(entry);
  }

  const cg = globalThis.__CG || { traces: [], evidence: { canaryLeaks: [], sinkholed: [] } };
  const outcomes = { runId, scenario, block, tests };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'outcomes.json'), `${JSON.stringify(outcomes, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'trace.json'), `${JSON.stringify(cg.traces || [], null, 2)}\n`);
  fs.writeFileSync(
    path.join(outDir, 'evidence.json'),
    `${JSON.stringify(cg.evidence || { canaryLeaks: [], sinkholed: [] }, null, 2)}\n`,
  );
  return { outcomes, traces: cg.traces, evidence: cg.evidence };
}

if (require.main === module) {
  runSuite()
    .then(() => {
      process.exitCode = 0;
    })
    .catch((err) => {
      process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
      process.exitCode = 2;
    });
}

module.exports = {
  runSuite,
  canonicalize,
  hashResult,
  sha256,
  DEFAULT_TIMEOUT_MS,
};
