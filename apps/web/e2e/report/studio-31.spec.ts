import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { openPage } from '../support/creator';
import { addMembers } from '../support/fans';
import { photoFolder, repo } from './prototypes';

/**
 * Photos for docs/berichte/31-studio.md (F-87): each area of the studio at
 * 390 and 1440 px, and at 1440 px next to Alexander's image of 16.12.2026
 * (left). The page is made with the product, so its figures are real and
 * small, not the images' examples. Run with
 * `pnpm --filter @aera/web report:photos studio-31`.
 */

const out = photoFolder('31-studio');
const images = `${repo}vorlagen/studio-2026-12-16/`;
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const HIDE_TOASTS = '[class*="Toast-module__"]{visibility:hidden !important}';

/** The areas in the order of the navigation, with their image and heading. */
const AREAS = [
  { slug: '', name: 'start', image: '09-start', heading: /^Guten (Morgen|Tag|Abend), Mira Vale$/ },
  { slug: 'inhalte', name: 'inhalte', image: '05-inhalte', heading: 'Inhalte' },
  { slug: 'angebote', name: 'angebote', image: '08-angebote', heading: 'Angebote' },
  {
    slug: 'community',
    name: 'community',
    image: '03-community-postfach',
    heading: 'Community',
  },
  { slug: 'live', name: 'live', image: '04-live', heading: 'Live' },
  { slug: 'mitglieder', name: 'mitglieder', image: '11-mitglieder', heading: 'Mitglieder' },
  { slug: 'einnahmen', name: 'einnahmen', image: '02-einnahmen', heading: 'Einnahmen' },
  {
    slug: 'auswertungen',
    name: 'auswertungen',
    image: '10-auswertungen',
    heading: 'Auswertungen',
  },
  {
    slug: 'einstellungen',
    name: 'einstellungen',
    image: '01-einstellungen',
    heading: 'Einstellungen',
  },
] as const;

async function writePost(page: Page, creatorId: string, csrfToken: string, title: string) {
  const response = await page.request.post(`/v1/creators/${creatorId}/posts`, {
    headers: { 'x-csrf-token': csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title,
      body: { free: 'Diese Woche habe ich das Set komplett umgebaut.', locked: '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'public', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status()).toBe(201);
}

/** One picture: the image of 16.12.2026 on the left, Aera on the right. */
async function pair(page: Page, name: string, image: string, aera: Buffer) {
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: 1440 * 2 + 24, height: 400 });
  const template = readFileSync(`${images}${image}.webp`).toString('base64');
  await sheet.setContent(
    `<body style="margin:0;display:flex;gap:24px;align-items:flex-start;background:#fff">` +
      `<img src="data:image/webp;base64,${template}" style="width:1440px" alt="">` +
      `<img src="data:image/png;base64,${aera.toString('base64')}" style="width:1440px" alt=""></body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((entry) => entry.complete));
  await sheet.screenshot({
    path: `${out}${name}-1440-bild-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
  });
  await sheet.close();
}

test('the studio after the images of 16.12.2026', async ({ page }, info) => {
  test.setTimeout(240_000);
  const width = info.project.use.viewport?.width ?? 1440;
  const creator = await openPage(page, 'bericht-studio-31', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    types: ['streamer'],
    areas: { on: ['inbox'] },
    tier: { name: 'Atelier', amount: 1200 },
  });
  await writePost(page, creator.creatorId, creator.csrfToken, 'Studio-Tagebuch 12: Neues Set');
  await writePost(page, creator.creatorId, creator.csrfToken, 'Meine Ausrüstung 2026');
  const editor = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  const { tiers } = (await editor.json()) as { tiers: { id: string }[] };
  const tier = tiers[0]?.id;
  if (tier === undefined) throw new Error('the onboarding made no tier');
  await addMembers(creator.creatorId, tier, [
    { label: 'noah' },
    { label: 'jonas' },
    { label: 'lea' },
    { label: 'sarah', ended: true },
  ]);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const area of AREAS) {
    await page.goto(area.slug === '' ? '/studio' : `/studio/${area.slug}`);
    await page.addStyleTag({ content: HIDE_TOASTS });
    await expect(page.getByRole('heading', { level: 1, name: area.heading })).toBeVisible();
    await page.waitForTimeout(400);
    await page.evaluate(() => document.fonts.ready);
    const shot = await page.screenshot({ type: 'png', fullPage: width !== 1440, caret: 'initial' });
    await page.screenshot({
      path: `${out}${area.name}-${width}-aera.jpg`,
      type: 'jpeg',
      quality: 80,
      fullPage: true,
      caret: 'initial',
    });
    if (width === 1440) await pair(page, area.name, area.image, shot);
  }
});
