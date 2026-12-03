'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Command } = require('commander');
const { runDev } = require('./sandbox/devRunner');
const { EXIT } = require('./exitCodes');
const { extract } = require('./static/extractor');
const { renderMarkdown } = require('./report/markdownReport');

function createProgram() {
  const program = new Command();
  program
    .name('causalguard')
    .description('Causal capability analysis for npm package updates')
    .version('0.1.0')
    .showHelpAfterError()
    .exitOverride();

  program
    .command('analyze')
    .description('Compare two package versions and score introduced capabilities')
    .option('--pkg <name>', 'npm package name (registry)')
    .option('--old <ver>', 'old version spec')
    .option('--new <ver>', 'new version spec')
    .option('--old-dir <path>', 'local old package directory')
    .option('--new-dir <path>', 'local new package directory')
    .option('--tests <path>', 'functional test directory')
    .option('--scenarios <path>', 'scenarios.json path')
    .option('--strict-pass', 'optional strict intervention pass')
    .option('--out <dir>', 'output directory', 'results/')
    .option('--no-docker', 'dev only: run trusted synthetic cases on the host')
    .action(async (opts) => {
      const registry = Boolean(opts.pkg) && !opts.oldDir;
      const local = Boolean(opts.oldDir && opts.newDir);
      if (!registry && !local) {
        throwObject('analyze requires --pkg --old --new, or --old-dir and --new-dir');
      }
      if (registry && (!opts.old || !opts.new)) {
        throwObject('registry analyze requires --pkg --old --new');
      }
      if (opts.docker === false) {
        runDev({
          fromRegistry: registry,
          pkg: opts.pkg,
          oldDir: opts.oldDir,
          newDir: opts.newDir,
          reason: 'analyze --no-docker',
        });
      }
      const { runAnalyze } = require('./pipeline');
      const { report } = await runAnalyze({
        pkg: opts.pkg,
        old: opts.old,
        new: opts.new,
        oldDir: opts.oldDir,
        newDir: opts.newDir,
        tests: opts.tests,
        scenarios: opts.scenarios,
        strictPass: Boolean(opts.strictPass),
        out: opts.out,
        docker: opts.docker,
      });
      process.stdout.write(`${JSON.stringify({ label: report.label, out: opts.out }, null, 2)}\n`);
      process.exitCode = exitForLabel(report.label);
    });

  program
    .command('extract')
    .description('Print capability sites for a package directory as JSON')
    .requiredOption('--dir <path>', 'package directory')
    .action((opts) => {
      const dir = path.resolve(opts.dir);
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        throwObject(`extract --dir is not a directory: ${dir}`);
      }
      const sites = extract(dir);
      process.stdout.write(`${JSON.stringify(sites, null, 2)}\n`);
      process.exitCode = EXIT.OK;
    });

  program
    .command('bench')
    .description('Run the injection benchmark and print a metrics table')
    .option('--cases <ids>', 'comma-separated case ids (e.g. c1,c2)')
    .option('--no-docker', 'trusted synthetic benchmark only')
    .option('--out <dir>', 'output directory', 'results/bench')
    .action(async (opts) => {
      const ids = (opts.cases || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (opts.docker === false) {
        runDev({
          fromRegistry: false,
          synthetic: true,
          cases: ids,
          reason: 'bench --no-docker',
        });
      }
      const { runBench } = require('./bench/runBench');
      const table = await runBench({
        cases: ids,
        docker: opts.docker,
        out: opts.out,
      });
      process.stdout.write(`${table}\n`);
      process.exitCode = EXIT.OK;
    });

  program
    .command('report')
    .description('Render a saved report.json')
    .argument('<reportJson>', 'path to report.json')
    .option('--format <fmt>', 'json or md', 'md')
    .action((reportJson, opts) => {
      const file = path.resolve(reportJson);
      if (!fs.existsSync(file)) {
        throwObject(`report not found: ${file}`);
      }
      const report = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (opts.format === 'json') {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(renderMarkdown(report));
      }
      process.exitCode = exitForLabel(report.label);
    });

  return program;
}

function exitForLabel(label) {
  if (label === 'investigate') {
    return EXIT.INVESTIGATE;
  }
  return EXIT.OK;
}

function throwObject(message) {
  const err = new Error(message);
  err.code = 'TOOLING';
  throw err;
}

async function run(argv = process.argv) {
  const program = createProgram();
  try {
    await program.parseAsync(argv);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    if (err && err.code === 'commander.helpDisplayed') {
      process.exitCode = EXIT.OK;
      return EXIT.OK;
    }
    if (err && String(err.code || '').startsWith('commander.')) {
      process.stderr.write(`${message}\n`);
      process.exitCode = EXIT.TOOLING;
      return EXIT.TOOLING;
    }
    process.stderr.write(`${err && err.stack ? err.stack : message}\n`);
    process.exitCode = EXIT.TOOLING;
    return EXIT.TOOLING;
  }
  return process.exitCode ?? EXIT.OK;
}

module.exports = {
  createProgram,
  run,
  EXIT,
  exitForLabel,
};
