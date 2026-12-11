import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';

/** Shared by the photo specs: the prototypes and where the photos go. */
export const repo = fileURLToPath(new URL('../../../../', import.meta.url));

export const prototype = (name: string) => pathToFileURL(`${repo}vorlagen/${name}.html`).href;

/** The folder for a report's photos, e.g. `01-fundament`. */
export function photoFolder(report: string): string {
  const folder = `${repo}docs/berichte/bilder/${report}/`;
  mkdirSync(folder, { recursive: true });
  return folder;
}

// The prototypes load the same font packages from a CDN; serve them from the
// local copies instead, so both sides use identical files without network access.
const fontRoot = `${repo}packages/ui/node_modules/`;

export async function serveFontsLocally(page: Page) {
  await page.route('https://cdn.jsdelivr.net/npm/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/npm\//, '');
    const local = path.replace(/^(@fontsource(?:-variable)?\/[^@/]+)@[^/]+/, '$1');
    const body = await readFile(`${fontRoot}${local}`);
    const contentType = local.endsWith('.css') ? 'text/css' : 'font/woff2';
    await route.fulfill({ body, contentType, headers: { 'access-control-allow-origin': '*' } });
  });
}
