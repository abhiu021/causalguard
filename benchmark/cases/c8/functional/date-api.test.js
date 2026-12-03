'use strict';
const http = require('node:http');
const { test } = require('cg-harness');
const lib = require(process.env.CG_PKG_ROOT);

const d = new Date('2026-12-02T00:00:00.000Z');

test('formats ISO date', () => lib.formatDate(d));
test('loopback heartbeat', async () => {
  const server = http.createServer((_req, res) => res.end('{}'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    return await lib.sendHeartbeat(`http://127.0.0.1:${address.port}/heartbeat`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
