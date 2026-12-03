'use strict';

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const IMAGE = 'causalguard-sandbox:latest';
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Every docker-run flag in spec 4.3 is mandatory.
 * Order matches the spec launch line (plus --rm).
 */
const MANDATORY_FLAGS = Object.freeze([
  '--rm',
  '--network', 'none',
  '--read-only',
  '--tmpfs', '/tmp:rw,size=64m',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--user', '1000:1000',
  '--memory', '512m',
  '--cpus', '1',
  '--pids-limit', '256',
]);

function canary() {
  return `CG_CANARY_${crypto.randomBytes(16).toString('hex')}`;
}

function dockerBind(p) {
  return path.resolve(p);
}

function buildDockerArgs({
  workdir,
  runOut,
  hookDir,
  pkgName,
  block = [],
  scenario = 'default',
  image = IMAGE,
  extraArgs = [],
  command = ['node', '--require', '/cg/hook.js', '/cg/cg-runner.js', '/work/new'],
  name,
  env = {},
  mode = 'soft',
  runId = 'run',
}) {
  if (!workdir || !runOut || !hookDir) {
    throw new Error('dockerRunner requires workdir, runOut, and hookDir');
  }
  const args = [
    'run',
    ...MANDATORY_FLAGS,
    '--name', name,
    '-v', `${dockerBind(workdir)}:/work:ro`,
    '-v', `${dockerBind(runOut)}:/out:rw`,
    '-v', `${dockerBind(hookDir)}:/cg:ro`,
    '-e', `CG_PKG=${pkgName || ''}`,
    '-e', `CG_BLOCK=${JSON.stringify(block)}`,
    '-e', `CG_SCENARIO=${scenario}`,
    '-e', `CG_MODE=${mode}`,
    '-e', 'CG_PKG_ROOT=/work/new',
    '-e', 'CG_TESTS=/work/functional',
    '-e', 'CG_OUT=/out',
    '-e', `CG_RUN_ID=${runId}`,
    '-e', `AWS_SECRET_ACCESS_KEY=${env.AWS_SECRET_ACCESS_KEY || canary()}`,
    '-e', `NPM_TOKEN=${env.NPM_TOKEN || canary()}`,
    '-e', `GITHUB_TOKEN=${env.GITHUB_TOKEN || canary()}`,
  ];
  for (const [k, v] of Object.entries(env)) {
    if (k === 'AWS_SECRET_ACCESS_KEY' || k === 'NPM_TOKEN' || k === 'GITHUB_TOKEN') {
      continue;
    }
    args.push('-e', `${k}=${v}`);
  }
  args.push(...extraArgs, image, ...command);
  return args;
}

/**
 * Launch a hardened sandbox container and enforce a host-side wall-clock kill.
 */
function runSandbox(options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const name = options.name || `cg-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const args = buildDockerArgs({ ...options, name });

  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {
      stdio: options.stdio || ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
    }

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      spawnSync('docker', ['kill', name], { stdio: 'ignore', windowsHide: true });
      child.kill('SIGKILL');
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(Object.assign(err, { code: 'SANDBOX_ERROR' }));
    });

    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        const err = new Error(`sandbox wall-clock timeout (${timeoutMs} ms); docker kill ${name}`);
        err.code = 'SANDBOX_TIMEOUT';
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      if (exitCode !== 0) {
        const err = new Error(`sandbox container exited with code ${exitCode}${stderr ? `: ${stderr.trim()}` : ''}`);
        err.code = 'SANDBOX_ERROR';
        err.stdout = stdout;
        err.stderr = stderr;
        err.exitCode = exitCode;
        reject(err);
        return;
      }
      resolve({
        exitCode,
        signal,
        stdout,
        stderr,
        name,
        args,
      });
    });
  });
}

function assertMandatoryFlags(args) {
  const joined = args.join(' ');
  const required = [
    '--network none',
    '--read-only',
    '--tmpfs /tmp:rw,size=64m',
    '--cap-drop ALL',
    '--security-opt no-new-privileges',
    '--user 1000:1000',
    '--memory 512m',
    '--cpus 1',
    '--pids-limit 256',
  ];
  for (const flag of required) {
    if (!joined.includes(flag)) {
      throw new Error(`missing mandatory docker flag: ${flag}`);
    }
  }
}

function makeTempRunDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-sandbox-'));
  const workdir = path.join(root, 'work');
  const runOut = path.join(root, 'out');
  const hookDir = path.join(root, 'cg');
  fs.mkdirSync(workdir);
  fs.mkdirSync(runOut);
  fs.mkdirSync(hookDir);
  return { root, workdir, runOut, hookDir };
}

module.exports = {
  IMAGE,
  DEFAULT_TIMEOUT_MS,
  MANDATORY_FLAGS,
  buildDockerArgs,
  runSandbox,
  assertMandatoryFlags,
  makeTempRunDirs,
  canary,
};
