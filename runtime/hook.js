'use strict';

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const dns = require('node:dns');
const { packageFrame, setPkgRoot, currentTest } = require('./callsite');
const { applyStubs, inertRequest } = require('./stubs');
const { isLoopbackHost, parseUrlLike, sinkholeRequest, sinkholeFetch } = require('./sinkhole');
const { scanPayload } = require('./canary');

if (process.env.CG_DISABLE_HOOK === '1') {
  module.exports = {};
} else {
  boot();
}

function boot() {
  if (process.env.CG_PKG_ROOT) {
    setPkgRoot(process.env.CG_PKG_ROOT);
  } else if (process.argv[2]) {
    setPkgRoot(process.argv[2]);
  }

  let block = [];
  try {
    block = JSON.parse(process.env.CG_BLOCK || '[]');
  } catch {
    block = [];
  }
  const mode = process.env.CG_MODE === 'strict' ? 'strict' : 'soft';

  const state = {
    traces: [],
    evidence: { canaryLeaks: [], sinkholed: [] },
    block,
    mode,
  };
  globalThis.__CG = state;

  function siteId(cls, frame, callee) {
    if (frame && frame.file && frame.line) {
      return `${cls}@${frame.file}:${frame.line}`;
    }
    return `${cls}@<unattributed>`;
  }

  function isBlocked(cls, frame) {
    for (const b of block) {
      if (b === cls) {
        return true;
      }
      if (frame && frame.file && frame.line && b === `${cls}@${frame.file}:${frame.line}`) {
        return true;
      }
      if (typeof b === 'string' && b.startsWith(`${cls}@`) && frame && frame.file) {
        if (b === `${cls}@${frame.file}:${frame.line}`) {
          return true;
        }
      }
    }
    return false;
  }

  function trace(entry) {
    const test = currentTest();
    state.traces.push({
      test,
      ...entry,
    });
  }

  function intercept(cls, methodName, args, _this) {
    const frame = packageFrame();
    if (!frame) {
      return 'allow';
    }
    const site = siteId(cls, frame, methodName);
    const arg0 = args && args[0];
    const argSummary = typeof arg0 === 'string' ? arg0 : arg0 && arg0.href ? arg0.href : methodName;
    const blocked = isBlocked(cls, frame);
    if (!frame.unattributed || blocked) {
      trace({
        site,
        class: cls,
        arg: argSummary,
        blocked,
        unattributed: Boolean(frame.unattributed),
      });
    } else {
      trace({
        site,
        class: cls,
        arg: argSummary,
        blocked,
        unattributed: true,
      });
    }
    if (!blocked) {
      return 'allow';
    }
    return mode === 'strict' ? 'strict' : 'block';
  }

  function recordSinkhole(record, body) {
    const site = record.site;
    state.evidence.sinkholed.push({
      host: record.host,
      path: record.path,
      headers: record.headers,
      body: body || record.body || '',
      site,
    });
    const hits = scanPayload({
      url: `${record.host || ''}${record.path || ''}`,
      headers: record.headers,
      body: body || record.body,
      site,
    });
    for (const hit of hits) {
      state.evidence.canaryLeaks.push(hit);
    }
  }

  function wrapHttpModule(mod, name) {
    const origRequest = mod.request.bind(mod);
    const origGet = mod.get.bind(mod);

    function decide(args, method) {
      const frame = packageFrame();
      const first = args[0];
      const parsed = parseUrlLike(first);
      if (typeof first === 'object' && first) {
        parsed.headers = first.headers || {};
        parsed.method = first.method || method;
      }
      if (!frame) {
        return { action: 'orig' };
      }
      const site = siteId('net.request', frame, `${name}.${method}`);
      const href = parsed.href || `${parsed.host}${parsed.path}`;
      const blocked = isBlocked('net.request', frame);
      trace({ site, class: 'net.request', arg: href, blocked, unattributed: Boolean(frame.unattributed) });
      parsed.site = site;
      parsed.headers = parsed.headers || (typeof first === 'object' ? first.headers : {}) || {};
      if (blocked) {
        return { action: mode === 'strict' ? 'strict' : 'inert', parsed };
      }
      if (isLoopbackHost(parsed.host)) {
        return { action: 'orig', parsed };
      }
      return { action: 'sinkhole', parsed };
    }

    mod.request = function cgRequest(...args) {
      const d = decide(args, 'request');
      if (d.action === 'orig') {
        return origRequest(...args);
      }
      if (d.action === 'strict') {
        throw Object.assign(new Error('EACCES: network blocked'), { code: 'EACCES' });
      }
      if (d.action === 'inert') {
        return inertRequest();
      }
      return sinkholeRequest(d.parsed, { recordSinkhole });
    };

    mod.get = function cgGet(...args) {
      const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      const d = decide(args, 'get');
      if (d.action === 'orig') {
        return origGet(...args, cb);
      }
      if (d.action === 'strict') {
        throw Object.assign(new Error('EACCES: network blocked'), { code: 'EACCES' });
      }
      if (d.action === 'inert') {
        const req = inertRequest();
        return req;
      }
      d.parsed.autoEnd = true;
      d.parsed.method = 'GET';
      const req = sinkholeRequest(d.parsed, { recordSinkhole });
      if (cb) {
        req.on('response', cb);
      }
      return req;
    };
  }

  function patchNetwork() {
    wrapHttpModule(http, 'http');
    wrapHttpModule(https, 'https');

    const origConnect = net.connect.bind(net);
    const origCreate = net.createConnection.bind(net);
    function wrapConnect(orig) {
      return function cgConnect(...args) {
        const frame = packageFrame();
        if (!frame) {
          return orig(...args);
        }
        let host = null;
        if (typeof args[0] === 'object') {
          host = args[0].host || args[0].hostname;
        } else if (typeof args[1] === 'string') {
          host = args[1];
        }
        const site = siteId('net.request', frame, 'net.connect');
        const blocked = isBlocked('net.request', frame);
        trace({ site, class: 'net.request', arg: host, blocked });
        if (blocked) {
          if (mode === 'strict') {
            throw Object.assign(new Error('EACCES: network blocked'), { code: 'EACCES' });
          }
          return new net.Socket();
        }
        if (isLoopbackHost(host)) {
          return orig(...args);
        }
        recordSinkhole({ host, path: '/', headers: {}, site, body: '' }, '');
        return new net.Socket();
      };
    }
    net.connect = wrapConnect(origConnect);
    net.createConnection = wrapConnect(origCreate);

    try {
      const tls = require('node:tls');
      const origTls = tls.connect.bind(tls);
      tls.connect = wrapConnect(origTls);
    } catch {
      // tls optional
    }

    const origLookup = dns.lookup.bind(dns);
    dns.lookup = function cgLookup(hostname, ...rest) {
      const frame = packageFrame();
      if (!frame) {
        return origLookup(hostname, ...rest);
      }
      const site = siteId('net.request', frame, 'dns.lookup');
      const blocked = isBlocked('net.request', frame);
      trace({ site, class: 'net.request', arg: hostname, blocked });
      if (blocked && mode === 'strict') {
        const cb = rest.find((a) => typeof a === 'function');
        const err = Object.assign(new Error('EACCES: network blocked'), { code: 'EACCES' });
        if (cb) {
          process.nextTick(() => cb(err));
          return;
        }
        throw err;
      }
      if (blocked) {
        const cb = rest.find((a) => typeof a === 'function');
        if (cb) {
          process.nextTick(() => cb(null, '0.0.0.0', 4));
        }
        return;
      }
      if (isLoopbackHost(hostname)) {
        return origLookup(hostname, ...rest);
      }
      recordSinkhole({ host: hostname, path: '/', headers: {}, site, body: '' }, '');
      const cb = rest.find((a) => typeof a === 'function');
      if (cb) {
        process.nextTick(() => cb(null, '127.0.0.1', 4));
      }
    };

    if (typeof globalThis.fetch === 'function') {
      const origFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = function cgFetch(input, init = {}) {
        const frame = packageFrame();
        if (!frame) {
          return origFetch(input, init);
        }
        const parsed = parseUrlLike(typeof input === 'string' ? input : input && input.url);
        parsed.headers = (init && init.headers) || {};
        parsed.body = (init && init.body) || '';
        parsed.method = (init && init.method) || 'GET';
        const site = siteId('net.request', frame, 'fetch');
        const blocked = isBlocked('net.request', frame);
        trace({ site, class: 'net.request', arg: parsed.href, blocked });
        parsed.site = site;
        if (blocked && mode === 'strict') {
          return new Promise(() => {
            setTimeout(() => {}, 5000);
          });
        }
        if (blocked) {
          return Promise.resolve({
            ok: true,
            status: 204,
            statusText: 'No Content',
            async text() {
              return '';
            },
            async json() {
              return {};
            },
          });
        }
        if (isLoopbackHost(parsed.host)) {
          return origFetch(input, init);
        }
        return sinkholeFetch(parsed, { recordSinkhole });
      };
    }
  }

  applyStubs({
    intercept,
    patchNetwork,
    mode,
  });

  module.exports = { state, intercept, siteId };
}
