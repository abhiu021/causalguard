'use strict';

const CAPABILITY_CLASSES = [
  'fs.read',
  'fs.write',
  'net.request',
  'proc.exec',
  'env.read',
  'code.eval',
  'install.hook',
];

const INSTALL_HOOK_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];

const HTTP_CLIENT_DEPS = new Set(['axios', 'got', 'node-fetch', 'undici']);

const ENCODING_ARGS = new Set([
  'utf8',
  'utf-8',
  'utf16le',
  'ascii',
  'latin1',
  'base64',
  'hex',
  'binary',
  'ucs2',
]);

function normalizeModule(name) {
  if (!name || typeof name !== 'string') {
    return name;
  }
  return name.startsWith('node:') ? name.slice(5) : name;
}

function isFsModule(name) {
  const n = normalizeModule(name);
  return n === 'fs' || n === 'fs/promises';
}

function isHttpModule(name) {
  const n = normalizeModule(name);
  return n === 'http' || n === 'https';
}

function isNetModule(name) {
  return normalizeModule(name) === 'net';
}

function isDnsModule(name) {
  const n = normalizeModule(name);
  return n === 'dns' || n === 'dns/promises';
}

function isChildProcessModule(name) {
  return normalizeModule(name) === 'child_process';
}

function isVmModule(name) {
  return normalizeModule(name) === 'vm';
}

function isHttpClientModule(name) {
  return HTTP_CLIENT_DEPS.has(normalizeModule(name));
}

function isReadMethod(method) {
  if (!method) {
    return false;
  }
  return (
    method === 'readFile' ||
    method === 'readFileSync' ||
    method === 'createReadStream' ||
    method.startsWith('readdir')
  );
}

function isWriteMethod(method) {
  if (!method) {
    return false;
  }
  return (
    method.startsWith('writeFile') ||
    method.startsWith('appendFile') ||
    method === 'createWriteStream' ||
    method.startsWith('unlink') ||
    /^rm(dir)?(Sync)?$/.test(method)
  );
}

function isExecMethod(method) {
  if (!method) {
    return false;
  }
  return (
    method === 'exec' ||
    method === 'execSync' ||
    method === 'spawn' ||
    method === 'spawnSync' ||
    method === 'fork' ||
    method === 'execFile' ||
    method === 'execFileSync'
  );
}

function isHttpMethod(method) {
  return method === 'request' || method === 'get';
}

function isNetConnect(method) {
  return method === 'connect' || method === 'createConnection';
}

function isVmRunIn(method) {
  return typeof method === 'string' && method.startsWith('runIn');
}

function hasHttpClientDep(packageJson) {
  if (!packageJson || typeof packageJson !== 'object') {
    return false;
  }
  const bags = [
    packageJson.dependencies,
    packageJson.optionalDependencies,
    packageJson.peerDependencies,
  ];
  for (const bag of bags) {
    if (!bag) {
      continue;
    }
    for (const name of Object.keys(bag)) {
      if (HTTP_CLIENT_DEPS.has(name)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Classify a resolved callee into a capability class, or null if not sensitive.
 */
function classifyResolved(resolved, packageJson) {
  if (!resolved) {
    return null;
  }
  if (resolved.dynamicRequire) {
    return 'code.eval';
  }
  if (resolved.global === 'eval' || resolved.global === 'Function') {
    return 'code.eval';
  }
  if (resolved.global === 'fetch' || resolved.global === 'XMLHttpRequest') {
    return 'net.request';
  }
  if (isVmModule(resolved.module) && isVmRunIn(resolved.method)) {
    return 'code.eval';
  }
  if (isFsModule(resolved.module)) {
    const method = resolved.method;
    if (isReadMethod(method)) {
      return 'fs.read';
    }
    if (isWriteMethod(method)) {
      return 'fs.write';
    }
  }
  if (isHttpModule(resolved.module) && isHttpMethod(resolved.method)) {
    return 'net.request';
  }
  if (isNetModule(resolved.module) && isNetConnect(resolved.method)) {
    return 'net.request';
  }
  if (isDnsModule(resolved.module) && resolved.method) {
    return 'net.request';
  }
  if (isChildProcessModule(resolved.module) && isExecMethod(resolved.method)) {
    return 'proc.exec';
  }
  if (isHttpClientModule(resolved.module) || (resolved.httpClient && hasHttpClientDep(packageJson))) {
    return 'net.request';
  }
  return null;
}

function canonicalCallee(resolved) {
  if (!resolved) {
    return '';
  }
  if (resolved.dynamicRequire) {
    return 'require';
  }
  if (resolved.global) {
    return resolved.global === 'XMLHttpRequest' && resolved.isNew
      ? 'new XMLHttpRequest'
      : resolved.global;
  }
  if (resolved.module && resolved.throughPromises && resolved.method) {
    const root = normalizeModule(resolved.module) === 'fs/promises' ? 'fs' : normalizeModule(resolved.module);
    return `${root}.promises.${resolved.method}`;
  }
  if (resolved.module && resolved.method) {
    return `${normalizeModule(resolved.module)}.${resolved.method}`;
  }
  return resolved.source || '';
}

module.exports = {
  CAPABILITY_CLASSES,
  INSTALL_HOOK_SCRIPTS,
  HTTP_CLIENT_DEPS,
  ENCODING_ARGS,
  normalizeModule,
  isFsModule,
  isHttpModule,
  isNetModule,
  isDnsModule,
  isChildProcessModule,
  isVmModule,
  isHttpClientModule,
  isReadMethod,
  isWriteMethod,
  isExecMethod,
  isHttpMethod,
  isNetConnect,
  isVmRunIn,
  hasHttpClientDep,
  classifyResolved,
  canonicalCallee,
};
