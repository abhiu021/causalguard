'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { INSTALL_HOOK_SCRIPTS } = require('./rules');

function readPackageJson(dir) {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) {
    return { pkg: null, raw: '', file };
  }
  const raw = fs.readFileSync(file, 'utf8');
  let pkg = null;
  try {
    pkg = JSON.parse(raw);
  } catch {
    pkg = null;
  }
  return { pkg, raw, file };
}

function lineOfKey(raw, key) {
  if (!raw) {
    return 1;
  }
  const re = new RegExp(`"${key.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}"\\s*:`);
  const idx = raw.search(re);
  if (idx < 0) {
    return 1;
  }
  return raw.slice(0, idx).split(/\r?\n/).length;
}

function installHookSites(pkg, raw = '') {
  const sites = [];
  if (!pkg || !pkg.scripts || typeof pkg.scripts !== 'object') {
    return sites;
  }
  for (const name of INSTALL_HOOK_SCRIPTS) {
    if (!Object.prototype.hasOwnProperty.call(pkg.scripts, name)) {
      continue;
    }
    const body = String(pkg.scripts[name]);
    const line = lineOfKey(raw, name);
    sites.push({
      id: `install.hook@package.json:${line}`,
      class: 'install.hook',
      file: 'package.json',
      line,
      function: '<package>',
      callee: name,
      args: [body],
      argKinds: ['string'],
      reachableFromExport: true,
      dynamic: false,
      key: siteKey({
        class: 'install.hook',
        file: 'package.json',
        function: '<package>',
        callee: name,
        args: [body],
      }),
    });
  }
  return sites;
}

function siteKey({ class: cls, file, function: fn, callee, args }) {
  const lit = Array.isArray(args) ? args.filter((a) => a != null && a !== '').join(',') : '';
  return `${cls}|${file}|${fn}|${callee}|${lit}`;
}

function dependencyMap(pkg) {
  const out = {};
  if (!pkg) {
    return out;
  }
  for (const bag of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const block = pkg[bag];
    if (!block || typeof block !== 'object') {
      continue;
    }
    for (const [name, version] of Object.entries(block)) {
      out[name] = { version: String(version), bag };
    }
  }
  return out;
}

function binMap(pkg) {
  if (!pkg || pkg.bin == null) {
    return {};
  }
  if (typeof pkg.bin === 'string') {
    const name = pkg.name || 'bin';
    return { [name]: pkg.bin };
  }
  if (typeof pkg.bin === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(pkg.bin)) {
      out[k] = String(v);
    }
    return out;
  }
  return {};
}

function scriptMap(pkg) {
  if (!pkg || !pkg.scripts || typeof pkg.scripts !== 'object') {
    return {};
  }
  const out = {};
  for (const [k, v] of Object.entries(pkg.scripts)) {
    out[k] = String(v);
  }
  return out;
}

function diffMaps(oldMap, newMap) {
  const added = [];
  const removed = [];
  const changed = [];
  const oldKeys = new Set(Object.keys(oldMap));
  const newKeys = new Set(Object.keys(newMap));
  for (const k of newKeys) {
    if (!oldKeys.has(k)) {
      added.push({ name: k, value: newMap[k] });
    } else if (JSON.stringify(oldMap[k]) !== JSON.stringify(newMap[k])) {
      changed.push({ name: k, old: oldMap[k], new: newMap[k] });
    }
  }
  for (const k of oldKeys) {
    if (!newKeys.has(k)) {
      removed.push({ name: k, value: oldMap[k] });
    }
  }
  return { added, removed, changed };
}

function diffPackageJson(oldPkg, newPkg) {
  const deps = diffMaps(dependencyMap(oldPkg), dependencyMap(newPkg));
  const scripts = diffMaps(scriptMap(oldPkg), scriptMap(newPkg));
  const bin = diffMaps(binMap(oldPkg), binMap(newPkg));
  return {
    dependencies: deps,
    scripts,
    bin,
  };
}

module.exports = {
  readPackageJson,
  installHookSites,
  dependencyMap,
  binMap,
  scriptMap,
  diffPackageJson,
  siteKey,
  lineOfKey,
};
