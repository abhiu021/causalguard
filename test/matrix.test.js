'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildMatrix } = require('../src/plan/matrixBuilder');

describe('intervention matrix', () => {
  it('creates 3 baselines, site/class/all runs, and repeats interventions twice', () => {
    const introduced = [{ id: 'fs.read@x.js:1', class: 'fs.read', file: 'x.js', line: 1 }];
    const matrix = buildMatrix({ introduced, exercisedIds: new Set(['fs.read@x.js:1']) });
    assert.equal(matrix.runs.filter((r) => r.kind === 'baseline').length, 3);
    assert.equal(matrix.runs.filter((r) => r.kind === 'site').length, 2);
    assert.equal(matrix.runs.filter((r) => r.kind === 'class').length, 2);
    assert.equal(matrix.runs.filter((r) => r.kind === 'all').length, 2);
  });

  it('skips unexercised sites', () => {
    const introduced = [{ id: 'fs.read@x.js:1', class: 'fs.read', file: 'x.js', line: 1 }];
    const matrix = buildMatrix({ introduced, exercisedIds: new Set() });
    assert.equal(matrix.runs.filter((r) => r.kind === 'site').length, 0);
    assert.equal(matrix.skippedUnexercised.length, 1);
  });
});
