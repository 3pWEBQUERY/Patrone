import { expect, test, type Locator, type Page } from '@playwright/test';
import { hydrated } from '../support/hydration';
import {
  joinOnPage,
  membershipScene,
  moveClock,
  untilAera,
  type MembershipScene,
} from '../support/memberships';
import {
  declinePayments,
  moveDeadline,
  recoveryLinkIn,
  startClockBehind,
  sweepRecoveries,
  untilRecovery,
} from '../support/recovery';
import { newPerson } from '../support/staff';
import { PAY_WITH, useStripeStandIn } from '../support/stripe-js';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/21-zahlungsrettung.md at 390 and 1440 px. The
 * studio's start and the segment «Zahlung offen» stand next to the
 * prototype with its sample data (the prototype's only failed-payment
 * views); the page «/zahlung» and the card and dialog in «Mitgliedschaften»
 * have no prototype (F-66) and show Aera alone. Stripe and Stripe.js are
 * the local stand-ins of the browser tests, so the payment step shows test
 * buttons where Stripe's form will be. Run with
 * `pnpm --filter @aera/web report:photos zahlungsrettung`.
 */

const out = photoFolder('21-zahlungsrettung');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const HIDE_TOASTS_AERA = '[class*="Toast-module__toast"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

async function shot(page: Page, fullPage = true): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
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

async function alone(page: Page, name: string, width: number, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage,
    caret: 'initial',
  });
}

/** One element of the page, such as a card. */
async function part(element: Locator, name: string, width: number) {
  await element.page().evaluate(() => document.fonts.ready);
  await element.scrollIntoViewIfNeeded();
  await element.page().waitForTimeout(300);
  await element.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    caret: 'initial',
  });
}

/** Goes to a tab of the prototype's studio, as its navigation does. */
async function templateTab(page: Page, id: string) {
  await page.evaluate((tab) => {
    (window as unknown as { openTab(id: string): void }).openTab(tab);
  }, id);
  await page.waitForTimeout(200);
}

async function openPrototype(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await page.locator('input[name=mode][value=studio]').check({ force: true });
  await page.waitForTimeout(300);
  // The sample data are switched on under «Einstellungen».
  await templateTab(page, 'settings');
  await page.locator('[data-demo-switch]').check({ force: true });
  await templateTab(page, 'start');
}

/** A member whose renewal failed: the recovery is open and its e-mail sent. */
async function failedRenewal(scene: MembershipScene, fan: { page: Page; email: string }) {
  const at = fan.page;
  await startClockBehind(at, fan.email);
  const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
  await untilAera(at, membershipId, (seen) => seen.status === 'active', 'the membership runs');
  await declinePayments(at, membershipId);
  await moveClock(at, membershipId, 'period_end');
  await untilAera(at, membershipId, (seen) => seen.status === 'past_due', 'Aera knows of it');
  const recovery = await untilRecovery(
    membershipId,
    (found) => found.status === 'open' && found.failMailedAt !== null,
    'the recovery is open',
  );
  const link = await recoveryLinkIn(
    fan.email,
    `Deine Zahlung an ${scene.creator.name} ist fehlgeschlagen`,
  );
  return { at, membershipId, recovery, link };
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('the studio, the page «/zahlung» and «Mitgliedschaften» with an open payment', async ({
  page,
  browser,
}, info) => {
  test.slow();
  const width = widthOf(info);
  const scene = await membershipScene(page, 'bericht-rettung');
  const fan = await newPerson(browser, 'bericht-rettung-fan', page.viewportSize());
  await useStripeStandIn(fan.page.context());
  const { at, link } = await failedRenewal(scene, fan);
  await at.emulateMedia({ reducedMotion: 'reduce' });

  // The studio's start with the task, next to the prototype's sample data.
  const template = await page.context().newPage();
  await openPrototype(template);
  await page.goto('/studio');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(page.locator('li[data-recovery]')).toHaveCount(1);
  await pair(page, 'studio-start', width, await shot(template), await shot(page));

  // «Mitglieder» with the segment «Zahlung offen».
  await templateTab(template, 'members');
  await template.locator('input[name=f-members][value=past_due]').check({ force: true });
  await page.goto('/studio/mitglieder');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  const segment = page.getByRole('radio', { name: 'Zahlung offen' });
  await hydrated(segment);
  await segment.check();
  await expect(page.getByRole('button', { name: fan.email, exact: true })).toBeVisible();
  await pair(page, 'studio-mitglieder', width, await shot(template), await shot(page));
  await template.close();

  // The member's dialog in the studio.
  await page.getByRole('button', { name: fan.email, exact: true }).click();
  await expect(page.getByRole('dialog', { name: fan.email })).toBeVisible();
  await alone(page, 'studio-mitglied', width, false);
  await page.keyboard.press('Escape');

  // «Mitgliedschaften»: the card and the dialog «Zahlung nachholen».
  await at.goto('/konto/mitgliedschaften');
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  const mine = at.getByRole('article', { name: scene.creator.name });
  await expect(mine.getByText('Zahlung offen', { exact: true })).toBeVisible();
  await part(mine, 'mitgliedschaften-karte', width);
  await alone(at, 'mitgliedschaften', width);
  const retry = mine.getByRole('button', { name: 'Erneut versuchen' });
  await hydrated(retry);
  await retry.click();
  const dialog = at.getByRole('dialog', { name: 'Zahlung nachholen' });
  await expect(
    dialog.getByText('Die Zahlung ging wieder nicht durch.', { exact: false }),
  ).toBeVisible({ timeout: 15_000 });
  await alone(at, 'mitgliedschaften-nachholen', width, false);
  await at.keyboard.press('Escape');

  // «/zahlung» through the link, without signing in: open, paying, paid.
  const viewport = page.viewportSize();
  const guest = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    ...(viewport === null ? {} : { viewport }),
  });
  await useStripeStandIn(guest);
  const pay = await guest.newPage();
  await pay.emulateMedia({ reducedMotion: 'reduce' });
  await pay.goto(link);
  await expect(pay.getByRole('heading', { level: 1 })).toContainText('ist noch offen');
  await alone(pay, 'zahlung-offen', width);
  const update = pay.getByRole('button', { name: 'Zahlungsart aktualisieren' });
  await hydrated(update);
  await update.click();
  const card = pay
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH.card, exact: true });
  await expect(card).toBeVisible();
  await alone(pay, 'zahlung-zahlungsart', width);
  await card.click();
  await expect(
    pay.getByRole('heading', { level: 1, name: 'Danke! Deine Zahlung ist da.' }),
  ).toBeVisible({ timeout: 15_000 });
  await alone(pay, 'zahlung-bezahlt', width);
  await guest.close();
  await at.context().close();
});

test('the page «/zahlung» after the grace period ran out', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const scene = await membershipScene(page, 'bericht-rettung-ende');
  const fan = await newPerson(browser, 'bericht-rettung-ende-fan', page.viewportSize());
  await useStripeStandIn(fan.page.context());
  const { at, membershipId, recovery, link } = await failedRenewal(scene, fan);

  await moveDeadline(recovery.id, new Date(Date.now() - 60_000));
  await sweepRecoveries();
  await untilRecovery(membershipId, (found) => found.status === 'lost', 'lost');
  await untilAera(at, membershipId, (seen) => seen.status === 'canceled', 'Aera ends it');

  const viewport = page.viewportSize();
  const pay = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    ...(viewport === null ? {} : { viewport }),
  });
  const gone = await pay.newPage();
  await gone.emulateMedia({ reducedMotion: 'reduce' });
  await gone.goto(link);
  await expect(
    gone.getByRole('heading', { level: 1, name: 'Diese Zahlung ist nicht mehr offen.' }),
  ).toBeVisible();
  await alone(gone, 'zahlung-vorbei', width);
  await pay.close();
  await at.context().close();
});
