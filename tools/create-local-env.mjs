#!/usr/bin/env node
// Creates .env from .env.example with fresh random secrets for local
// development and CI. Refuses to overwrite an existing .env.
//
//   node tools/create-local-env.mjs            create .env
//   node tools/create-local-env.mjs --force    replace .env (new passwords!)
//   node tools/create-local-env.mjs --update   add variables that .env lacks,
//                                              keeping every existing value
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = `${root}.env`;
const example = readFileSync(`${root}.env.example`, 'utf8');

const secret = () => randomBytes(24).toString('hex');
/** Secrets that only need to be random; filled in whenever they are added. */
const generated = {
  AUTH_ENCRYPTION_KEY: () => randomBytes(32).toString('hex'),
  EMAIL_LINK_SECRET: () => randomBytes(32).toString('hex'),
};

const names = (text) =>
  new Set([...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]));

if (process.argv.includes('--update')) {
  if (!existsSync(target)) {
    console.error('.env does not exist yet. Run without --update first.');
    process.exit(1);
  }
  const current = readFileSync(target, 'utf8');
  const present = names(current);
  const added = [];
  for (const line of example.split('\n')) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match || present.has(match[1])) continue;
    const [, name, value] = match;
    added.push(`${name}=${generated[name] ? generated[name]() : value}`);
  }
  if (added.length === 0) {
    console.log('.env already has every variable.');
  } else {
    writeFileSync(
      target,
      `${current.replace(/\n*$/, '\n')}\n# Added by tools/create-local-env.mjs --update\n${added.join('\n')}\n`,
      {
        mode: 0o600,
      },
    );
    console.log(`Added to .env: ${added.map((line) => line.split('=')[0]).join(', ')}`);
  }
  process.exit(0);
}

if (existsSync(target) && !process.argv.includes('--force')) {
  console.error(
    '.env already exists. Pass --force to replace it, or --update to add missing variables.',
  );
  process.exit(1);
}

const postgres = secret();
const redis = secret();

let text = example;
const set = (name, value) => {
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  if (!pattern.test(text)) throw new Error(`${name} missing in .env.example`);
  text = text.replace(pattern, `${name}=${value}`);
};

set('POSTGRES_PASSWORD', postgres);
set('REDIS_PASSWORD', redis);
set('S3_ACCESS_KEY_ID', `aera${randomBytes(8).toString('hex')}`);
set('S3_SECRET_ACCESS_KEY', secret());
for (const [name, make] of Object.entries(generated)) set(name, make());
text = text.replace('postgresql://aera:CHANGE_ME@', `postgresql://aera:${postgres}@`);
text = text.replace('redis://:CHANGE_ME@', `redis://:${redis}@`);

writeFileSync(target, text, { mode: 0o600 });
console.log('Created .env with new local secrets.');
