'use strict';

function formatDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new TypeError('invalid date');
  return d.toISOString();
}

module.exports = { formatDate };
