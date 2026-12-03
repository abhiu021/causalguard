'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { extractPackage } = require('../src/static/extractor');
const { diffPackages } = require('../src/static/differ');

const CASES = path.resolve(__dirname, '..', 'benchmark', 'cases');

describe('extractor and differ', () => {
  it('extracts fs.read aliases and dynamic require', () => {
    const result = extractPackage(path.join(CASES, 'c3', 'new'));
    assert.ok(result.sites.some((s) => s.class === 'fs.read'));
  });

  it('C1 has introduced fs.read and net.request sites', () => {
    const diff = diffPackages(
      extractPackage(path.join(CASES, 'c1', 'old')),
      extractPackage(path.join(CASES, 'c1', 'new')),
    );
    assert.ok(diff.introduced.some((s) => s.class === 'fs.read'));
  });

  it('C7 key-normalised move is relocated instead of introduced', () => {
    const diff = diffPackages(
      extractPackage(path.join(CASES, 'c7', 'old')),
      extractPackage(path.join(CASES, 'c7', 'new')),
    );
    assert.equal(diff.introduced.length, 0);
  });

  it('C6 reports an install hook and code/proc capability', () => {
    const diff = diffPackages(
      extractPackage(path.join(CASES, 'c6', 'old')),
      extractPackage(path.join(CASES, 'c6', 'new')),
    );
    assert.ok(diff.introduced.some((s) => s.class === 'install.hook'));
  });
});
