// Draws the Aera app icon: the four slanted bars of the wordmark in ink on the
// paper of the cards (F-68). Writes the SVG for the browser tab, PNGs for
// phones and the web app manifest, and favicon.ico for browsers that ask for
// it on their own. Run: node tools/make-app-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Playwright comes with the web app's tests.
const { chromium } = createRequire(join(root, 'apps/web/package.json'))('@playwright/test');
const app = join(root, 'apps/web/src/app');
const pub = join(root, 'apps/web/public/icons');

const INK = '#242333';
const PAPER = '#fbf7ef';

// Geometry of .bars in packages/ui/src/components/Wordmark.module.css, in em:
// bars 0.115 wide with 0.075 gaps, 0.86 high, heights 47/100/73/34 %, each
// centred vertically, slanted by 11 degrees, corners 0.04.
function bars(em, cx, cy) {
  const width = 0.115 * em;
  const gap = 0.075 * em;
  const height = 0.86 * em;
  const total = 4 * width + 3 * gap;
  const rects = [0.47, 1, 0.73, 0.34]
    .map((share, i) => {
      const h = height * share;
      const x = i * (width + gap);
      const y = (height - h) / 2;
      const r = 0.04 * em;
      return `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${width.toFixed(2)}" height="${h.toFixed(2)}" rx="${r.toFixed(2)}"/>`;
    })
    .join('');
  return `<g fill="${INK}" transform="translate(${cx} ${cy}) skewX(-11) translate(${(-total / 2).toFixed(2)} ${(-height / 2).toFixed(2)})">${rects}</g>`;
}

/** Rounded paper square; the bars take about 60 % of its height. */
function svg({ rounded }) {
  const corner = rounded
    ? '<rect width="100" height="100" rx="22" fill="' + PAPER + '"/>'
    : `<rect width="100" height="100" fill="${PAPER}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${corner}${bars(72, 50, 50)}</svg>\n`;
}

mkdirSync(pub, { recursive: true });
writeFileSync(join(app, 'icon.svg'), svg({ rounded: true }));

const browser = await chromium.launch();
async function png(size, markup) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  await page.setContent(
    `<html><body style="margin:0">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
  );
  const buffer = await page.screenshot({ omitBackground: true });
  await page.close();
  return buffer;
}
// Phones round the corners themselves: the square icons fill to the edge.
writeFileSync(join(app, 'apple-icon.png'), await png(180, svg({ rounded: false })));
writeFileSync(join(pub, 'icon-192.png'), await png(192, svg({ rounded: false })));
writeFileSync(join(pub, 'icon-512.png'), await png(512, svg({ rounded: false })));
const small = await png(32, svg({ rounded: true }));
const medium = await png(48, svg({ rounded: true }));
await browser.close();

// favicon.ico holding two PNG images (supported by every current browser).
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size, 0);
    entry.writeUInt8(size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}
writeFileSync(
  join(app, 'favicon.ico'),
  ico([
    { size: 32, data: small },
    { size: 48, data: medium },
  ]),
);
console.log('icons written');
