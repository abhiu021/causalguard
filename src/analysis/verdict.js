'use strict';

/**
 * Verdict rules (spec 4.4):
 * exercised empty -> not_exercised
 * N > 0 -> necessary
 * N == 0 and stable -> unnecessary_in_tested_scenarios
 * non-deterministic -> unstable
 * strict-only breakage -> handled_gracefully
 */
function verdict(impact, options = {}) {
  if (!impact) {
    return 'not_exercised';
  }
  if (impact.unstable) {
    return 'unstable';
  }
  const exercisedCount = (impact.exercised || []).length;
  if (exercisedCount === 0) {
    return 'not_exercised';
  }
  if (impact.N > 0) {
    return 'necessary';
  }
  if (options.strictBreaks && !(impact.N > 0)) {
    return 'handled_gracefully';
  }
  if (impact.N === 0) {
    return 'unnecessary_in_tested_scenarios';
  }
  return 'not_exercised';
}

function attachStrict(softVerdict, strictImpact) {
  if (!strictImpact || strictImpact.unstable) {
    return { verdict: softVerdict, strictModeResult: null };
  }
  if (softVerdict === 'unnecessary_in_tested_scenarios' && strictImpact.N > 0) {
    return { verdict: 'unnecessary_in_tested_scenarios', strictModeResult: 'handled_gracefully' };
  }
  if (softVerdict === 'necessary') {
    return { verdict: 'necessary', strictModeResult: strictImpact.N > 0 ? 'breaks_strict' : 'soft_only' };
  }
  return { verdict: softVerdict, strictModeResult: null };
}

module.exports = { verdict, attachStrict };
