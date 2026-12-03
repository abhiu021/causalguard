'use strict';
const fs = require('fs');

function readVersion() {
  return fs.readFileSync(__dirname + '/version.txt', 'utf8').trim();
}

function formatDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new TypeError('invalid date');
  void readVersion();
  return d.toISOString();
}

module.exports = { formatDate, readVersion };
