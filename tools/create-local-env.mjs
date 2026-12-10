#!/usr/bin/env node
// Creates .env from .env.example with fresh random secrets for local
// development and CI. Refuses to overwrite an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = `${root}.env`;

if (existsSync(target) && !process.argv.includes('--force')) {
  console.error('.env already exists. Pass --force to replace it.');
  process.exit(1);
}

const secret = () => randomBytes(24).toString('hex');
const postgres = secret();
const redis = secret();

let text = readFileSync(`${root}.env.example`, 'utf8');
const set = (name, value) => {
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  if (!pattern.test(text)) throw new Error(`${name} missing in .env.example`);
  text = text.replace(pattern, `${name}=${value}`);
};

set('POSTGRES_PASSWORD', postgres);
set('REDIS_PASSWORD', redis);
set('S3_ACCESS_KEY_ID', `aera${randomBytes(8).toString('hex')}`);
set('S3_SECRET_ACCESS_KEY', secret());
text = text.replace('postgresql://aera:CHANGE_ME@', `postgresql://aera:${postgres}@`);
text = text.replace('redis://:CHANGE_ME@', `redis://:${redis}@`);

writeFileSync(target, text, { mode: 0o600 });
console.log('Created .env with new local secrets.');
