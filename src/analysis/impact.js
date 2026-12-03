'use strict';

const { outcomesEqual, stableTestsFromBaselines, interventionStable } = require('./outcomeCompare');

function tracesForTest(traces = [], testName) {
  return traces.filter((t) => t.test === testName);
}

function traceHitsTarget(entry, target) {
  if (!entry) {
    return false;
  }
  if (target.kind === 'class' || (!target.id && target.class && !target.file)) {
    return entry.class === (target.class || target.target);
  }
  if (target.id && entry.site === target.id) {
    return true;
  }
  if (target.target && (entry.site === target.target || entry.class === target.target)) {
    return true;
  }
  if (target.file != null && target.line != null) {
    return entry.site === `${target.class}@${target.file}:${target.line}`;
  }
  return false;
}

function exercisedTests(stableTests, baselineTraces, target) {
  const names = [];
  for (const testName of Object.keys(stableTests)) {
    const hits = tracesForTest(baselineTraces, testName).some((e) => traceHitsTarget(e, target));
    if (hits) {
      names.push(testName);
    }
  }
  return names;
}

function changedTests(exercised, baselineTests, interventionTests) {
  const changed = [];
  for (const name of exercised) {
    if (!outcomesEqual(baselineTests[name], interventionTests[name])) {
      changed.push(name);
    }
  }
  return changed;
}

function spillTests(stableTests, exercised, baselineTests, interventionTests) {
  const exercisedSet = new Set(exercised);
  const spill = [];
  for (const name of Object.keys(stableTests)) {
    if (exercisedSet.has(name)) {
      continue;
    }
    if (!outcomesEqual(baselineTests[name], interventionTests[name])) {
      spill.push(name);
    }
  }
  return spill;
}

function necessity(changed, exercised) {
  if (!exercised.length) {
    return null;
  }
  return changed.length / exercised.length;
}

function computeImpact({
  target,
  baselineRuns,
  interventionRuns,
  baselineTraces,
}) {
  const { stableTests, flaky } = stableTestsFromBaselines(baselineRuns);
  const traces = baselineTraces || [];
  const exercised = exercisedTests(stableTests, traces, target);
  const { stable, tests: intTests } = interventionStable(interventionRuns || []);
  if (!stable) {
    return {
      target,
      exercised,
      changed: [],
      spill: [],
      N: exercised.length ? null : null,
      unstable: true,
      flaky,
      stableTests: Object.keys(stableTests),
    };
  }
  const changed = changedTests(exercised, stableTests, intTests);
  const spill = spillTests(stableTests, exercised, stableTests, intTests);
  const N = necessity(changed, exercised);
  return {
    target,
    exercised,
    changed,
    spill,
    N,
    unstable: false,
    flaky,
    stableTests: Object.keys(stableTests),
  };
}

module.exports = {
  computeImpact,
  exercisedTests,
  changedTests,
  spillTests,
  necessity,
  traceHitsTarget,
};
