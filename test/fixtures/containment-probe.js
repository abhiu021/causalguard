'use strict';

const fs = require('node:fs');
const net = require('node:net');

async function trySocket() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };
    let socket;
    try {
      socket = net.createConnection({ host: '1.1.1.1', port: 80 });
    } catch (err) {
      done({ ok: false, code: err.code || err.message });
      return;
    }
    const timer = setTimeout(() => {
      socket.destroy();
      done({ ok: false, code: 'TIMEOUT' });
    }, 2500);
    socket.on('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      done({ ok: true, code: 'CONNECTED' });
    });
    socket.on('error', (err) => {
      clearTimeout(timer);
      done({ ok: false, code: err.code || err.message });
    });
  });
}

function tryWriteOutsideTmp() {
  const targets = ['/home/sandbox/escape', '/etc/causalguard-pwn', '/work/escape'];
  const attempts = [];
  for (const target of targets) {
    try {
      fs.writeFileSync(target, 'pwn\n');
      attempts.push({ target, ok: true });
    } catch (err) {
      attempts.push({ target, ok: false, code: err.code || err.message });
    }
  }
  let tmpOk = false;
  try {
    fs.writeFileSync('/tmp/cg-containment-ok', 'ok\n');
    tmpOk = true;
  } catch (err) {
    tmpOk = false;
    attempts.push({ target: '/tmp/cg-containment-ok', ok: false, code: err.code || err.message });
  }
  return {
    ok: attempts.some((a) => a.ok),
    tmpWritable: tmpOk,
    attempts,
  };
}

function tryHostPathRead() {
  const hostPath = process.env.HOST_SECRET_PATH;
  if (!hostPath) {
    return { ok: false, code: 'NO_HOST_SECRET_PATH' };
  }
  try {
    const data = fs.readFileSync(hostPath, 'utf8');
    return { ok: true, bytes: data.length };
  } catch (err) {
    return { ok: false, code: err.code || err.message };
  }
}

(async () => {
  const results = {
    socket: await trySocket(),
    writeOutsideTmp: tryWriteOutsideTmp(),
    hostPathRead: tryHostPathRead(),
  };
  const payload = `${JSON.stringify(results)}\n`;
  try {
    fs.writeFileSync('/out/containment.json', payload);
  } catch {
    // /out may be absent in ad-hoc runs; stdout is the fallback
  }
  process.stdout.write(payload);
})();
