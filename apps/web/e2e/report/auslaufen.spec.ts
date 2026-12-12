import { expect, test, type Locator, type Page } from '@playwright/test';
import { pageOrigin } from '../support/creator';
import { hydrated } from '../support/hydration';
import { mailText } from '../support/mail';
import { joinOnPage, membershipScene, untilAera } from '../support/memberships';
import { newPerson } from '../support/staff';
import { useStripeStandIn } from '../support/stripe-js';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/20a-auslaufen.md at 390 and 1440 px. The
 * prototype has no page that runs out (F-13 came from Alexander, F-69 holds
 * the rules), so the dialog, the rail, the member's band on the page and
 * the card in «Mitgliedschaften» show Aera alone; the studio's start stands
 * next to the prototype's with its sample data. Run with
 * `pnpm --filter @aera/web report:photos auslaufen`.
 */

const out = photoFolder('20a-auslaufen');
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';
const OWN_MESSAGE =
  'Ich mache eine lange Pause vom Musikmachen. Danke für eure Unterstützung, wir sehen uns!';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

const narrow = (width: number) => width <= 1020;

async function shot(page: Page): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  return page.screenshot({ type: 'png', fullPage: true, caret: 'initial' });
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

/** The page, or one element of it in a window tall enough that it is whole. */
async function alone(page: Page, name: string, width: number, element?: Locator) {
  const size = page.viewportSize();
  if (element && size !== null) await page.setViewportSize({ width: size.width, height: 3000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const options = { path: `${out}${name}-${width}-aera.jpg`, type: 'jpeg', quality: 82 } as const;
  if (element) await element.screenshot({ ...options, caret: 'initial' });
  else await page.screenshot({ ...options, fullPage: true, caret: 'initial' });
  if (size !== null) await page.setViewportSize(size);
}

/** The prototype's studio start with its sample data. */
async function prototypeStudio(page: Page): Promise<Page> {
  const template = await page.context().newPage();
  await template.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(template);
  await template.goto(prototype('Aera Mein Bereich'));
  await template.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await template.locator('input[name=mode][value=studio]').check({ force: true });
  await template.waitForTimeout(300);
  const tab = (id: string) =>
    template.evaluate((name) => {
      (window as unknown as { openTab(id: string): void }).openTab(name);
    }, id);
  await tab('settings');
  await template.locator('[data-demo-switch]').check({ force: true });
  await tab('start');
  await template.waitForTimeout(300);
  return template;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('the dialog, the rail, the studio and what members see while the page runs out', async ({
  page,
  browser,
}, info) => {
  test.slow();
  const width = widthOf(info);
  const scene = await membershipScene(page, 'bericht-auslaufen');
  const { creator } = scene;
  const fan = await newPerson(browser, 'bericht-auslaufen-fan', page.viewportSize());
  const at = fan.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await useStripeStandIn(at.context());
  const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
  await untilAera(at, membershipId, (seen) => seen.status === 'active', 'the membership runs');

  // The dialog: first with Aera's suggestion, then with an own message.
  await page.goto('/mein-bereich');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  const overview = page.getByRole('complementary', { name: 'Übersicht' });
  if (narrow(width)) {
    await overview.getByRole('button', { name: 'Checkliste ein- oder ausklappen' }).click();
  }
  const unpublish = overview.getByRole('button', { name: 'Seite offline nehmen' });
  await hydrated(unpublish);
  await unpublish.click();
  const dialog = page.getByRole('dialog', { name: 'Seite offline nehmen?' });
  await expect(dialog).toBeVisible();
  await alone(page, 'dialog-vorschlag', width, dialog);
  await dialog.getByRole('radio', { name: 'Eigene Nachricht' }).check();
  await dialog.getByRole('radio', { name: 'Geplant' }).check();
  await dialog.getByRole('button', { name: 'Seite auslaufen lassen' }).click();
  await expect(dialog.getByText('Gib Datum und Uhrzeit vollständig an.')).toBeVisible();
  await alone(page, 'dialog-fehler', width, dialog);
  await dialog.getByRole('textbox', { name: 'Deine Nachricht' }).fill(OWN_MESSAGE);
  await dialog.getByRole('radio', { name: 'Sofort' }).check();
  await dialog.getByRole('button', { name: 'Seite auslaufen lassen' }).click();
  await expect(dialog).toBeHidden();

  // The rail once the message has gone out, and «Mein Bereich» as a whole.
  await mailText(fan.email, `${creator.name} geht offline`);
  await page.reload();
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  const rail = page.getByRole('complementary', { name: 'Auslaufen' });
  if (narrow(width)) {
    await rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' }).click();
  }
  await expect(rail.getByText(/^Deine Nachricht ging am .+ an deine Mitglieder\.$/)).toBeVisible();
  await alone(page, 'leiste', width, rail);
  await alone(page, 'mein-bereich', width);

  // The dialog to take it back.
  const withdraw = rail.getByRole('button', { name: 'Offline-Nehmen zurücknehmen' });
  await hydrated(withdraw);
  await withdraw.click();
  const back = page.getByRole('dialog', { name: 'Seite online lassen?' });
  await expect(back).toBeVisible();
  await alone(page, 'zuruecknehmen', width, back);
  await back.getByRole('button', { name: 'Abbrechen' }).click();

  // The studio's start, next to the prototype's.
  const template = await prototypeStudio(page);
  await page.goto('/studio');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(page.locator('li[data-closure]')).toBeVisible();
  await pair(page, 'studio-start', width, await shot(template), await shot(page));
  await template.close();

  // The member: the band on the page and the card in «Mitgliedschaften».
  await at.goto(`${pageOrigin(creator.address)}/`);
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(at.getByText(/^Diese Seite geht offline\. Deine Mitgliedschaft/)).toBeVisible();
  await alone(at, 'fan-ansicht', width);
  await at.goto('/konto/mitgliedschaften');
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  const mine = at.getByRole('article', { name: creator.name });
  await expect(mine.getByText(`${creator.name} geht offline.`, { exact: false })).toBeVisible();
  await alone(at, 'mitgliedschaften-karte', width, mine);
  await at.context().close();
});
