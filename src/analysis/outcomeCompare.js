'use strict';

function messagePrefix(message, n = 80) {
  if (!message) {
    return '';
  }
  return String(message).slice(0, n);
}

function errorClass(error) {
  if (!error) {
    return null;
  }
  if (typeof error === 'string') {
    return error;
  }
  return error.class || error.name || null;
}

/**
 * Outcome equality: status, error class + message prefix, resultHash, stdoutHash.
 */
function outcomesEqual(a, b) {
  if (!a && !b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  if (a.status !== b.status) {
    return false;
  }
  if ((a.resultHash || '') !== (b.resultHash || '')) {
    return false;
  }
  if ((a.stdoutHash || '') !== (b.stdoutHash || '')) {
    return false;
  }
  const ae = a.error;
  const be = b.error;
  if (!ae && !be) {
    return true;
  }
  if (Boolean(ae) !== Boolean(be)) {
    return false;
  }
  if (errorClass(ae) !== errorClass(be)) {
    return false;
  }
  const am = typeof ae === 'object' ? ae.message : ae;
  const bm = typeof be === 'object' ? be.message : be;
  return messagePrefix(am) === messagePrefix(bm);
}

function testMapsEqual(leftTests = {}, rightTests = {}) {
  const names = new Set([...Object.keys(leftTests), ...Object.keys(rightTests)]);
  for (const name of names) {
    if (!outcomesEqual(leftTests[name], rightTests[name])) {
      return false;
    }
  }
  return true;
}

function stableTestsFromBaselines(baselineRuns = []) {
  if (baselineRuns.length === 0) {
    return { stableTests: {}, flaky: [] };
  }
  const names = new Set();
  for (const run of baselineRuns) {
    for (const name of Object.keys((run.outcomes && run.outcomes.tests) || {})) {
      names.add(name);
    }
  }
  const stableTests = {};
  const flaky = [];
  const first = baselineRuns[0].outcomes.tests || {};
  for (const name of names) {
    const allMatch = baselineRuns.every((run) =>
      outcomesEqual((run.outcomes.tests || {})[name], first[name]),
    );
    if (allMatch && first[name]) {
      stableTests[name] = first[name];
    } else {
      flaky.push(name);
    }
  }
  return { stableTests, flaky };
}

function interventionStable(runs = []) {
  if (runs.length === 0) {
    return { stable: false, tests: {} };
  }
  const first = runs[0].outcomes && runs[0].outcomes.tests ? runs[0].outcomes.tests : {};
  const stable = runs.every((run) => testMapsEqual((run.outcomes && run.outcomes.tests) || {}, first));
  return { stable, tests: first };
}

module.exports = {
  outcomesEqual,
  testMapsEqual,
  stableTestsFromBaselines,
  interventionStable,
  messagePrefix,
};
