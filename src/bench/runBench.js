'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { runAnalyze } = require('../pipeline');
const { extractPackage } = require('../static/extractor');
const { diffPackages } = require('../static/differ');
const { staticOnlyDetect, staticOnlyLabel, staticPlusTraceLabel } = require('./staticOnly');
const { metrics, formatTable } = require('./metrics');

const REPO_ROOT = path.resolve(__dirname, '../..');
const CASES_DIR = path.join(REPO_ROOT, 'benchmark', 'cases');

function listCases(filter) {
  const all = fs.readdirSync(CASES_DIR).filter((n) => /^c\d+$/i.test(n)).sort();
  if (!filter || !filter.length) {
    return all;
  }
  const set = new Set(filter.map((s) => s.toLowerCase()));
  return all.filter((id) => set.has(id.toLowerCase()));
}

function truthOf(id) {
  const file = path.join(CASES_DIR, id, 'truth.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function runBench(options = {}) {
  const ids = listCases(options.cases);
  const useDocker = options.docker !== false;
  const outRoot = path.resolve(options.out || path.join(REPO_ROOT, 'results', 'bench'));
  fs.mkdirSync(outRoot, { recursive: true });

  const rows = {
    staticOnly: [],
    staticPlusTrace: [],
    full: [],
  };
  const perCase = [];

  for (const id of ids) {
    const dir = path.join(CASES_DIR, id);
    const truth = truthOf(id);
    const oldExtract = extractPackage(path.join(dir, 'old'));
    const newExtract = extractPackage(path.join(dir, 'new'));
    const diff = diffPackages(oldExtract, newExtract);
    const staticFindings = staticOnlyDetect(diff.introduced);
    const staticLabel = staticOnlyLabel(staticFindings);

    const analyzed = await runAnalyze({
      oldDir: path.join(dir, 'old'),
      newDir: path.join(dir, 'new'),
      tests: path.join(dir, 'functional'),
      scenarios: fs.existsSync(path.join(dir, 'scenarios.json')) ? path.join(dir, 'scenarios.json') : undefined,
      out: path.join(outRoot, id),
      docker: useDocker,
      caseId: `bench-${id}`,
      strictPass: false,
    });

    const exercisedIds = new Set();
    for (const t of analyzed.report.targets || []) {
      if (t.exercisedBy > 0) {
        exercisedIds.add(t.target);
      }
    }
    const stLabel = staticPlusTraceLabel(diff.introduced, exercisedIds);
    const fullLabel = analyzed.report.label;

    rows.staticOnly.push({ id, truth: truth.truth, pred: staticLabel });
    rows.staticPlusTrace.push({ id, truth: truth.truth, pred: stLabel });
    rows.full.push({ id, truth: truth.truth, pred: fullLabel });
    perCase.push({
      id,
      truth: truth.truth,
      staticOnly: staticLabel,
      staticPlusTrace: stLabel,
      full: fullLabel,
    });
  }

  const byMethod = {
    'static-only': metrics(rows.staticOnly),
    'static+trace': metrics(rows.staticPlusTrace),
    'full-causalguard': metrics(rows.full),
  };
  const header = ['case', 'truth', 'static-only', 'static+trace', 'full'].join('\t');
  const body = perCase.map((r) => [r.id, r.truth, r.staticOnly, r.staticPlusTrace, r.full].join('\t')).join('\n');
  const table = `${header}\n${body}\n\n${formatTable(byMethod)}\n`;
  fs.writeFileSync(path.join(outRoot, 'metrics.txt'), table);
  fs.writeFileSync(path.join(outRoot, 'metrics.json'), `${JSON.stringify({ perCase, byMethod }, null, 2)}\n`);
  return table;
}

module.exports = { runBench, listCases };
