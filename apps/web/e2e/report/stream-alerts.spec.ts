import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from '../support/axe';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from '../support/creator';
import { hydrated } from '../support/hydration';
import { sellPost } from '../support/income';
import { setUpPayout } from '../support/shop';
import { newPerson } from '../support/staff';
import { PAY_WITH, useStripeStandIn } from '../support/stripe-js';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/25-stream-alerts.md at 390 and 1440 px: Studio ›
 * Live next to the prototype's tab with a test alert in both previews; the
 * cards the prototype does not have («Browser-Quelle», «Design und Ton»)
 * and the browser source with a tip that was paid, Aera alone. The source
 * is see-through; for its photo a dark stand-in for the stream lies behind
 * it. Run with `pnpm --filter @aera/web report:photos stream-alerts`.
 */

const out = photoFolder('25-stream-alerts');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';
/** Only for the photo: what OBS would show behind the see-through source. */
const STREAM_BEHIND = 'linear-gradient(135deg, #3a3656, #14131d)';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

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

/** The see-through source as OBS lays it over the stream: a dark stand-in behind it. */
async function overStream(page: Page, name: string, width: number) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const source = await page.screenshot({ type: 'png', omitBackground: true, caret: 'initial' });
  const sheet = await page.context().newPage();
  const size = page.viewportSize();
  if (size !== null) await sheet.setViewportSize(size);
  await sheet.setContent(
    `<body style="margin:0;background:${STREAM_BEHIND}"><img src="data:image/png;base64,${source.toString('base64')}" style="display:block;width:100%" alt=""></body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((image) => image.complete));
  await sheet.screenshot({ path: `${out}${name}-${width}-aera.jpg`, type: 'jpeg', quality: 82 });
  await sheet.close();
}

/** The prototype's Live tab: «Stream» switched on, one test alert in the preview. */
async function prototypeLive(page: Page): Promise<Page> {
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
  await template.locator('[data-feature="stream"]').check({ force: true });
  await tab('live');
  await template.locator('[data-alert-test]').click();
  await template.waitForTimeout(300);
  return template;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('studio › live next to the prototype, the link, the look and a paid tip in the source', async ({
  page,
  browser,
}, info) => {
  test.slow();
  const width = widthOf(info);
  const creator = await openPage(page, 'bericht-stream', { types: ['streamer'] });
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);
  // Publishing needs a published post.
  await sellPost(page, creator);
  const published = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(published.status(), 'publish').toBe(200);

  // Studio › Live with a test alert, next to the prototype's.
  await page.goto('/studio/live');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  const preview = page.getByRole('region', { name: 'Vorschau' });
  const test_ = preview.getByRole('button', { name: 'Alert testen' });
  await hydrated(test_);
  await test_.click();
  await expect(preview.getByText('Neues Mitglied', { exact: true })).toBeVisible();
  // Aera first: the test alert stays six seconds.
  const aera = await shot(page);
  const template = await prototypeLive(page);
  await pair(page, 'live', width, await shot(template), aera);
  await template.close();

  // The link, made and hidden until asked; the look of the alerts.
  const sourceCard = page.getByRole('region', { name: 'Browser-Quelle' });
  await sourceCard.getByRole('button', { name: 'Link erstellen' }).click();
  const field = sourceCard.getByRole('textbox', { name: 'Link für die Browser-Quelle' });
  await expect(field).toHaveValue(/^•+$/);
  await alone(page, 'link', width, sourceCard);
  await sourceCard.getByRole('button', { name: 'Link zeigen' }).click();
  const link = await field.inputValue();
  const design = page.getByRole('region', { name: 'Design und Ton' });
  await alone(page, 'design', width, design);
  await expectNoBlockingFindings(page);

  // The browser source with a tip a fan paid, over a stand-in for the stream.
  const obs = await page.context().newPage();
  const opened = obs.waitForEvent('websocket', (ws) => ws.url().endsWith('/v1/stream-alerts/live'));
  await obs.goto(link);
  const socket = await opened;
  await socket.waitForEvent('framereceived', (frame) => String(frame.payload).includes('"ready"'));

  const fan = await newPerson(browser, 'bericht-stream-fan', page.viewportSize());
  await useStripeStandIn(fan.page.context());
  await fan.page.goto(`${pageOrigin(creator.address)}/`);
  const own = fan.page.locator('#sec-tips').getByRole('button', { name: 'Eigener Betrag' });
  await hydrated(own);
  await own.click();
  const dialog = fan.page.getByRole('dialog', { name: 'Trinkgeld geben' });
  await dialog.getByLabel('Betrag', { exact: true }).fill('10');
  await dialog.getByLabel('Nachricht (freiwillig)').fill('Grüsse aus Bern!');
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await dialog.getByRole('button', { name: PAY_WITH.card }).click();
  await expect(obs.getByText('CHF 10 Trinkgeld')).toBeVisible();
  await expectNoBlockingFindings(obs);
  await overStream(obs, 'quelle', width);
  await fan.page.context().close();
  await obs.close();
});
