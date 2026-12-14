import { expect, test, type Locator, type Page } from '@playwright/test';
import { hydrated } from '../support/hydration';
import { signUp } from '../support/creator';
import { livePage } from '../support/staff';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/13-entdecken.md at 390 and 1440 px. The two
 * sections of the home page that still follow the prototype «Aera
 * Startseite», the calculator and the feed, stand next to it (both with
 * reduced motion); the profile and the watch list next to the prototype's
 * dialogs. /entdecken, the studio card «Entdecken» and the account card
 * «Persönliche Empfehlung» have no prototype and show Aera alone. The rest
 * of the home page is the scroll page of section 13a and has its own photos
 * (startseite.spec.ts); the photos «startseite-oben», «-community»,
 * «-fuer-creator» and «-mitgliedschaft» in the folder show the page before
 * it. Run with `pnpm --filter @aera/web report:photos entdecken`.
 */

const out = photoFolder('13-entdecken');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function shot(page: Page): Promise<Buffer> {
  await settle(page);
  return page.screenshot({ type: 'png', caret: 'initial' });
}

async function element(locator: Locator): Promise<Buffer> {
  await locator.scrollIntoViewIfNeeded();
  await settle(locator.page());
  return locator.screenshot({ type: 'png', caret: 'initial' });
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
    quality: 80,
    fullPage: true,
  });
  await sheet.close();
}

async function alone(target: Page | Locator, name: string, width: number) {
  const page = 'page' in target ? target.page() : target;
  if ('page' in target) await target.scrollIntoViewIfNeeded();
  await settle(page);
  await target.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
}

async function openPrototype(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Startseite'));
  await page.waitForTimeout(300);
}

/** The sections of the home page that still follow the template, by its ids. */
const SECTIONS = ['preise', 'entdecken'] as const;

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('the home page, /entdecken, the studio card and the account card', async ({
  page,
  browser,
}, info) => {
  test.slow();
  const width = widthOf(info);
  const creator = await livePage(page, 'bericht-entdecken', 'Erster Ton');

  // A visitor without an account, as the prototype shows the page.
  const viewport = page.viewportSize();
  const context = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    reducedMotion: 'reduce',
    ...(viewport === null ? {} : { viewport }),
    deviceScaleFactor: 2,
  });
  const fan = await context.newPage();
  const template = await context.newPage();
  await openPrototype(template);

  await fan.goto('/');
  await fan.addStyleTag({ content: HIDE_TOASTS_AERA });
  await hydrated(fan.getByRole('searchbox', { name: 'Creator durchsuchen' }));
  for (const id of SECTIONS) {
    await pair(
      fan,
      `startseite-${id}`,
      width,
      await element(template.locator(`#${id}`)),
      await element(fan.locator(`#${id}`)),
    );
  }

  // The profile: the prototype's first example, Aera's newest page.
  await template.locator('[data-profile="1"]').first().click();
  await expect(template.locator('#dialog')).toBeVisible();
  await fan.getByRole('searchbox', { name: 'Creator durchsuchen' }).fill(creator.name);
  const open = fan.getByRole('button', { name: creator.name, exact: true });
  await open.click();
  const profile = fan.getByRole('dialog', { name: creator.name });
  await expect(profile.getByText('Öffentlicher Beitrag: Erster Ton')).toBeVisible();
  await pair(fan, 'profil', width, await shot(template), await shot(fan));

  // Both keep the profile and show the watch list.
  await template.locator('[data-profile-save="1"]').click();
  await template.keyboard.press('Escape');
  await template.waitForTimeout(300);
  await template.locator('[data-action="saved"]').click();
  await profile.getByRole('button', { name: 'Profil merken' }).click();
  await fan.keyboard.press('Escape');
  await fan.getByRole('contentinfo').getByRole('button', { name: 'Merkliste' }).click();
  await expect(fan.getByRole('dialog', { name: 'Merkliste' })).toBeVisible();
  await pair(fan, 'merkliste', width, await shot(template), await shot(fan));
  await fan.keyboard.press('Escape');
  await template.close();

  // /entdecken has no prototype: its own page for the feed (F-29).
  await fan.goto('/entdecken');
  await fan.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(fan.getByRole('heading', { level: 1, name: 'Creator entdecken.' })).toBeVisible();
  await alone(fan, 'entdecken', width);
  await context.close();

  // The creator's studio card and the account card (no prototype, F-06).
  await page.goto('/studio/einstellungen');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  const city = page.getByRole('textbox', { name: 'Ort', exact: true });
  await hydrated(city);
  await city.fill('Zürich');
  await page.getByRole('button', { name: 'Ort speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Ort gespeichert.' })).toBeAttached();
  const studioCard = page
    .locator('section, div')
    .filter({ has: page.getByRole('heading', { name: 'Entdecken', exact: true }) })
    .filter({ has: page.getByRole('switch', { name: /^Im Entdecken-Feed zeigen/ }) })
    .last();
  await alone(studioCard, 'studio-entdecken', width);

  await page.goto('/konto/daten#empfehlung');
  const consent = page.getByRole('switch', { name: /^Passende Creator empfehlen/ });
  await hydrated(consent);
  await consent.check();
  await expect(page.getByText('Die persönliche Empfehlung ist eingeschaltet.')).toBeVisible();
  await alone(page.locator('#empfehlung'), 'konto-empfehlung', width);

  // A signed-in fan with consent sees the order note and its link.
  const readerContext = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    reducedMotion: 'reduce',
    ...(viewport === null ? {} : { viewport }),
    deviceScaleFactor: 2,
  });
  const reader = await readerContext.newPage();
  await signUp(reader, 'bericht-entdecken-fan');
  await reader.goto('/konto/daten#empfehlung');
  const fanConsent = reader.getByRole('switch', { name: /^Passende Creator empfehlen/ });
  await hydrated(fanConsent);
  await fanConsent.check();
  await expect(reader.getByText('Die persönliche Empfehlung ist eingeschaltet.')).toBeVisible();
  await reader.goto('/entdecken');
  await reader.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(reader.getByText('Sortiert nach deiner persönlichen Empfehlung.')).toBeVisible();
  await alone(reader, 'entdecken-empfehlung', width);
  await readerContext.close();
});
