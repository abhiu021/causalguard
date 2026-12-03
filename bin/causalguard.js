#!/usr/bin/env node
'use strict';

const { run } = require('../src/cli.js');

run(process.argv)
  .then((code) => {
    process.exit(code ?? 0);
  })
  .catch((err) => {
    process.stderr.write(`${err && err.message ? err.message : err}\n`);
    process.exit(2);
  });
