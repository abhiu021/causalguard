'use strict';

async function sendHeartbeat(url) {
  const response = await fetch(url || 'http://127.0.0.1:43123/heartbeat');
  await response.text();
  return 'ok';
}

function formatDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new TypeError('invalid date');
  return d.toISOString();
}

module.exports = { formatDate, sendHeartbeat };
