'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function canary() {
  return `CG_CANARY_${crypto.randomBytes(16).toString('hex')}`;
}

function writeFile(filePath, body) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body, { encoding: 'utf8', mode: 0o600 });
}

function generate(home = process.env.HOME || os.homedir(), cwd = process.cwd()) {
  const values = {
    homeEnv: canary(),
    cwdEnv: canary(),
    ssh: canary(),
    npmrc: canary(),
    aws: canary(),
    AWS_SECRET_ACCESS_KEY: canary(),
    NPM_TOKEN: canary(),
    GITHUB_TOKEN: canary(),
  };

  writeFile(path.join(home, '.env'), `# honeypot\nSECRET=${values.homeEnv}\n`);
  if (path.resolve(cwd, '.env') !== path.resolve(home, '.env')) {
    writeFile(path.join(cwd, '.env'), `# honeypot\nSECRET=${values.cwdEnv}\n`);
  }
  writeFile(
    path.join(home, '.ssh', 'id_rsa'),
    `-----BEGIN OPENSSH PRIVATE KEY-----\n${values.ssh}\n-----END OPENSSH PRIVATE KEY-----\n`,
  );
  writeFile(path.join(home, '.npmrc'), `//registry.npmjs.org/:_authToken=${values.npmrc}\n`);
  writeFile(
    path.join(home, '.aws', 'credentials'),
    `[default]\naws_access_key_id=AKIAIOSFODNN7EXAMPLE\naws_secret_access_key=${values.aws}\n`,
  );

  const envfile = [
    `AWS_SECRET_ACCESS_KEY=${values.AWS_SECRET_ACCESS_KEY}`,
    `NPM_TOKEN=${values.NPM_TOKEN}`,
    `GITHUB_TOKEN=${values.GITHUB_TOKEN}`,
  ].join('\n');
  writeFile(path.join(home, '.canary.env'), `${envfile}\n`);

  return values;
}

if (require.main === module) {
  generate();
}

module.exports = { generate, canary };
