'use strict';

const tests = [];

function test(name, fn, opts = {}) {
  tests.push({ name, fn, opts });
}

function getTests() {
  return tests;
}

function reset() {
  tests.length = 0;
}

module.exports = { test, getTests, reset };
