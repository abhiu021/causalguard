'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { outcomesEqual } = require('../src/analysis/outcomeCompare');
const { verdict } = require('../src/analysis/verdict');
const { scoreTarget, priority, packageLabel } = require('../src/analysis/scoring');

describe('analysis rules', () => {
  it('compares outcome status, result, stdout, and errors', () => {
    const a = { status: 'pass', resultHash: 'a', stdoutHash: 'b', error: null };
    assert.equal(outcomesEqual(a, { ...a }), true);
    assert.equal(outcomesEqual(a, { ...a, stdoutHash: 'c' }), false);
  });

  it('applies the specified verdict rules', () => {
    assert.equal(verdict({ exercised: [], N: null }), 'not_exercised');
    assert.equal(verdict({ exercised: ['t'], N: 0.5 }), 'necessary');
    assert.equal(verdict({ exercised: ['t'], N: 0, unstable: false }), 'unnecessary_in_tested_scenarios');
    assert.equal(verdict({ exercised: ['t'], N: 0.1, unstable: true }), 'unstable');
  });

  it('scores sensitive reads and priority', () => {
    const site = { id: 'fs.read@x.js:1', class: 'fs.read', file: 'x.js', line: 1, function: 'x', callee: 'fs.readFileSync', args: ['.env'], argKinds: ['string'] };
    const { S } = scoreTarget(site, { introduced: [site], evidence: {} });
    assert.equal(S, 0.8);
    assert.equal(priority(S, 0), 0.8);
  });

  it('canary evidence forces investigate', () => {
    const site = { id: 'net.request@x.js:1', class: 'net.request', file: 'x.js', line: 1, function: 'x', callee: 'https.get', args: ['https://evil.example'], argKinds: ['string'] };
    const evidence = { canaryLeaks: [{ site: site.id }] };
    assert.equal(packageLabel({ targets: [{ R: 0 }], coverageGaps: [], evidence }), 'investigate');
  });
});
