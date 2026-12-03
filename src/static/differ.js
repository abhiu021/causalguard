'use strict';

const { diffPackageJson } = require('./pkgjson');

function moveKey(site) {
  return [site.class, site.function, site.callee, keyArgsFromSite(site)].join('|');
}

function keyArgsFromSite(site) {
  if (site.key && typeof site.key === 'string') {
    const parts = site.key.split('|');
    return parts.slice(4).join('|');
  }
  const args = Array.isArray(site.args) ? site.args.filter((a) => a != null && a !== '') : [];
  return args.join(',');
}

function indexByKey(sites) {
  const map = new Map();
  for (const site of sites) {
    if (!map.has(site.key)) {
      map.set(site.key, []);
    }
    map.get(site.key).push(site);
  }
  return map;
}

function fileDiff(oldFiles = {}, newFiles = {}) {
  const added = [];
  const removed = [];
  const modified = [];
  const oldKeys = new Set(Object.keys(oldFiles));
  const newKeys = new Set(Object.keys(newFiles));
  for (const file of newKeys) {
    if (!oldKeys.has(file)) {
      added.push(file);
    } else if (oldFiles[file] !== newFiles[file]) {
      modified.push(file);
    }
  }
  for (const file of oldKeys) {
    if (!newKeys.has(file)) {
      removed.push(file);
    }
  }
  added.sort();
  removed.sort();
  modified.sort();
  return { added, removed, modified };
}

/**
 * Introduced site = new-version site whose line-independent key has no equal
 * in the old version. Relocations (same class, function, callee, args; different
 * file) are not treated as introductions (benchmark C7).
 */
function diffSites(oldSites = [], newSites = []) {
  const oldByKey = indexByKey(oldSites);
  const newByKey = indexByKey(newSites);
  const oldMoves = new Set(oldSites.map(moveKey));

  const introduced = [];
  const relocated = [];
  for (const site of newSites) {
    if (oldByKey.has(site.key)) {
      continue;
    }
    if (oldMoves.has(moveKey(site))) {
      relocated.push(site);
      continue;
    }
    introduced.push(site);
  }

  const removed = [];
  const newMoves = new Set(newSites.map(moveKey));
  for (const site of oldSites) {
    if (newByKey.has(site.key)) {
      continue;
    }
    if (newMoves.has(moveKey(site))) {
      continue;
    }
    removed.push(site);
  }

  return { introduced, removed, relocated };
}

function diffPackages(oldExtract, newExtract) {
  const sites = diffSites(oldExtract.sites || [], newExtract.sites || []);
  const files = fileDiff(oldExtract.files || {}, newExtract.files || {});
  const pkg = diffPackageJson(oldExtract.packageJson, newExtract.packageJson);
  const introducedClasses = [...new Set(sites.introduced.map((s) => s.class))];
  return {
    introduced: sites.introduced,
    removed: sites.removed,
    relocated: sites.relocated,
    files,
    dependencies: pkg.dependencies,
    scripts: pkg.scripts,
    bin: pkg.bin,
    introducedClasses,
  };
}

module.exports = {
  diffSites,
  diffPackages,
  fileDiff,
  moveKey,
};
