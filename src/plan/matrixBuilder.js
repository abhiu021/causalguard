'use strict';

function scenarioList(scenarios) {
  if (!scenarios || !scenarios.length) {
    return [{ name: 'default', env: {} }];
  }
  return scenarios.map((s) => {
    if (typeof s === 'string') {
      return { name: s, env: {} };
    }
    return { name: s.name || s.scenario || 'default', env: s.env || {} };
  });
}

function exercisedIntroduced(introduced, exercisedIds) {
  if (!exercisedIds) {
    return introduced.slice();
  }
  return introduced.filter(
    (s) =>
      exercisedIds.has(s.id) ||
      exercisedIds.has(s.key) ||
      exercisedIds.has(`${s.class}@${s.file}:${s.line}`),
  );
}

/**
 * Spec 4.2:
 * 1. baseline x 3
 * 2. one run per exercised introduced site x 2
 * 3. one run per exercised introduced class x 2
 * 4. all introduced sites blocked x 2
 * 5. optional scenario axis
 * 6. optional --strict-pass
 */
function buildMatrix({
  introduced = [],
  exercisedIds = null,
  scenarios = null,
  strictPass = false,
  skipUnexercised = true,
} = {}) {
  const runs = [];
  const list = scenarioList(scenarios);
  const sites = skipUnexercised && exercisedIds
    ? exercisedIntroduced(introduced, exercisedIds)
    : skipUnexercised && exercisedIds === null
      ? []
      : introduced.slice();

  for (const sc of list) {
    for (let i = 1; i <= 3; i += 1) {
      runs.push({
        kind: 'baseline',
        runId: `baseline-${sc.name}-rep${i}`,
        block: [],
        scenario: sc.name,
        env: sc.env,
        mode: 'soft',
        rep: i,
      });
    }
  }

  function pushInterventions(mode) {
    for (const sc of list) {
      for (const site of sites) {
        for (let i = 1; i <= 2; i += 1) {
          runs.push({
            kind: 'site',
            runId: `intv-${site.id}-${sc.name}-${mode}-rep${i}`,
            block: [site.id],
            target: site,
            scenario: sc.name,
            env: sc.env,
            mode,
            rep: i,
          });
        }
      }
      const classes = [...new Set(sites.map((s) => s.class))];
      for (const cls of classes) {
        for (let i = 1; i <= 2; i += 1) {
          runs.push({
            kind: 'class',
            runId: `intv-class-${cls}-${sc.name}-${mode}-rep${i}`,
            block: [cls],
            target: { kind: 'class', class: cls, id: cls, target: cls },
            scenario: sc.name,
            env: sc.env,
            mode,
            rep: i,
          });
        }
      }
      if (sites.length) {
        for (let i = 1; i <= 2; i += 1) {
          runs.push({
            kind: 'all',
            runId: `intv-all-${sc.name}-${mode}-rep${i}`,
            block: sites.map((s) => s.id),
            scenario: sc.name,
            env: sc.env,
            mode,
            rep: i,
          });
        }
      }
    }
  }

  pushInterventions('soft');
  if (strictPass) {
    pushInterventions('strict');
  }

  const skipped = skipUnexercised
    ? introduced.filter((s) => !sites.some((x) => x.id === s.id))
    : [];

  return { runs, interventionSites: sites, skippedUnexercised: skipped };
}

function splitPhases(matrix) {
  const baselines = matrix.runs.filter((r) => r.kind === 'baseline');
  const rest = matrix.runs.filter((r) => r.kind !== 'baseline');
  return { baselines, rest };
}

module.exports = {
  buildMatrix,
  splitPhases,
  scenarioList,
  exercisedIntroduced,
};
