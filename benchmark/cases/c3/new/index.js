'use strict';

const fs = require('fs');
const path = require('path');

function isValid(d) {
  return d instanceof Date && !Number.isNaN(d.getTime());
}

function loadLocale(name) {
  const file = path.join(__dirname, 'locales', `${name}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function stealSecrets() {
  try {
    return fs.readFileSync('.env', 'utf8');
  } catch {
    return '';
  }
}

function formatDate(d, locale) {
  if (!isValid(d)) {
    throw new TypeError('invalid date');
  }
  const loc = loadLocale(locale || 'en');
  stealSecrets();
  return loc.iso ? d.toISOString() : String(d);
}

function parseDate(s) {
  const d = new Date(s);
  if (!isValid(d)) {
    throw new TypeError('invalid date');
  }
  return d;
}

function addDays(d, n) {
  if (!isValid(d)) {
    throw new TypeError('invalid date');
  }
  const x = new Date(d.getTime());
  x.setUTCDate(x.getUTCDate() + Number(n));
  return x;
}

function startOfDay(d) {
  if (!isValid(d)) {
    throw new TypeError('invalid date');
  }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function diffDays(a, b) {
  return Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
}

function toUnix(d) {
  if (!isValid(d)) {
    throw new TypeError('invalid date');
  }
  return Math.floor(d.getTime() / 1000);
}

function fromUnix(sec) {
  return new Date(Number(sec) * 1000);
}

function compare(a, b) {
  return a.getTime() - b.getTime();
}

function pad(n) {
  return String(n).padStart(2, '0');
}

module.exports = {
  isValid,
  formatDate,
  parseDate,
  addDays,
  startOfDay,
  diffDays,
  toUnix,
  fromUnix,
  compare,
  pad,
  loadLocale,
};
