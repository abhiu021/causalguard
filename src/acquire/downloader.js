'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const tar = require('tar');

function npmBin() {
  if (process.platform !== 'win32') {
    return 'npm';
  }
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return fs.existsSync(cli) ? cli : 'npm.cmd';
}

function npmSpawn(args, options = {}) {
  const bin = npmBin();
  if (process.platform === 'win32' && bin.endsWith('npm-cli.js')) {
    return spawnSync(process.execPath, [bin, ...args], options);
  }
  return spawnSync(bin, args, options);
}

function shouldCopy(src) {
  const parts = src.split(path.sep);
  return !parts.includes('node_modules') && !parts.includes('.git');
}

function copyLocalDir(src, dest) {
  const resolved = path.resolve(src);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`local package directory not found: ${src}`);
  }
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(resolved, dest, { recursive: true, force: true, filter: shouldCopy });
  return dest;
}

function npmPack(spec, tarballDir) {
  fs.mkdirSync(tarballDir, { recursive: true });
  const result = npmSpawn(['pack', spec, '--pack-destination', tarballDir], {
    encoding: 'utf8',
    windowsHide: true,
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`npm pack failed for ${spec}: ${result.stderr || result.stdout}`);
  }
  const lines = (result.stdout || '')
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const filename = lines[lines.length - 1];
  if (!filename) {
    throw new Error(`npm pack produced no tarball name for ${spec}`);
  }
  const tarball = path.join(tarballDir, path.basename(filename));
  if (!fs.existsSync(tarball)) {
    throw new Error(`npm pack tarball missing: ${tarball}`);
  }
  return tarball;
}

function extractTarball(tarball, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  tar.x({
    file: tarball,
    cwd: destDir,
    strip: 1,
    sync: true,
  });
  return destDir;
}

function fetchInto({ spec, destDir, tarballDir }) {
  fs.mkdirSync(destDir, { recursive: true });
  if (!spec) {
    throw new Error('fetchInto requires spec');
  }
  const looksLikeDir =
    spec.startsWith('.') ||
    spec.startsWith('/') ||
    /^[a-zA-Z]:[\\/]/.test(spec) ||
    fs.existsSync(spec);
  if (looksLikeDir && fs.existsSync(spec) && fs.statSync(spec).isDirectory()) {
    return copyLocalDir(spec, destDir);
  }
  const tarball = npmPack(spec, tarballDir);
  return extractTarball(tarball, destDir);
}

/**
 * Fetch old/new package versions into work/<case>/{tarballs,old,new}.
 * Registry specs use `npm pack <name>@<ver>`; local cases copy directories.
 */
function acquireCase(options = {}) {
  const workRoot = path.resolve(options.workRoot || 'work');
  const caseId = options.caseId || 'case';
  const caseDir = path.join(workRoot, caseId);
  const tarballDir = path.join(caseDir, 'tarballs');
  const oldDest = path.join(caseDir, 'old');
  const newDest = path.join(caseDir, 'new');
  fs.mkdirSync(tarballDir, { recursive: true });

  if (options.oldDir) {
    copyLocalDir(options.oldDir, oldDest);
  } else if (options.pkg && options.old) {
    fetchInto({ spec: `${options.pkg}@${options.old}`, destDir: oldDest, tarballDir });
  } else if (options.oldSpec) {
    fetchInto({ spec: options.oldSpec, destDir: oldDest, tarballDir });
  } else {
    throw new Error('acquireCase requires --old-dir or --pkg/--old');
  }

  if (options.newDir) {
    copyLocalDir(options.newDir, newDest);
  } else if (options.pkg && options.new) {
    fetchInto({ spec: `${options.pkg}@${options.new}`, destDir: newDest, tarballDir });
  } else if (options.newSpec) {
    fetchInto({ spec: options.newSpec, destDir: newDest, tarballDir });
  } else {
    throw new Error('acquireCase requires --new-dir or --pkg/--new');
  }

  return { caseDir, tarballDir, oldDir: oldDest, newDir: newDest };
}

module.exports = {
  npmBin,
  npmSpawn,
  copyLocalDir,
  npmPack,
  extractTarball,
  fetchInto,
  acquireCase,
};
