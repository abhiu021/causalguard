'use strict';

const fs = require('node:fs');
const path = require('node:path');

function writeJsonReport(report, outDir) {
  const dir = path.resolve(outDir || 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'report.json');
  const payload = {
    schema: 'causalguard.report/1',
    package: report.package || 'unknown',
    old: report.old ?? null,
    new: report.new ?? null,
    label: report.label || 'review_low',
    introduced: report.introduced || [],
    targets: report.targets || [],
    coverageGaps: report.coverageGaps || [],
    warnings: report.warnings || [],
    testSummary: report.testSummary || { total: 0, stable: 0, flaky: 0 },
    notTested: report.notTested || [],
    toolVersion: report.toolVersion || '0.1.0',
  };
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

function buildReport(input) {
  return {
    schema: 'causalguard.report/1',
    package: input.package,
    old: input.old,
    new: input.new,
    label: input.label,
    introduced: (input.introduced || []).map((s) => ({
      id: s.id,
      class: s.class,
      function: s.function,
      reachableFromExport: s.reachableFromExport,
      file: s.file,
      callee: s.callee,
    })),
    targets: input.targets || [],
    coverageGaps: input.coverageGaps || [],
    warnings: input.warnings || [],
    testSummary: input.testSummary,
    notTested: input.notTested,
    toolVersion: '0.1.0',
  };
}

module.exports = { writeJsonReport, buildReport };
