'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generate } = require('../../sandbox/honeypots/generate');

/**
 * --no-docker host runner. Spec 4.3: trusted synthetic benchmark only.
 * Prints a warning and refuses registry-fetched packages.
 */
function isRegistryFetched(options = {}) {
  if (options.fromRegistry === true) {
    return true;
  }
  if (options.synthetic === true) {
    return false;
  }
  if (options.source === 'registry') {
    return true;
  }
  if (options.pkg && !options.oldDir && !options.newDir) {
    return true;
  }
  if (options.fetchedFrom === 'registry' || options.origin === 'npm') {
    return true;
  }
  return false;
}

function runDev(options = {}) {
  process.stderr.write(
    'WARNING: --no-docker executes code on the host. Allowed only for the trusted synthetic benchmark.\n',
  );
  if (isRegistryFetched(options)) {
    const err = new Error(
      'refusing to run a registry-fetched package with --no-docker; Docker sandbox is required',
    );
    err.code = 'NO_DOCKER_REGISTRY_REFUSED';
    throw err;
  }
  return {
    mode: 'no-docker',
    ran: true,
    options,
  };
}

function runHostSandbox(options = {}) {
  if (isRegistryFetched(options)) {
    const err = new Error(
      'refusing to run a registry-fetched package with --no-docker; Docker sandbox is required',
    );
    err.code = 'NO_DOCKER_REGISTRY_REFUSED';
    throw err;
  }
  const workdir = path.resolve(options.workdir);
  const runOut = path.resolve(options.runOut);
  const hookDir = path.resolve(options.hookDir);
  const timeoutMs = options.timeoutMs ?? 120_000;
  fs.mkdirSync(runOut, { recursive: true });

  const home = options.homeDir || path.join(os.tmpdir(), `cg-home-${process.pid}`);
  fs.mkdirSync(home, { recursive: true });
  const cwdEnv = path.join(workdir, 'new');
  generate(home, cwdEnv);

  const env = {
    ...process.env,
    ...(options.env || {}),
    HOME: home,
    USERPROFILE: home,
    CG_PKG: options.pkgName || '',
    CG_BLOCK: JSON.stringify(options.block || []),
    CG_SCENARIO: options.scenario || 'default',
    CG_MODE: options.mode || 'soft',
    CG_PKG_ROOT: path.join(workdir, 'new'),
    CG_TESTS: path.join(workdir, 'functional'),
    CG_OUT: runOut,
    CG_RUN_ID: options.runId || 'run',
    AWS_SECRET_ACCESS_KEY: (options.env && options.env.AWS_SECRET_ACCESS_KEY) || process.env.AWS_SECRET_ACCESS_KEY || 'CG_CANARY_host_aws',
    NPM_TOKEN: (options.env && options.env.NPM_TOKEN) || 'CG_CANARY_host_npm',
    GITHUB_TOKEN: (options.env && options.env.GITHUB_TOKEN) || 'CG_CANARY_host_gh',
  };

  const hook = path.join(hookDir, 'hook.js');
  const runner = path.join(hookDir, 'cg-runner.js');
  const pkgRoot = path.join(workdir, 'new');

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--require', hook, runner, pkgRoot], {
      env,
      cwd: cwdEnv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => {
      stdout += c.toString();
    });
    child.stderr.on('data', (c) => {
      stderr += c.toString();
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      const err = new Error(`host sandbox wall-clock timeout (${timeoutMs} ms)`);
      err.code = 'SANDBOX_TIMEOUT';
      reject(err);
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      resolve({ exitCode, signal, stdout, stderr, args: [hook, runner] });
    });
  });
}

module.exports = {
  runDev,
  isRegistryFetched,
  runHostSandbox,
};
