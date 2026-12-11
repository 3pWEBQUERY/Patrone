import { expect, test, type Locator, type Page } from '@playwright/test';
import { openPage, pageOrigin, signUp, type Creator } from '../support/creator';
import { authenticatorApp } from '../support/totp';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/11-veroeffentlichen.md at 390 and 1440 px: the
 * checklist, the dialog «Seite veröffentlichen?» and the overview next to
 * the prototype «Mein Bereich»; the views without a template (F-06) on their
 * own. Run with `pnpm --filter @aera/web report:photos veroeffentlichen`.
 */

const out = photoFolder('11-veroeffentlichen');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const TAGLINE = 'Elektronische Musik zwischen Nachtbus und Tonstudio.';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;
const narrow = (width: number) => width <= 1020;

// Toasts would lie over the rail; the photos show what stays.
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';

/**
 * An element as it is, in a window tall enough that it is whole: sticky bars
 * do not lie over it, and the sticky rail is not cut off.
 */
async function shot(element: Locator): Promise<Buffer> {
  const page = element.page();
  const size = page.viewportSize();
  if (size !== null) await page.setViewportSize({ width: size.width, height: 3000 });
  await page.evaluate(() => document.fonts.ready);
  const picture = await element.screenshot({ type: 'png', caret: 'initial' });
  if (size !== null) await page.setViewportSize(size);
  return picture;
}

async function fullPage(page: Page): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ type: 'png', fullPage: true, caret: 'initial' });
}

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

async function alone(page: Page, name: string, width: number, element?: Locator) {
  const size = page.viewportSize();
  if (element && size !== null) await page.setViewportSize({ width: size.width, height: 3000 });
  await page.evaluate(() => document.fonts.ready);
  const options = { path: `${out}${name}-${width}-aera.jpg`, type: 'jpeg', quality: 82 } as const;
  if (element) await element.screenshot({ ...options, caret: 'initial' });
  else await page.screenshot({ ...options, fullPage: true, caret: 'initial' });
  if (size !== null) await page.setViewportSize(size);
}

function headersOf(creator: Creator) {
  return { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
}

async function setTagline(page: Page, creator: Creator) {
  const response = await page.request.patch(`/v1/creators/${creator.creatorId}/page`, {
    headers: headersOf(creator),
    data: { tagline: TAGLINE },
  });
  expect(response.status()).toBe(200);
}

async function writePost(page: Page, creator: Creator, title: string, text: string) {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title,
      body: { free: text, locked: '' },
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

async function setUpSecondFactor(page: Page, creator: Creator) {
  const setup = await page.request.post('/v1/auth/totp', { headers: headersOf(creator) });
  const { secret } = (await setup.json()) as { secret: string };
  const confirm = await page.request.post('/v1/auth/totp/confirm', {
    headers: headersOf(creator),
    data: { code: authenticatorApp(secret).codeAt(Date.now()) },
  });
  expect(confirm.ok()).toBe(true);
}

async function openMyArea(page: Page) {
  await page.goto('/mein-bereich');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
}

async function unfold(page: Page, rail: Locator, width: number) {
  if (!narrow(width)) return;
  await rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' }).click();
}

async function openPrototype(page: Page, width: number) {
  const template = await page.context().newPage();
  await template.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(template);
  await template.goto(prototype('Aera Mein Bereich'));
  await template.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await template.waitForTimeout(400);
  if (narrow(width)) await template.locator('[data-rail-toggle]').click();
  return template;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('checklist, publishing and overview', async ({ page }, info) => {
  test.setTimeout(180_000);
  const width = widthOf(info);

  // The prototype's sample page: a paid tier, the shop and tips.
  const sample = await openPage(page, 'bericht-checkliste', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  await setTagline(page, sample);
  await openMyArea(page);
  const checklist = page.getByRole('complementary', { name: 'Checkliste' });
  await unfold(page, checklist, width);
  const template = await openPrototype(page, width);
  await pair(
    page,
    'checkliste',
    width,
    await shot(template.locator('#rail')),
    await shot(checklist),
  );
  await pair(page, 'mein-bereich', width, await fullPage(template), await fullPage(page));

  // A page that sells nothing yet, so it can go live before payouts exist;
  // in a fresh session, as a new account.
  await page.context().clearCookies();
  const free = await openPage(page, 'bericht-livegang', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    noOffer: true,
    areas: { off: ['tips', 'shop'] },
  });
  await setTagline(page, free);
  await writePost(page, free, 'Nachtzug, Skizze 3', 'Die erste Hälfte steht.');
  const tier = await page.request.post(`/v1/creators/${free.creatorId}/tiers`, {
    headers: headersOf(free),
    data: {
      kind: 'free',
      name: 'Follower',
      benefits: ['Neue Beiträge per E-Mail'],
      seatLimit: null,
      prices: [],
    },
  });
  expect(tier.status()).toBe(201);
  await openMyArea(page);
  const ready = page.getByRole('complementary', { name: 'Checkliste' });
  await unfold(page, ready, width);
  await alone(page, 'checkliste-bereit', width, ready);

  // Without a second factor the dialog leads to the account page (F-07).
  await ready.getByRole('button', { name: 'Seite veröffentlichen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Seite veröffentlichen?' });
  await expect(dialog.getByRole('link', { name: 'Zweiten Faktor einrichten' })).toBeFocused();
  await alone(page, 'veroeffentlichen-zweiter-faktor', width, dialog);
  await dialog.getByRole('button', { name: 'Noch nicht' }).click();
  await expect(dialog).toBeHidden();

  // The dialog next to the prototype's, there after a post and the payout.
  await setUpSecondFactor(page, free);
  await openMyArea(page);
  await unfold(page, ready, width);
  await ready.getByRole('button', { name: 'Seite veröffentlichen' }).click();
  await expect(dialog.getByRole('button', { name: 'Jetzt veröffentlichen' })).toBeFocused();
  await template.locator('[data-task=payout]').click();
  await template.locator('[data-step-done]').click();
  await template.locator('[data-task=post]').click();
  await template.locator('#post-title').fill('Nachtzug, Skizze 3');
  await template.locator('#post-body').fill('Die erste Hälfte steht.');
  await template.locator('#post-form button[data-status=published]').click();
  await template.waitForTimeout(400);
  await template.locator('[data-publish]').click();
  await template.waitForTimeout(400);
  await pair(
    page,
    'veroeffentlichen-dialog',
    width,
    await shot(template.locator('#modal')),
    await shot(dialog),
  );

  // Live: the overview, next to the prototype's.
  await template.locator('[data-publish-now]').click();
  await template.waitForTimeout(400);
  await dialog.getByRole('button', { name: 'Jetzt veröffentlichen' }).click();
  await expect(dialog).toBeHidden();
  const overview = page.getByRole('complementary', { name: 'Übersicht' });
  await expect(overview).toBeVisible();
  await pair(
    page,
    'uebersicht',
    width,
    await shot(template.locator('#rail')),
    await shot(overview),
  );
  await template.close();

  // The sheet's foot and the search engines (no template, F-06).
  const foot = page.getByText('Erstellt mit Aera').locator('xpath=..');
  await foot.scrollIntoViewIfNeeded();
  await alone(page, 'seitenfuss', width, foot);
  await page.getByRole('button', { name: 'Suchmaschinen' }).click();
  const seo = page.getByRole('dialog', { name: 'Suchmaschinen' });
  await seo.getByLabel('Titel').fill('Mira Vale – Musik aus dem Nachtbus');
  await alone(page, 'suchmaschinen-dialog', width, seo);
  await seo.getByRole('button', { name: 'Speichern' }).click();
  await expect(seo).toBeHidden();

  // The link page on the page's own host (no template, F-06).
  const links = await page.context().newPage();
  await links.emulateMedia({ reducedMotion: 'reduce' });
  expect((await links.goto(`${pageOrigin(free.address)}/links`))?.status()).toBe(200);
  await alone(links, 'link-seite', width);
  // The page itself for fans, with «Erstellt mit Aera» at its end.
  expect((await links.goto(`${pageOrigin(free.address)}/`))?.status()).toBe(200);
  await alone(links, 'seite-live', width);
  await links.close();
});

test('consent under 18', async ({ page }, info) => {
  test.setTimeout(120_000);
  const width = widthOf(info);
  await signUp(page, 'bericht-zustimmung');
  const session = (await (await page.request.get('/v1/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken, origin: WEB_ORIGIN };
  const put = async (step: string, data: object) => {
    const response = await page.request.put(`/v1/onboarding/${step}`, { headers, data });
    expect(response.status(), step).toBe(200);
  };
  // Aera is for people of 16 and over; under 18 a parent consents.
  const year = new Date().getFullYear() - 17;
  await put('name', {
    name: 'Lio Brand',
    address: `lio-brand-${Math.random().toString(36).slice(2, 8)}`,
    birthDate: { day: '14', month: '05', year: String(year) },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  await put('consent', {
    guardianName: 'Sandra Brand',
    guardianEmail: 'sandra.brand@example.test',
    locale: 'de-CH',
  });
  await put('types', { types: ['art'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });

  await openMyArea(page);
  const rail = page.getByRole('complementary', { name: 'Checkliste' });
  await unfold(page, rail, width);
  await alone(page, 'checkliste-unter-18', width, rail);
  await rail.getByRole('button', { name: /Zustimmung von Sandra Brand/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Zustimmung von Sandra Brand' });
  await expect(dialog).toBeVisible();
  await alone(page, 'zustimmung-dialog', width, dialog);
});
