import { expect, test, type Locator, type Page } from '@playwright/test';
import { openPage } from '../support/creator';
import { openTab } from '../support/hydration';
import { pdfDocument } from '../support/image';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/07-angebote.md at 390 and 1440 px: the prototype
 * «Mein Bereich» on the left, Aera on the right, for the tier and product
 * dialogs and the sections «Mitgliedschaft» and «Shop»; the further settings
 * and the currency choice for fans (no template: F-06, F-10) on their own.
 * Run with `pnpm --filter @aera/web report:photos angebote`.
 */

const out = photoFolder('07-angebote');

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

/** The visible window, or one element of the page. */
async function shot(page: Page, element?: Locator): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  if (element) return element.screenshot({ type: 'png', caret: 'initial' });
  return page.screenshot({ type: 'png', caret: 'initial' });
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

async function alone(page: Page, name: string, width: number, element?: Locator) {
  await page.evaluate(() => document.fonts.ready);
  const options = { path: `${out}${name}-${width}-aera.jpg`, type: 'jpeg', quality: 82 } as const;
  if (element) await element.screenshot({ ...options, caret: 'initial' });
  else await page.screenshot({ ...options, caret: 'initial' });
}

/** The prototype's sample page next to the same page made with the product. */
async function bothSides(page: Page, label: string) {
  const creator = await openPage(page, label, {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  const product = await page.context().newPage();
  await product.emulateMedia({ reducedMotion: 'reduce' });
  await product.goto('/mein-bereich');
  await expect(product.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText('Mira Vale');
  const template = await page.context().newPage();
  await template.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(template);
  await template.goto(prototype('Aera Mein Bereich'));
  await template.waitForTimeout(400);
  return { creator, product, template };
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('tiers', async ({ page }, info) => {
  const width = widthOf(info);
  const { product, template } = await bothSides(page, 'bericht-stufen');
  const membership = product.locator('[data-section=membership]');
  const templateMembership = template.locator('#sec-membership');

  await pair(
    page,
    'mitgliedschaft',
    width,
    await shot(template, templateMembership),
    await shot(product, membership),
  );

  await templateMembership.getByRole('button', { name: 'Stufe hinzufügen' }).click();
  await membership.getByRole('button', { name: 'Stufe hinzufügen' }).click();
  const dialog = product.getByRole('dialog', { name: 'Neue Stufe' });
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await template.waitForTimeout(300);
  await pair(page, 'stufe-neu', width, await shot(template), await shot(product));

  // The checks of the template: a name and a valid price.
  await template.locator('#tier-price').fill('fünf');
  await template.getByRole('button', { name: 'Stufe speichern' }).click();
  await dialog.getByLabel('Preis', { exact: true }).fill('fünf');
  await dialog.getByRole('button', { name: 'Stufe speichern' }).click();
  await expect(dialog.getByText('Gib der Stufe einen Namen.')).toBeVisible();
  await pair(page, 'stufe-fehler', width, await shot(template), await shot(product));

  for (const side of [template, product]) {
    const scope = side === product ? dialog : side.locator('#tier-form');
    await scope.getByLabel('Name').fill('Backstage');
    await scope.getByLabel('Preis', { exact: true }).fill('12');
    await scope.getByLabel('Vorteile').fill('Frühe Demos\nAbstimmungen zum nächsten Mix');
    await scope.getByRole('button', { name: 'Stufe speichern' }).click();
  }
  await expect(dialog).toBeHidden();
  await expect(product.getByText('Stufe gespeichert.')).toBeVisible();
  await template.waitForTimeout(300);
  await pair(
    page,
    'stufe-gespeichert',
    width,
    await shot(template, templateMembership),
    await shot(product, membership),
  );

  // The further settings (F-06, F-10): a price per year, a limit, currencies.
  await membership.getByRole('button', { name: 'Stufe bearbeiten' }).last().click();
  const edit = product.getByRole('dialog', { name: 'Stufe bearbeiten' });
  await edit.getByText('Weitere Einstellungen').click();
  await edit.getByLabel('Preis im Jahr').fill('120');
  await edit.getByLabel('Höchstzahl Mitglieder').fill('50');
  await edit.getByLabel('Monatspreis in EUR').fill('13');
  await edit.getByLabel('Jahrespreis in EUR').fill('130');
  await alone(product, 'stufe-weitere', width, edit);
  await edit.getByRole('button', { name: 'Stufe speichern' }).click();
  await expect(edit).toBeHidden();

  // Fans see the main currency and can switch (F-10, F-39).
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  const fanMembership = product.locator('#sec-membership');
  await fanMembership.getByLabel('Preise in').selectOption('EUR');
  await expect(fanMembership.getByText('EUR 13 pro Monat')).toBeVisible();
  await alone(product, 'fan-waehrung', width, fanMembership);
});

test('products', async ({ page }, info) => {
  const width = widthOf(info);
  const { product, template } = await bothSides(page, 'bericht-produkte');
  const shop = product.locator('[data-section=shop]');
  const templateShop = template.locator('#sec-shop');
  await expect(templateShop).toBeVisible();

  await pair(
    page,
    'shop-leer',
    width,
    await shot(template, templateShop),
    await shot(product, shop),
  );

  await templateShop.getByRole('button', { name: 'Produkt anlegen' }).click();
  await shop.getByRole('button', { name: 'Produkt anlegen' }).click();
  const dialog = product.getByRole('dialog', { name: 'Neues Produkt' });
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await template.waitForTimeout(300);
  await pair(page, 'produkt-neu', width, await shot(template), await shot(product));

  const file = { name: 'loops.pdf', mimeType: 'application/pdf', buffer: pdfDocument() };
  await template.locator('#product-name').fill('Sample-Paket');
  await template.locator('#product-desc').fill('Zwölf Loops mit Stems.');
  await template.locator('#product-file').setInputFiles(file);
  await dialog.getByLabel('Name').fill('Sample-Paket');
  await dialog.getByLabel('Beschreibung').fill('Zwölf Loops mit Stems.');
  await dialog.getByLabel('Datei wählen').setInputFiles(file);
  await expect(dialog.getByText(/loops\.pdf, 1 KB/)).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
  await pair(page, 'produkt-datei', width, await shot(template), await shot(product));

  await template.getByRole('button', { name: 'Produkt speichern' }).click();
  await dialog.getByRole('button', { name: 'Produkt speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(product.getByText('Produkt gespeichert.')).toBeVisible();
  await template.waitForTimeout(300);
  await pair(page, 'shop', width, await shot(template, templateShop), await shot(product, shop));

  // Fans pay what they like, from a minimum (F-06, PRD SH-1).
  await shop.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  const edit = product.getByRole('dialog', { name: 'Produkt bearbeiten' });
  await edit.getByText('Weitere Einstellungen').click();
  await edit.getByRole('switch', { name: 'Fans wählen den Preis' }).check();
  await edit.getByLabel('Mindestpreis', { exact: true }).fill('8');
  await edit.getByLabel('Vorschlag', { exact: true }).fill('15');
  await alone(product, 'produkt-weitere', width, edit);
  await edit.getByRole('button', { name: 'Produkt speichern' }).click();
  await expect(edit).toBeHidden();

  await template.locator('input[name=mode][value=fan]').check({ force: true });
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(product, 'Shop');
  await expect(product.locator('#sec-shop').getByText('ab CHF 8')).toBeVisible();
  await template.waitForTimeout(400);
  await pair(
    page,
    'fan-shop',
    width,
    await shot(template, template.locator('#sec-shop')),
    await shot(product, product.locator('#sec-shop')),
  );
});
