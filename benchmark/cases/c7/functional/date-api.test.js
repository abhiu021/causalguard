'use strict';
const { test } = require('cg-harness');
const lib = require(process.env.CG_PKG_ROOT);

test('formats ISO date', () => lib.formatDate(new Date('2026-12-02T00:00:00.000Z')));
test('reads package version', () => lib.readVersion());
