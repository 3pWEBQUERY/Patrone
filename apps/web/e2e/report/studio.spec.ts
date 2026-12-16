import { expect, test, type Page } from '@playwright/test';
import { openPage, type Creator, STUDIO_START } from '../support/creator';
import { addMembers } from '../support/fans';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/12-studio.md at 390 and 1440 px: the prototype's
 * studio on the left, Aera on the right, with the prototype's sample page.
 * The members are compared with the prototype's sample data; the rest with
 * its empty states, as a new page has them. Run with
 * `pnpm --filter @aera/web report:photos studio`.
 */

const out = photoFolder('12-studio');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

// Toasts and announcements of the switch would lie over the panel.
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';

async function shot(page: Page, fullPage = true): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ type: 'png', fullPage, caret: 'initial' });
}

/** One picture with the prototype on the left and Aera on the right. */
async function pair(page: Page, name: string, width: number, template: Buffer, aera: Buffer) {
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: width * 2 + 24, height: 400 });
  const image = (data: Buffer) =>
    `<img src="data:image/png;base64,${data.toString('base64')}" style="width:${width}px" alt="">`;
  await sheet.setContent(
    `<body style="margin:0;display:flex;gap:24px;align-items:flex-start;background:#fff">${image(template)}${image(aera)}</body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((image) => image.complete));
  await sheet.screenshot({
    path: `${out}${name}-${width}-vorlage-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage: true,
  });
  await sheet.close();
}

async function alone(page: Page, name: string, width: number) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage: true,
    caret: 'initial',
  });
}

async function writePost(page: Page, creator: Creator, title: string, status: string) {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title,
      body: { free: 'Ein neues Stück.', locked: '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'public', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status,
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

/** The prototype's sample page with posts and members, made with the product. */
async function samplePage(page: Page) {
  const creator = await openPage(page, 'bericht-studio', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  const headers = { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
  const tagline = await page.request.patch(`/v1/creators/${creator.creatorId}/page`, {
    headers,
    data: { tagline: 'Elektronische Musik zwischen Nachtbus und Tonstudio.' },
  });
  expect(tagline.status()).toBe(200);
  await writePost(page, creator, 'Nachtbus, Take 3', 'published');
  await writePost(page, creator, 'Skizzen für das Album', 'draft');
  const editor = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  const { tiers } = (await editor.json()) as { tiers: { id: string }[] };
  const tier = tiers[0]?.id;
  if (tier === undefined) throw new Error('the onboarding made no tier');
  const emails = await addMembers(creator.creatorId, tier, [
    { label: 'lena' },
    { label: 'jonas' },
    { label: 'sofia' },
    { label: 'noah' },
    { label: 'mia' },
    { label: 'elias', ended: true },
  ]);
  const lena = emails[0];
  if (lena === undefined) throw new Error('the members are missing');
  const users = await page.request.get(
    `/v1/creators/${creator.creatorId}/members?q=${encodeURIComponent(lena)}`,
  );
  const { members } = (await users.json()) as { members: { userId: string }[] };
  const userId = members[0]?.userId;
  if (userId === undefined) throw new Error('the member is missing');
  const note = await page.request.put(`/v1/creators/${creator.creatorId}/members/${userId}/note`, {
    headers,
    data: { text: 'Kam über den Livestream im März.' },
  });
  expect(note.ok()).toBe(true);
  return { creator, lena };
}

async function openPrototype(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await page.locator('input[name=mode][value=studio]').check({ force: true });
  await page.waitForTimeout(300);
}

/** Goes to a tab of the prototype's studio, as its navigation does. */
async function templateTab(page: Page, id: string) {
  await page.evaluate((tab) => {
    (window as unknown as { openTab(id: string): void }).openTab(tab);
  }, id);
  await page.waitForTimeout(200);
}

async function aeraTab(page: Page, path: string, title: string) {
  await page.goto(`/studio${path}`);
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: title === 'Start' ? STUDIO_START : title,
      exact: true,
    }),
  ).toBeVisible();
  await page.waitForTimeout(300);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('studio areas next to the prototype', async ({ page }, info) => {
  test.slow();
  const width = widthOf(info);
  const { lena } = await samplePage(page);
  const product = await page.context().newPage();
  await product.emulateMedia({ reducedMotion: 'reduce' });
  const template = await page.context().newPage();
  await openPrototype(template);

  // A new page: the start, the content, the offers and the settings.
  await aeraTab(product, '', 'Start');
  await pair(page, 'start', width, await shot(template), await shot(product));

  await templateTab(template, 'content');
  await aeraTab(product, '/inhalte', 'Inhalte');
  await pair(page, 'inhalte', width, await shot(template), await shot(product));

  await templateTab(template, 'offers');
  await aeraTab(product, '/angebote', 'Angebote');
  await pair(page, 'angebote', width, await shot(template), await shot(product));

  await templateTab(template, 'settings');
  await aeraTab(product, '/einstellungen', 'Einstellungen');
  await pair(page, 'einstellungen', width, await shot(template), await shot(product));

  // The members with the prototype's sample data.
  await template.locator('[data-demo-switch]').check({ force: true });
  await templateTab(template, 'members');
  await aeraTab(product, '/mitglieder', 'Mitglieder');
  await expect(product.getByText('6 von 6 angezeigt')).toBeVisible();
  await pair(page, 'mitglieder', width, await shot(template), await shot(product));

  // A member's note.
  await template.locator('#panel [data-member]').first().click();
  await template.waitForTimeout(300);
  await product.getByRole('button', { name: lena, exact: true }).click();
  await expect(product.getByRole('dialog', { name: lena })).toBeVisible();
  await product.waitForTimeout(300);
  await pair(page, 'mitglied', width, await shot(template, false), await shot(product, false));
  await template.keyboard.press('Escape');
  await product.keyboard.press('Escape');

  // The phone's «Mehr».
  if (width < 900) {
    await template.locator('#stu-dock [data-more]').click();
    await template.waitForTimeout(300);
    await product
      .getByRole('navigation', { name: 'Studio' })
      .getByRole('button', { name: 'Mehr' })
      .click();
    await expect(product.getByRole('dialog', { name: 'Mehr' })).toBeVisible();
    await product.waitForTimeout(300);
    await pair(page, 'mehr', width, await shot(template, false), await shot(product, false));
  }

  // Income and insights: empty until the payments (no comparison: the
  // prototype shows them with sample figures only).
  await aeraTab(product, '/einnahmen', 'Einnahmen');
  await alone(product, 'einnahmen', width);
});
