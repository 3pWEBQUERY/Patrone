import { expect, test, type Page } from '@playwright/test';
import { STUDIO_START } from '../support/creator';
import { sellPost } from '../support/income';
import { joinOnPage, membershipScene, untilAera } from '../support/memberships';
import { buyPost, dashboardRefund, paidOrder, untilRefunds } from '../support/reversals';
import { newPerson } from '../support/staff';
// Not a React hook: the alias keeps the hooks rule off this file.
import { useStripeStandIn as serveStripeJs } from '../support/stripe-js';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/23-einnahmen.md at 390 and 1440 px: the
 * prototype's studio with its sample data on the left, Aera with real
 * payments on the right (two purchases, a membership, a part refunded).
 * The figures differ by design: the prototype invents them. Run with
 * `pnpm --filter @aera/web report:photos einnahmen`.
 */

const out = photoFolder('23-einnahmen');
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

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
  await sheet.waitForFunction(() => [...document.images].every((one) => one.complete));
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

/** The prototype's studio with its sample data. */
async function openPrototype(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await page.locator('input[name=mode][value=studio]').check({ force: true });
  await page.waitForTimeout(300);
  await templateTab(page, 'settings');
  await page.locator('[data-demo-switch]').check({ force: true });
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

test('income and insights next to the prototype', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);

  // A page with a tier and a post sold on its own; two purchases, a member,
  // CHF 1 of one purchase back from Stripe's dashboard.
  const scene = await membershipScene(page, 'bericht-einnahmen');
  const sold = { creator: scene.creator, post: await sellPost(page, scene.creator) };
  const fans = [];
  for (const label of ['bericht-einnahmen-a', 'bericht-einnahmen-b']) {
    const fan = await newPerson(browser, label, page.viewportSize());
    await serveStripeJs(fan.page.context());
    fans.push({ ...fan, paid: await paidOrder(await buyPost(fan.page, sold)) });
  }
  const member = await newPerson(browser, 'bericht-einnahmen-m', page.viewportSize());
  await serveStripeJs(member.page.context());
  const membershipId = await joinOnPage(member.page, scene, scene.fan, 'card');
  await untilAera(member.page, membershipId, (seen) => seen.status === 'active', 'active');
  const second = fans[1];
  if (second === undefined) throw new Error('the second purchase is missing');
  await dashboardRefund(page, second.paid.paymentIntent, 100);
  await untilRefunds(
    second.paid.paymentId,
    (refunds) => refunds[0]?.status === 'succeeded',
    'the part refunded is booked',
  );

  const template = await page.context().newPage();
  await openPrototype(template);
  const product = await page.context().newPage();
  await product.emulateMedia({ reducedMotion: 'reduce' });

  await templateTab(template, 'start');
  await aeraTab(product, '', 'Start');
  await expect(product.locator('table[data-recent-payments] tbody tr')).toHaveCount(3);
  await pair(page, 'start', width, await shot(template), await shot(product));

  await templateTab(template, 'income');
  await aeraTab(product, '/einnahmen', 'Einnahmen');
  await expect(product.locator('table[data-income] tbody tr')).toHaveCount(4);
  await pair(page, 'einnahmen', width, await shot(template), await shot(product));

  // A payment's dialog.
  await template.locator('[data-payment]').first().click();
  await template.waitForTimeout(300);
  await product.getByRole('button', { name: second.email, exact: true }).first().click();
  await expect(product.getByRole('dialog')).toBeVisible();
  await product.waitForTimeout(300);
  await pair(page, 'zahlung', width, await shot(template, false), await shot(product, false));
  await template.keyboard.press('Escape');
  await product.keyboard.press('Escape');

  await templateTab(template, 'insights');
  await aeraTab(product, '/auswertungen', 'Auswertungen');
  await expect(product.locator('[data-chart]')).toBeVisible();
  await pair(page, 'auswertungen', width, await shot(template), await shot(product));

  // A column's tooltip, on focus as with the pointer.
  await product.locator('[data-chart] button').last().focus();
  await product.waitForTimeout(200);
  await alone(product, 'auswertungen-tooltip', width);

  // Settings › data with the three exports (the prototype has two).
  await aeraTab(product, '/einstellungen', 'Einstellungen');
  await product.getByText('Zahlungen exportieren', { exact: true }).scrollIntoViewIfNeeded();
  await alone(product, 'einstellungen', width);

  await Promise.all([...fans, member].map((one) => one.page.context().close()));
});
