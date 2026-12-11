import { expect, test, type Page } from '@playwright/test';
import { openPage, pageOrigin, signUp } from '../support/creator';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/06-mein-bereich.md at 390 and 1440 px: the
 * prototype «Mein Bereich» on the left, Aera on the right, with the values of
 * the prototype's sample page; the views without a template (F-06) on their
 * own. Run with `pnpm --filter @aera/web report:photos mein-bereich`.
 */

const out = photoFolder('06-mein-bereich');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

async function shot(page: Page, fullPage = true): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  // Hiding the caret would change the inputs before React has taken over the page.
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

async function openPrototype(page: Page) {
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.waitForTimeout(400);
}

/** The prototype's sample page, made with the product. */
async function samplePage(page: Page) {
  const creator = await openPage(page, 'bericht-seite', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  const response = await page.request.patch(`/v1/creators/${creator.creatorId}/page`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: { tagline: 'Elektronische Musik zwischen Nachtbus und Tonstudio.' },
  });
  expect(response.status()).toBe(200);
  return creator;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('page, fan view and create menu', async ({ page }, info) => {
  const width = widthOf(info);
  const creator = await samplePage(page);
  const product = await page.context().newPage();
  await product.emulateMedia({ reducedMotion: 'reduce' });
  await product.goto('/mein-bereich');
  await expect(product.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText('Mira Vale');
  const template = await page.context().newPage();
  await template.emulateMedia({ reducedMotion: 'reduce' });
  await openPrototype(template);

  await pair(page, 'seite', width, await shot(template), await shot(product));

  await template.getByRole('button', { name: 'Erstellen' }).click();
  await product.getByRole('button', { name: 'Erstellen' }).click();
  await expect(product.getByRole('menu')).toBeVisible();
  await pair(page, 'erstellen', width, await shot(template, false), await shot(product, false));
  await template.keyboard.press('Escape');
  await product.keyboard.press('Escape');

  await template.locator('input[name=mode][value=fan]').check({ force: true });
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await expect(product.getByText(/So sehen Fans deine Seite/)).toBeVisible();
  await template.waitForTimeout(400);
  await pair(page, 'fan', width, await shot(template), await shot(product));

  // The page on its own host, as its team sees the draft (no template: F-06).
  await product.goto(`${pageOrigin(creator.address)}/`);
  await expect(product.getByText(/Diese Seite ist ein Entwurf/)).toBeVisible();
  await alone(product, 'oeffentlich', width);

  // «Fertig» now leads to the page.
  await product.goto('/start/fertig');
  await expect(product.getByRole('link', { name: 'Zu meiner Seite' })).toBeVisible();
  await product.waitForTimeout(600);
  await alone(product, 'fertig', width);
});

test('onboarding still open', async ({ page }, info) => {
  const width = widthOf(info);
  await signUp(page, 'bericht-sperre');
  const session = (await (await page.request.get('/v1/auth/session')).json()) as {
    csrfToken: string;
  };
  const response = await page.request.put('/v1/onboarding/name', {
    headers: { 'x-csrf-token': session.csrfToken, origin: WEB_ORIGIN },
    data: {
      name: 'Mira Vale',
      address: `mira-vale-${Math.random().toString(36).slice(2, 8)}`,
      birthDate: { day: '07', month: '03', year: '1990' },
      measurementConsent: false,
      patreonMovePlanned: false,
    },
  });
  expect(response.status()).toBe(200);
  await page.goto('/mein-bereich');
  await expect(page.getByRole('heading', { name: /Dein Onboarding/ })).toBeVisible();
  await page.waitForTimeout(600);
  await alone(page, 'onboarding-offen', width);
});
