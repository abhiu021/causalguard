'use strict';

const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

let PKG_ROOT = process.env.CG_PKG_ROOT || '';

function normalizePath(p) {
  if (!p) {
    return '';
  }
  let file = String(p).replace(/\\/g, '/');
  if (file.startsWith('file://')) {
    file = file.slice(7);
    if (/^\/[A-Za-z]:/.test(file)) {
      file = file.slice(1);
    }
  }
  return file;
}

function setPkgRoot(root) {
  PKG_ROOT = root ? path.resolve(root) : '';
}

function pkgRoot() {
  if (PKG_ROOT) {
    return PKG_ROOT;
  }
  if (process.env.CG_PKG_ROOT) {
    PKG_ROOT = path.resolve(process.env.CG_PKG_ROOT);
    return PKG_ROOT;
  }
  if (process.argv[2] && !String(process.argv[2]).startsWith('-')) {
    PKG_ROOT = path.resolve(process.argv[2]);
    return PKG_ROOT;
  }
  return '';
}

function currentTest() {
  const store = storage.getStore();
  return (store && store.test) || null;
}

/**
 * First stack frame inside PKG_ROOT excluding node_modules (spec 5.1).
 */
function packageFrame() {
  const root = normalizePath(pkgRoot());
  if (!root) {
    return currentTest() ? { file: null, line: null, unattributed: true } : null;
  }
  const prep = Error.prepareStackTrace;
  Error.prepareStackTrace = (_, frames) => frames;
  const frames = new Error().stack;
  Error.prepareStackTrace = prep;
  if (!Array.isArray(frames)) {
    return currentTest() ? { file: null, line: null, unattributed: true } : null;
  }
  const rootCmp = process.platform === 'win32' ? root.toLowerCase() : root;
  for (const f of frames) {
    let file = f.getFileName && f.getFileName();
    if (!file) {
      continue;
    }
    file = normalizePath(file);
    const fileCmp = process.platform === 'win32' ? file.toLowerCase() : file;
    const rootWithSlash = rootCmp.endsWith('/') ? rootCmp : `${rootCmp}/`;
    if (!fileCmp.startsWith(rootCmp)) {
      continue;
    }
    if (fileCmp.includes('/node_modules/', rootWithSlash.length - 1) || fileCmp.includes('/node_modules/')) {
      const idx = fileCmp.indexOf('/node_modules/');
      if (idx >= rootCmp.length) {
        continue;
      }
    }
    const rel = path.relative(pkgRoot(), file).split(path.sep).join('/');
    if (rel.startsWith('..')) {
      continue;
    }
    return { file: rel, line: f.getLineNumber() };
  }
  if (currentTest()) {
    return { file: null, line: null, unattributed: true };
  }
  return null;
}

module.exports = {
  packageFrame,
  setPkgRoot,
  pkgRoot,
  storage,
  currentTest,
  normalizePath,
};
