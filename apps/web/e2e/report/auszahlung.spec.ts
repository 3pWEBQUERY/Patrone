import { expect, test, type Page } from '@playwright/test';
import { openPage, setUpSecondFactor } from '../support/creator';
import { makeStaff, newPerson, openAdminArea } from '../support/staff';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/18-auszahlung.md at 390 and 1440 px: the
 * prototype on the left, Aera on the right. The payout step's dialog, and the
 * Studio's income area before and after the payout is set up, and the
 * support view with the identity check (A-1, no template). Stripe is the
 * local stand-in of the browser tests. Run with
 * `pnpm --filter @aera/web report:photos auszahlung`.
 */

const out = photoFolder('18-auszahlung');

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

const HIDE_TOASTS_AERA = '[class*="Toast-module__toast"]{visibility:hidden !important}';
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

async function openPrototype(page: Page, mode: 'page' | 'studio') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  if (mode === 'studio') {
    await page.locator('input[name=mode][value=studio]').check({ force: true });
  }
  await page.waitForTimeout(300);
}

test('payout next to the prototype', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const creator = await openPage(page, 'bericht-auszahlung', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  await setUpSecondFactor(page, creator);
  const template = await page.context().newPage();

  // The step's dialog, opened from the checklist.
  await openPrototype(template, 'page');
  await template.evaluate('stepDialog("payout")');
  await template.waitForTimeout(300);
  await page.goto('/mein-bereich');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  const rail = page.getByRole('complementary', { name: 'Checkliste' });
  if (width <= 1020) {
    await rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' }).click();
  }
  await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
  await expect(dialog.getByLabel('Land des Bankkontos')).toBeVisible();
  await page.waitForTimeout(300);
  await pair(page, 'dialog', width, await shot(template, false), await shot(page, false));

  // The income area before the payout is set up.
  // Without the prototype's sample data: a new page has no payments yet.
  await openPrototype(template, 'studio');
  await template.evaluate(
    'page.demo = false; save(); $("#demo-band").hidden = true; renderStudio(); openTab("income")',
  );
  await template.waitForTimeout(200);
  const studio = await page.context().newPage();
  await studio.emulateMedia({ reducedMotion: 'reduce' });
  await studio.goto('/studio/einnahmen');
  await studio.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(studio.getByText('Noch nicht eingerichtet.', { exact: true })).toBeVisible();
  await studio.waitForTimeout(300);
  await pair(page, 'einnahmen-vorher', width, await shot(template), await shot(studio));

  // Set up at Stripe (the stand-in), then the income area again.
  await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Schweiz' });
  await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
  await page.getByRole('button', { name: 'Angaben bestätigen' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Auszahlung eingerichtet.' }),
  ).toBeVisible();
  await template.evaluate('page.payout = true; save(); renderStudio()');
  await template.waitForTimeout(200);
  await studio.reload();
  await studio.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(
    studio.getByText('Eingerichtet. Bankkonto in der Schweiz.', { exact: true }),
  ).toBeVisible();
  await studio.waitForTimeout(300);
  await pair(page, 'einnahmen-nachher', width, await shot(template), await shot(studio));

  // The support view with the identity check at Stripe (A-1). It has no
  // template: Aera alone.
  const person = await newPerson(browser, 'bericht-support', page.viewportSize());
  const admin = await makeStaff(person.page, person.email, 'admin');
  await admin.page.emulateMedia({ reducedMotion: 'reduce' });
  await admin.page.goto('/admin');
  await openAdminArea(admin.page, 'Support');
  await admin.page.addStyleTag({ content: HIDE_TOASTS_AERA });
  await admin.page.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
  await admin.page.getByLabel('Grund der Einsicht').fill('Frage zur Auszahlung');
  await admin.page.getByRole('button', { name: 'Konto ansehen' }).click();
  await expect(admin.page.getByText(/^Auszahlung: Identität geprüft/)).toBeVisible();
  await admin.page.waitForTimeout(300);
  await admin.page.evaluate(() => document.fonts.ready);
  await admin.page.screenshot({
    path: `${out}support-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage: true,
  });
  await admin.page.context().close();
});
