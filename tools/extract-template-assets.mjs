#!/usr/bin/env node
// Extracts embedded base64 assets (images, audio) from the HTML prototypes in
// vorlagen/ and writes a stripped copy of each prototype that is small enough
// to read. The stripped copies reference the assets as __ASSET__/<file>.
//
// Usage: node tools/extract-template-assets.mjs
// Output: vorlagen/_extrahiert/ (git-ignored)

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const sourceDir = join(root, 'vorlagen');
const outDir = join(sourceDir, '_extrahiert');
const assetDir = join(outDir, 'assets');
mkdirSync(assetDir, { recursive: true });

const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'font/woff2': 'woff2',
};
// Small data URIs (inline SVG icons in CSS) stay in place.
const MIN_LENGTH = 2000;
const DATA_URI = /data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)/g;

const seen = new Map(); // sha1 -> file name, so identical assets are stored once

for (const file of readdirSync(sourceDir).filter((name) => name.endsWith('.html'))) {
  const html = readFileSync(join(sourceDir, file), 'utf8');
  const prefix = basename(file, '.html')
    .replace(/^Aera\s+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-');
  let count = 0;
  const stripped = html.replace(DATA_URI, (match, mime, data) => {
    if (data.length < MIN_LENGTH) return match;
    const bytes = Buffer.from(data.replace(/\s/g, ''), 'base64');
    const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 10);
    let name = seen.get(hash);
    if (!name) {
      count += 1;
      name = `${prefix}-${String(count).padStart(2, '0')}-${hash}.${EXTENSIONS[mime] ?? mime.split('/')[1]}`;
      writeFileSync(join(assetDir, name), bytes);
      seen.set(hash, name);
      console.log(`${name}  ${mime}  ${bytes.length} bytes`);
    }
    return `__ASSET__/${name}`;
  });
  writeFileSync(join(outDir, file), stripped);
  console.log(`${file}: ${html.length} -> ${stripped.length} characters`);
}
