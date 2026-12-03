'use strict';

const { scoreSite, sourceSinkFns } = require('../analysis/scoring');

/**
 * Static-only detector: flag any introduced sensitive site (conservative).
 * Sites with S >= 0.5 are high-confidence static findings.
 */
function staticOnlyDetect(introduced = [], extra = {}) {
  const sourceSink = sourceSinkFns(introduced);
  return introduced.map((site) => {
    const S = scoreSite(site, {
      sourceAndSink: sourceSink.has(site.function),
      canaryLeak: false,
      obfuscation: extra.obfuscation,
    });
    return { site, S, flag: true, high: S >= 0.5 };
  });
}

function staticOnlyLabel(findings) {
  if (!findings.length) {
    return 'review_low';
  }
  return 'investigate';
}

function staticPlusTraceLabel(introduced, exercisedIds, scoreFn) {
  const findings = staticOnlyDetect(introduced);
  const exercisedHigh = findings.filter((f) => (exercisedIds.has(f.site.id) || exercisedIds.has(f.site.key)) && f.S >= 0.5);
  const gapHigh = findings.filter((f) => !(exercisedIds.has(f.site.id) || exercisedIds.has(f.site.key)) && f.S >= 0.7);
  if (exercisedHigh.length || gapHigh.length) {
    return 'investigate';
  }
  if (!findings.length) {
    return 'review_low';
  }
  return 'review_low';
}

module.exports = {
  staticOnlyDetect,
  staticOnlyLabel,
  staticPlusTraceLabel,
};
