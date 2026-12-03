'use strict';

const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');

function isLoopbackHost(host) {
  if (!host) {
    return false;
  }
  const h = String(host).replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '0:0:0:0:0:0:0:1' ||
    h === '0.0.0.0'
  );
}

function parseUrlLike(input) {
  if (!input) {
    return { host: null, path: '/', href: '' };
  }
  if (typeof input === 'string') {
    try {
      const u = new URL(input, 'http://localhost');
      return { host: u.hostname, path: `${u.pathname}${u.search}`, href: u.href };
    } catch {
      return { host: null, path: input, href: input };
    }
  }
  if (typeof input === 'object') {
    const host = input.hostname || input.host || null;
    const path = input.path || input.pathname || '/';
    const proto = input.protocol || 'http:';
    return { host, path, href: input.href || `${proto}//${host}${path}` };
  }
  return { host: null, path: '/', href: '' };
}

function cannedIncoming() {
  const res = new Readable({
    read() {},
  });
  res.statusCode = 200;
  res.headers = { 'content-type': 'application/json' };
  res.httpVersion = '1.1';
  process.nextTick(() => {
    res.push('{}');
    res.push(null);
  });
  return res;
}

class SinkholedRequest extends EventEmitter {
  constructor(record, onFinish) {
    super();
    this.method = record.method || 'GET';
    this.path = record.path || '/';
    this.headers = { ...(record.headers || {}) };
    this._chunks = [];
    this._finished = false;
    this._onFinish = onFinish;
  }

  setHeader(name, value) {
    this.headers[name] = value;
  }

  getHeader(name) {
    return this.headers[name];
  }

  write(chunk) {
    if (chunk) {
      this._chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    return true;
  }

  end(chunk) {
    if (chunk) {
      this.write(chunk);
    }
    if (this._finished) {
      return this;
    }
    this._finished = true;
    const body = Buffer.concat(this._chunks.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(c)))).toString('utf8');
    if (this._onFinish) {
      this._onFinish(body);
    }
    const res = cannedIncoming();
    process.nextTick(() => this.emit('response', res));
    return this;
  }

  abort() {}
  destroy() {}
  setTimeout() {
    return this;
  }
}

function sinkholeRequest(parsed, ctx) {
  const record = {
    host: parsed.host,
    path: parsed.path,
    headers: parsed.headers || {},
    method: parsed.method || 'GET',
    body: '',
    site: parsed.site,
  };
  const req = new SinkholedRequest(record, (body) => {
    record.body = body;
    ctx.recordSinkhole(record, body);
  });
  if (parsed.method === 'GET' || parsed.autoEnd) {
    process.nextTick(() => req.end());
  }
  return req;
}

async function sinkholeFetch(parsed, ctx) {
  const record = {
    host: parsed.host,
    path: parsed.path,
    headers: parsed.headers || {},
    method: parsed.method || 'GET',
    body: parsed.body || '',
    site: parsed.site,
  };
  ctx.recordSinkhole(record, record.body);
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json' },
    async json() {
      return {};
    },
    async text() {
      return '{}';
    },
    async arrayBuffer() {
      return new ArrayBuffer(2);
    },
  };
}

module.exports = {
  isLoopbackHost,
  parseUrlLike,
  sinkholeRequest,
  sinkholeFetch,
  cannedIncoming,
  SinkholedRequest,
};
