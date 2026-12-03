'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EXIT } = require('../src/exitCodes');
const { runDev, isRegistryFetched } = require('../src/sandbox/devRunner');

const BIN = path.join(__dirname, '..', 'bin', 'causalguard.js');

function runCli(args, extra = {}) {
  return spawnSync(process.execPath, [BIN, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    ...extra,
  });
}

describe('CLI stubs and exit codes (spec 8)', () => {
  it('analyze --old-dir/--new-dir returns the C1 investigate label', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-cli-'));
    const res = runCli([
      'analyze',
      '--old-dir',
      path.join(__dirname, '..', 'benchmark', 'cases', 'c1', 'old'),
      '--new-dir',
      path.join(__dirname, '..', 'benchmark', 'cases', 'c1', 'new'),
      '--out',
      out,
    ]);
    assert.equal(res.status, EXIT.INVESTIGATE);
  });

  it('analyze with missing inputs exits 2', () => {
    const res = runCli(['analyze']);
    assert.equal(res.status, EXIT.TOOLING);
  });

  it('report exits 10 when label is investigate', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-report-'));
    const file = path.join(dir, 'report.json');
    fs.writeFileSync(file, JSON.stringify({ schema: 'causalguard.report/1', label: 'investigate' }));
    const res = runCli(['report', file, '--format', 'md']);
    assert.equal(res.status, EXIT.INVESTIGATE);
  });

  it('extract --dir prints JSON and exits 0', () => {
    const res = runCli(['extract', '--dir', path.join(__dirname, '..', 'benchmark', 'cases', 'c1', 'new')]);
    assert.equal(res.status, EXIT.OK);
    assert.doesNotThrow(() => JSON.parse(res.stdout));
  });
});

describe('devRunner --no-docker (spec 4.3)', () => {
  it('refuses registry-fetched packages', () => {
    assert.equal(isRegistryFetched({ fromRegistry: true }), true);
    assert.throws(
      () => runDev({ fromRegistry: true, pkg: 'left-pad' }),
      (err) => err.code === 'NO_DOCKER_REGISTRY_REFUSED',
    );
  });

  it('allows trusted synthetic cases', () => {
    const result = runDev({ synthetic: true, fromRegistry: false });
    assert.equal(result.mode, 'no-docker');
  });

  it('analyze --no-docker --pkg exits 2', () => {
    const res = runCli(['analyze', '--pkg', 'left-pad', '--old', '1.0.0', '--new', '1.0.1', '--no-docker']);
    assert.equal(res.status, EXIT.TOOLING);
    assert.match(res.stderr, /refusing to run a registry-fetched package/);
  });
});
