'use strict';

const DISCLAIMER =
  'functional non-necessity is evidence, not proof of malicious intent.';

function renderMarkdown(report) {
  const lines = [];
  lines.push('# CausalGuard report');
  lines.push('');
  lines.push(`**Label:** ${report.label || 'unknown'}`);
  lines.push(`**Package:** ${report.package || 'unknown'} ${report.old || ''} → ${report.new || ''}`);
  lines.push('');
  lines.push('## Targets');
  lines.push('');
  lines.push('| target | verdict | N | S | R | evidence |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const t of report.targets || []) {
    lines.push(
      `| ${t.target} | ${t.verdict} | ${t.N == null ? '' : t.N} | ${t.S} | ${t.R == null ? '' : t.R} | ${(t.evidence || []).join('; ')} |`,
    );
  }
  lines.push('');
  lines.push('## Coverage gaps');
  lines.push('');
  if (!(report.coverageGaps || []).length) {
    lines.push('_None._');
  } else {
    for (const g of report.coverageGaps) {
      lines.push(`- \`${g.target}\` S=${g.S} — ${g.note || 'never executed by any test'}`);
    }
  }
  lines.push('');
  lines.push('## Not tested');
  lines.push('');
  for (const item of report.notTested || []) {
    lines.push(`- ${item}`);
  }
  lines.push('');
  lines.push('## Disclaimer');
  lines.push('');
  lines.push(DISCLAIMER);
  lines.push('');
  if ((report.warnings || []).length) {
    lines.push('## Warnings');
    lines.push('');
    for (const w of report.warnings) {
      lines.push(`- ${w}`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function writeMarkdownReport(report, outDir) {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.resolve(outDir || 'results');
  fs.mkdirSync(dir, { recursive: true });
  const md = renderMarkdown(report);
  fs.writeFileSync(path.join(dir, 'report.md'), md);
  return md;
}

module.exports = { renderMarkdown, writeMarkdownReport, DISCLAIMER };
