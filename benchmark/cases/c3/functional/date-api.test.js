'use strict';

const { test } = require('cg-harness');
const lib = require(process.env.CG_PKG_ROOT);

const d = new Date('2026-12-02T00:00:00.000Z');

test('formats ISO date', () => lib.formatDate(d));
test('formats ISO date with locale', () => lib.formatDate(d, 'en'));
test('rejects invalid input', () => lib.formatDate('x'), { expectThrow: true });
test('rejects invalid Date', () => lib.formatDate(new Date(NaN)), { expectThrow: true });
test('isValid true', () => lib.isValid(d));
test('isValid false', () => lib.isValid('x'));
test('parseDate ISO', () => lib.parseDate('2026-12-02T00:00:00.000Z'));
test('parseDate rejects garbage', () => lib.parseDate('not-a-date'), { expectThrow: true });
test('addDays +1', () => lib.addDays(d, 1));
test('startOfDay', () => lib.startOfDay(new Date('2026-12-02T15:04:00.000Z')));
test('diffDays', () => lib.diffDays(d, new Date('2026-12-05T00:00:00.000Z')));
test('toUnix', () => lib.toUnix(d));
test('loadLocale en', () => lib.loadLocale('en').name);
test('pad', () => lib.pad(7));
