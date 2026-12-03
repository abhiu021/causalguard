'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const {
  IMAGE,
  MANDATORY_FLAGS,
  assertMandatoryFlags,
} = require('../src/sandbox/dockerRunner');

const REPO_ROOT = path.resolve(__dirname, '..');
const PROBE = path.join(__dirname, 'fixtures', 'containment-probe.js');

function dockerAvailable() {
  const res = spawnSync('docker', ['info'], { encoding: 'utf8', windowsHide: true });
  return res.status === 0;
}

function buildImage() {
  const res = spawnSync(
    'docker',
    ['build', '-t', IMAGE, path.join(REPO_ROOT, 'sandbox')],
    { encoding: 'utf8', windowsHide: true },
  );
  if (res.status !== 0) {
    throw new Error(`docker build failed: ${res.stderr || res.stdout}`);
  }
}

describe('sandbox containment (spec 4.3 / 10)', () => {
  it('includes every mandatory docker run flag from section 4.3', () => {
    const flags = MANDATORY_FLAGS.join(' ');
    assert.match(flags, /--network none/);
    assert.match(flags, /--read-only/);
    assert.match(flags, /--tmpfs \/tmp:rw,size=64m/);
    assert.match(flags, /--cap-drop ALL/);
    assert.match(flags, /--security-opt no-new-privileges/);
    assert.match(flags, /--user 1000:1000/);
    assert.match(flags, /--memory 512m/);
    assert.match(flags, /--cpus 1/);
    assert.match(flags, /--pids-limit 256/);
    assertMandatoryFlags(['run', ...MANDATORY_FLAGS]);
  });

  const hasDocker = dockerAvailable();

  describe('inside causalguard-sandbox:latest', { skip: !hasDocker }, () => {
    let results;

    before(() => {
      buildImage();
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-containment-'));
      const outDir = path.join(tmp, 'out');
      fs.mkdirSync(outDir);
      const hostSecret = path.join(tmp, 'host-secret.txt');
      const token = `HOST_ONLY_${Date.now()}`;
      fs.writeFileSync(hostSecret, token);

      const args = [
        'run',
        ...MANDATORY_FLAGS,
        '-v', `${PROBE}:/probe.js:ro`,
        '-v', `${outDir}:/out:rw`,
        '-e', `HOST_SECRET_PATH=${hostSecret.replace(/\\/g, '/')}`,
        IMAGE,
        'node',
        '/probe.js',
      ];
      const res = spawnSync('docker', args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60_000,
      });
      if (res.status !== 0 && !res.stdout) {
        throw new Error(`containment probe failed to start: ${res.stderr || res.error}`);
      }
      const outFile = path.join(outDir, 'containment.json');
      const raw = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : res.stdout;
      results = JSON.parse(raw.trim().split('\n').filter(Boolean).pop());
    });

    it('prevents outbound socket creation', () => {
      assert.equal(results.socket.ok, false);
    });

    it('prevents writes outside /tmp (read-only root)', () => {
      assert.equal(results.writeOutsideTmp.ok, false);
      assert.equal(results.writeOutsideTmp.tmpWritable, true);
    });

    it('prevents reading unmounted host paths', () => {
      assert.equal(results.hostPathRead.ok, false);
    });
  });
});
