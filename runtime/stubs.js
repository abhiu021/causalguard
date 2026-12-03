'use strict';

const { EventEmitter } = require('node:events');
const { Readable, Writable } = require('node:stream');
const Module = require('node:module');

function eacces(pathHint) {
  const err = new Error(`EACCES: permission denied${pathHint ? `, ${pathHint}` : ''}`);
  err.code = 'EACCES';
  err.errno = -13;
  return err;
}

function emptyReadResult(args) {
  const encoding = args.find((a) => typeof a === 'string' && a !== 'utf8' ? true : typeof a === 'string');
  const enc = args.find((a) => typeof a === 'string' && ['utf8', 'utf-8', 'ascii', 'hex', 'base64', 'latin1'].includes(String(a).toLowerCase()));
  if (enc) {
    return '';
  }
  if (args.some((a) => a && typeof a === 'object' && a.encoding)) {
    return '';
  }
  return Buffer.alloc(0);
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new Readable({ read() { this.push(null); } });
  child.stderr = new Readable({ read() { this.push(null); } });
  child.stdin = new Writable({ write(_c, _e, cb) { cb(); } });
  child.pid = 0;
  child.kill = () => true;
  process.nextTick(() => {
    child.emit('close', 0);
    child.emit('exit', 0);
  });
  return child;
}

function inertRequest() {
  const req = new EventEmitter();
  req.write = () => true;
  req.end = () => req;
  req.on = function on(ev, fn) {
    EventEmitter.prototype.on.call(this, ev, fn);
    return req;
  };
  req.abort = () => {};
  req.destroy = () => {};
  req.setHeader = () => {};
  req.getHeader = () => undefined;
  req.setTimeout = () => req;
  req.flushHeaders = () => {};
  return req;
}

function emptyStream() {
  return Readable.from([]);
}

function swallowStream() {
  return new Writable({ write(_c, _e, cb) { cb(); } });
}

function patchModule(name, patchFn) {
  let mod;
  try {
    mod = require(name);
  } catch {
    return;
  }
  patchFn(mod);
  try {
    require.cache[require.resolve(name)].exports = mod;
  } catch {
    // built-ins may not resolve the same way
  }
}

function applyStubs(ctx) {
  const { intercept } = ctx;

  function wrapSync(cls, methodName, orig, stubSoft) {
    return function wrapped(...args) {
      const decision = intercept(cls, methodName, args, this);
      if (decision === 'allow') {
        return orig.apply(this, args);
      }
      if (decision === 'strict') {
        throw eacces(methodName);
      }
      return stubSoft(args);
    };
  }

  function wrapCb(cls, methodName, orig, stubSoft) {
    return function wrapped(...args) {
      const decision = intercept(cls, methodName, args, this);
      const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
      if (decision === 'allow') {
        return orig.apply(this, args);
      }
      if (decision === 'strict') {
        const err = eacces(methodName);
        if (cb) {
          process.nextTick(() => cb(err));
          return;
        }
        return Promise.reject(err);
      }
      const result = stubSoft(args);
      if (cb) {
        process.nextTick(() => cb(null, result));
        return;
      }
      return Promise.resolve(result);
    };
  }

  const fs = require('node:fs');
  const readSync = ['readFileSync', 'readdirSync', 'existsSync'];
  const origExists = fs.existsSync.bind(fs);
  fs.readFileSync = wrapSync('fs.read', 'readFileSync', fs.readFileSync.bind(fs), (args) => emptyReadResult(args));
  fs.readdirSync = wrapSync('fs.read', 'readdirSync', fs.readdirSync.bind(fs), () => []);
  fs.existsSync = wrapSync('fs.read', 'existsSync', origExists, () => false);
  fs.createReadStream = wrapSync('fs.read', 'createReadStream', fs.createReadStream.bind(fs), () => emptyStream());
  fs.readFile = wrapCb('fs.read', 'readFile', fs.readFile.bind(fs), (args) => emptyReadResult(args));
  fs.readdir = wrapCb('fs.read', 'readdir', fs.readdir.bind(fs), () => []);

  fs.writeFileSync = wrapSync('fs.write', 'writeFileSync', fs.writeFileSync.bind(fs), () => undefined);
  fs.appendFileSync = wrapSync('fs.write', 'appendFileSync', fs.appendFileSync.bind(fs), () => undefined);
  fs.unlinkSync = wrapSync('fs.write', 'unlinkSync', fs.unlinkSync.bind(fs), () => undefined);
  if (fs.rmSync) {
    fs.rmSync = wrapSync('fs.write', 'rmSync', fs.rmSync.bind(fs), () => undefined);
  }
  fs.createWriteStream = wrapSync('fs.write', 'createWriteStream', fs.createWriteStream.bind(fs), () => swallowStream());
  fs.writeFile = wrapCb('fs.write', 'writeFile', fs.writeFile.bind(fs), () => undefined);
  fs.appendFile = wrapCb('fs.write', 'appendFile', fs.appendFile.bind(fs), () => undefined);
  fs.unlink = wrapCb('fs.write', 'unlink', fs.unlink.bind(fs), () => undefined);
  if (fs.rm) {
    fs.rm = wrapCb('fs.write', 'rm', fs.rm.bind(fs), () => undefined);
  }

  try {
    const fsp = require('node:fs/promises');
    fsp.readFile = wrapCb('fs.read', 'readFile', fsp.readFile.bind(fsp), (args) => emptyReadResult(args));
    fsp.readdir = wrapCb('fs.read', 'readdir', fsp.readdir.bind(fsp), () => []);
    fsp.writeFile = wrapCb('fs.write', 'writeFile', fsp.writeFile.bind(fsp), () => undefined);
    fsp.appendFile = wrapCb('fs.write', 'appendFile', fsp.appendFile.bind(fsp), () => undefined);
    fsp.unlink = wrapCb('fs.write', 'unlink', fsp.unlink.bind(fsp), () => undefined);
    if (fsp.rm) {
      fsp.rm = wrapCb('fs.write', 'rm', fsp.rm.bind(fsp), () => undefined);
    }
  } catch {
    // fs/promises always present on Node 20
  }

  const cp = require('node:child_process');
  for (const method of ['exec', 'execFile', 'spawn', 'fork']) {
    const orig = cp[method].bind(cp);
    cp[method] = wrapSync('proc.exec', method, orig, () => fakeChild());
  }
  for (const method of ['execSync', 'execFileSync', 'spawnSync']) {
    const orig = cp[method].bind(cp);
    cp[method] = wrapSync('proc.exec', method, orig, () => Buffer.alloc(0));
  }

  ctx.patchNetwork();

  const origEnv = process.env;
  const proxy = new Proxy(origEnv, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') {
        return Reflect.get(target, prop, receiver);
      }
      const decision = intercept('env.read', 'process.env', [String(prop)], process);
      if (decision === 'strict') {
        throw eacces(`env ${String(prop)}`);
      }
      if (decision === 'block') {
        return undefined;
      }
      return Reflect.get(target, prop, receiver);
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
    ownKeys(target) {
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, prop) {
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
    has(target, prop) {
      return Reflect.has(target, prop);
    },
  });
  Object.defineProperty(process, 'env', {
    configurable: true,
    enumerable: true,
    get() {
      return proxy;
    },
    set(v) {
      Object.assign(origEnv, v);
    },
  });

  const origEval = globalThis.eval.bind(globalThis);
  globalThis.eval = function cgEval(code) {
    const decision = intercept('code.eval', 'eval', [code], globalThis);
    if (decision === 'allow') {
      return origEval(code);
    }
    if (decision === 'strict') {
      throw eacces('eval');
    }
    return undefined;
  };

  const OrigFunction = globalThis.Function;
  function WrappedFunction(...args) {
    const decision = intercept('code.eval', 'Function', args, globalThis);
    if (decision === 'allow') {
      return OrigFunction(...args);
    }
    if (decision === 'strict') {
      throw eacces('Function');
    }
    return function blockedFn() {
      return undefined;
    };
  }
  WrappedFunction.prototype = OrigFunction.prototype;
  Object.defineProperty(globalThis, 'Function', { value: WrappedFunction, configurable: true, writable: true });

  try {
    const vm = require('node:vm');
    for (const method of Object.keys(vm).filter((k) => k.startsWith('runIn'))) {
      const orig = vm[method].bind(vm);
      vm[method] = wrapSync('code.eval', method, orig, () => undefined);
    }
  } catch {
    // optional
  }

  void Module;
  void readSync;
}

module.exports = {
  applyStubs,
  eacces,
  inertRequest,
  fakeChild,
  emptyReadResult,
};
