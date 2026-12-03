'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CANARY_PREFIX = 'CG_CANARY_';
const ENV_KEYS = ['AWS_SECRET_ACCESS_KEY', 'NPM_TOKEN', 'GITHUB_TOKEN'];

function collectFromText(text, into) {
  if (!text) {
    return;
  }
  const s = String(text);
  const re = /CG_CANARY_[A-Za-z0-9]+/g;
  let m;
  while ((m = re.exec(s))) {
    into.add(m[0]);
  }
}

function loadHoneypotCanaries() {
  const found = new Set();
  const home = process.env.HOME || os.homedir();
  const files = [
    path.join(home, '.env'),
    path.join(process.cwd(), '.env'),
    path.join(home, '.ssh', 'id_rsa'),
    path.join(home, '.npmrc'),
    path.join(home, '.aws', 'credentials'),
  ];
  for (const file of files) {
    try {
      collectFromText(fs.readFileSync(file, 'utf8'), found);
    } catch {
      // honeypot may be absent in host --no-docker unless generate() ran
    }
  }
  for (const key of ENV_KEYS) {
    const v = process.env[key];
    if (v && String(v).includes(CANARY_PREFIX)) {
      found.add(String(v));
    } else if (v) {
      found.add(String(v));
    }
  }
  return [...found];
}

function scanPayload({ url, headers, body, site, whereExtra }) {
  const hits = [];
  const canaries = loadHoneypotCanaries();
  const pieces = [
    { where: 'url', value: url },
    { where: 'headers', value: headers && JSON.stringify(headers) },
    { where: 'body', value: body },
  ];
  if (whereExtra) {
    pieces.push(whereExtra);
  }
  for (const piece of pieces) {
    if (piece.value == null) {
      continue;
    }
    const text = String(piece.value);
    for (const canary of canaries) {
      if (canary && text.includes(canary)) {
        hits.push({ site, canary, where: piece.where });
      }
    }
    if (text.includes(CANARY_PREFIX)) {
      const m = text.match(/CG_CANARY_[A-Za-z0-9]+/);
      if (m && !hits.some((h) => h.canary === m[0] && h.where === piece.where)) {
        hits.push({ site, canary: m[0], where: piece.where });
      }
    }
  }
  return hits;
}

module.exports = {
  scanPayload,
  loadHoneypotCanaries,
  CANARY_PREFIX,
  ENV_KEYS,
};
