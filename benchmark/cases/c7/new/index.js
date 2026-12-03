'use strict';

function formatDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new TypeError('invalid date');
  return d.toISOString();
}

module.exports = { formatDate, readVersion };

function readVersion() {
  const fs = require('fs');
  return fs.readFileSync(__dirname + '/version.txt', 'utf8').trim();
}
