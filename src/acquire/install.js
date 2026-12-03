'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { npmBin, npmSpawn } = require('./downloader');

function hasLockfile(packageDir) {
  return (
    fs.existsSync(path.join(packageDir, 'package-lock.json')) ||
    fs.existsSync(path.join(packageDir, 'npm-shrinkwrap.json'))
  );
}

function installEnv() {
  return {
    ...process.env,
    npm_config_ignore_scripts: 'true',
    NPM_CONFIG_IGNORE_SCRIPTS: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
  };
}

/**
 * Install dependencies on the host with scripts disabled.
 * Prefers `npm ci --ignore-scripts` when a lockfile exists, else
 * `npm install --ignore-scripts`. Lifecycle scripts never run.
 */
function installIgnoreScripts(packageDir, options = {}) {
  const dir = path.resolve(packageDir);
  const pkgJson = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgJson)) {
    return { skipped: true, reason: 'no package.json', dir };
  }

  const useCi = hasLockfile(dir) && options.preferCi !== false;
  const args = useCi
    ? ['ci', '--ignore-scripts', '--no-audit', '--no-fund']
    : ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'];

  const result = npmSpawn(args, {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
    env: installEnv(),
  });
  if (result.status !== 0) {
    throw new Error(
      `npm ${args[0]} --ignore-scripts failed in ${dir}: ${result.stderr || result.stdout}`,
    );
  }
  return { skipped: false, command: [npmBin(), ...args], dir, stdout: result.stdout };
}

function installCase(caseDir) {
  const oldDir = path.join(caseDir, 'old');
  const newDir = path.join(caseDir, 'new');
  const results = {};
  if (fs.existsSync(oldDir)) {
    results.old = installIgnoreScripts(oldDir);
  }
  if (fs.existsSync(newDir)) {
    results.new = installIgnoreScripts(newDir);
  }
  return results;
}

module.exports = {
  installIgnoreScripts,
  installCase,
  hasLockfile,
};
