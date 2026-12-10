import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Photos for docs/berichte: each part of the component overview next to the
 * matching part of the prototypes, at 390 and 1440 px. Run with
 * `pnpm --filter @aera/web report:photos`.
 */

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const out = `${repo}docs/berichte/bilder/01-fundament/`;
const prototype = (name: string) => pathToFileURL(`${repo}vorlagen/${name}.html`).href;
// The prototypes load the same font packages from a CDN; serve them from the
// local copies instead, so both sides use identical files without network access.
const fontRoot = `${repo}packages/ui/node_modules/`;

mkdirSync(out, { recursive: true });

async function serveFontsLocally(page: Page) {
  await page.route('https://cdn.jsdelivr.net/npm/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/npm\//, '');
    const local = path.replace(/^(@fontsource(?:-variable)?\/[^@/]+)@[^/]+/, '$1');
    const body = await readFile(`${fontRoot}${local}`);
    const contentType = local.endsWith('.css') ? 'text/css' : 'font/woff2';
    await route.fulfill({ body, contentType, headers: { 'access-control-allow-origin': '*' } });
  });
}

async function photo(locator: Locator, name: string, side: 'aera' | 'vorlage', width: number) {
  await locator.scrollIntoViewIfNeeded();
  await locator.page().evaluate(() => document.fonts.ready);
  await locator.screenshot({
    path: `${out}${name}-${width}-${side}.jpg`,
    type: 'jpeg',
    quality: 82,
  });
}

const specimen = (page: Page, label: string) =>
  page.locator('p', { hasText: label }).first().locator('xpath=..');

/** Onboarding state as the prototype stores it, at a given step. */
function onboardingState(step: string) {
  return {
    v: 1,
    step,
    reached: 'offer',
    email: 'mira@example.com',
    method: 'email',
    name: 'Mira Vale',
    slug: 'mira-vale',
    slugEdited: false,
    bday: { d: '12', m: '5', y: '1994' },
    guardian: { name: '', email: '' },
    patreon: false,
    types: ['music'],
    areas: {},
    color: '#ffb38c',
    offer: { kind: 'tier', tierName: '', tierPrice: 5, tipSet: '3-5-10' },
    startedAt: 1,
  };
}

async function openOnboarding(page: Page, step: string | null) {
  await serveFontsLocally(page);
  if (step) {
    await page.addInitScript((state) => {
      localStorage.setItem('aera-v1-onboarding', JSON.stringify(state));
    }, onboardingState(step));
  }
  await page.goto(prototype('Aera Onboarding'));
  await page.waitForTimeout(400);
}

async function openGallery(page: Page) {
  await page.goto('/bauteile');
  await expect(page.getByRole('heading', { name: 'Schaltflächen' })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('title', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await photo(specimen(page, 'Titel mit zweiter Zeile'), 'titel', 'aera', width);
  await openOnboarding(page, null);
  await photo(page.locator('.step[data-step=start] h1'), 'titel', 'vorlage', width);
});

test('progress', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await photo(specimen(page, 'Fortschrittssegmente'), 'fortschritt', 'aera', width);
  await openOnboarding(page, 'types');
  await photo(page.locator('nav.progress'), 'fortschritt', 'vorlage', width);
});

test('switches', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await photo(specimen(page, 'Schalter: an, aus'), 'schalter', 'aera', width);
  await openOnboarding(page, 'areas');
  await photo(page.locator('#rows'), 'schalter', 'vorlage', width);
});

test('colours', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await photo(specimen(page, 'Farbfelder mit eigener Farbe'), 'farben', 'aera', width);
  await openOnboarding(page, 'look');
  await photo(page.locator('.step[data-step=look] fieldset').last(), 'farben', 'vorlage', width);
});

test('offer: segments, fields, buttons', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await photo(
    page.locator('section', { has: page.locator('#fields-title') }),
    'felder',
    'aera',
    width,
  );
  await photo(
    page.locator('section', { has: page.locator('#buttons-title') }),
    'schaltflaechen',
    'aera',
    width,
  );
  await photo(specimen(page, 'Segmente'), 'segmente', 'aera', width);
  await openOnboarding(page, 'offer');
  // Submitting the empty tier name shows the prototype's error state.
  await page.locator('.step[data-step=offer] button[type=submit]').click();
  await photo(page.locator('.step[data-step=offer]'), 'angebot', 'vorlage', width);
});

test('dialog', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await page
    .locator('section', { has: page.locator('#overlays-title') })
    .getByRole('button', { name: 'Jetzt veröffentlichen' })
    .click();
  await photo(page.getByRole('dialog'), 'dialog', 'aera', width);

  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.evaluate(() => (window as unknown as { publishDialog: () => void }).publishDialog());
  await photo(page.locator('#modal'), 'dialog', 'vorlage', width);
});

test('toast', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await page
    .locator('section', { has: page.locator('#overlays-title') })
    .getByRole('button', { name: 'Löschen' })
    .click();
  const toast = page.getByRole('status').filter({ hasText: 'Beitrag gelöscht.' });
  await expect(toast).toBeVisible();
  await page.waitForTimeout(500);
  await photo(toast, 'toast', 'aera', width);

  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.evaluate(() =>
    (window as unknown as { toast: (text: string, undo: () => void) => void }).toast(
      'Beitrag gelöscht.',
      () => undefined,
    ),
  );
  await page.waitForTimeout(500);
  await photo(page.locator('#toast'), 'toast', 'vorlage', width);
});

test('empty states, card, badges, chips', async ({ page }, info) => {
  const width = info.project.use.viewport?.width ?? 0;
  await openGallery(page);
  await photo(specimen(page, 'Leerzustände'), 'leerzustand', 'aera', width);
  await photo(
    page.locator('section', { has: page.locator('#surfaces-title') }),
    'karte-badges',
    'aera',
    width,
  );
  await photo(specimen(page, 'Chips'), 'chips', 'aera', width);

  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await photo(page.locator('#sections .empty').first(), 'leerzustand', 'vorlage', width);
  await photo(page.locator('.bar-end'), 'status', 'vorlage', width);
  await page.evaluate(() => {
    // Globals of the prototype's classic script.
    const scope = window as unknown as { setMode: (mode: string) => void };
    (0, eval)("studioTab='members'");
    scope.setMode('studio');
  });
  await page.waitForTimeout(300);
  // Only the head, the chips and the first rows of the long sample list; the
  // studio's bottom navigation is hidden so it does not cover the card.
  await page.addStyleTag({ content: '.stu-dock{visibility:hidden!important}' });
  const card = page.locator('#panel .card').first();
  await card.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = await card.boundingBox();
  if (!box) throw new Error('Members card not found');
  await page.screenshot({
    path: `${out}karte-badges-${width}-vorlage.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage: true,
    clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 560) },
  });
});
