import { expect, test, type Locator, type Page } from '@playwright/test';
import { openPage } from '../support/creator';
import { openTab } from '../support/hydration';
import { pngPicture } from '../support/image';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/08-beitraege.md at 390 and 1440 px: the prototype
 * «Mein Bereich» on the left, Aera on the right, for the post dialog, the
 * section «Beiträge», the fan view and «Ansehen als»; the further settings,
 * the bulk change and pictures and polls (no template: F-06) on their own.
 * Run with `pnpm --filter @aera/web report:photos beitraege`.
 */

const out = photoFolder('08-beitraege');

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

const TITLE = 'Neuer Mix';
const TEXT =
  'Heute gibt es eine Vorschau: die ersten zwei Minuten, noch ohne Gesang.\n\n[Ab hier gesperrt]\n\nDer ganze Mix zum Hören, mit allen Spuren, den Notizen aus dem Studio und der Frage, welche Version auf die Platte kommt.';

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

/** A whole dialog: the window grows for the photo, so nothing is cut off by its scrolling. */
async function wholeDialog(page: Page, name: string, width: number, dialog: Locator) {
  const size = page.viewportSize();
  await page.setViewportSize({ width, height: 3000 });
  await alone(page, name, width, dialog);
  if (size !== null) await page.setViewportSize(size);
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

test('posts', async ({ page }, info) => {
  const width = widthOf(info);
  const { product, template } = await bothSides(page, 'bericht-beitraege');
  const posts = product.locator('[data-section=posts]');
  const templatePosts = template.locator('#sec-posts');

  await pair(
    page,
    'beitraege-leer',
    width,
    await shot(template, templatePosts),
    await shot(product, posts),
  );

  // The dialog, and the check of an empty title.
  await templatePosts.getByRole('button', { name: 'Beitrag schreiben' }).click();
  await posts.getByRole('button', { name: 'Beitrag schreiben' }).click();
  const dialog = product.getByRole('dialog', { name: 'Neuer Beitrag' });
  await expect(dialog.getByLabel('Titel', { exact: true })).toBeFocused();
  await template.waitForTimeout(300);
  await pair(page, 'beitrag-neu', width, await shot(template), await shot(product));

  await template.locator('#post-form button[data-status=published]').click();
  await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
  await expect(dialog.getByText('Gib dem Beitrag einen Titel.')).toBeVisible();
  await pair(page, 'beitrag-fehler', width, await shot(template), await shot(product));

  // For members, with the paywall mark.
  await template.locator('#post-title').fill(TITLE);
  await template.locator('#post-body').fill(TEXT);
  await template.locator('input[name=access][value=members]').check({ force: true });
  await dialog.getByLabel('Titel', { exact: true }).fill(TITLE);
  await dialog.getByLabel('Text', { exact: true }).fill(TEXT);
  await dialog.getByRole('radio', { name: /^Mitglieder/ }).check();
  await template.waitForTimeout(300);
  await pair(page, 'beitrag-mitglieder', width, await shot(template), await shot(product));

  // Behind «Weitere Einstellungen» (F-06): kind, which members, later, templates, schedule.
  await dialog.getByText('Weitere Einstellungen').click();
  await wholeDialog(product, 'beitrag-weitere', width, dialog);
  await dialog.getByText('Weitere Einstellungen').click();

  await template.locator('#post-form button[data-status=published]').click();
  await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
  await expect(dialog).toBeHidden();
  await expect(product.getByText('Beitrag veröffentlicht.')).toBeVisible();
  await template.waitForTimeout(400);
  await pair(
    page,
    'beitraege',
    width,
    await shot(template, templatePosts),
    await shot(product, posts),
  );

  // Fans without a tier, then «Ansehen als» a member.
  await template.locator('input[name=mode][value=fan]').check({ force: true });
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(product, 'Beiträge');
  const fanPosts = product.locator('#sec-posts');
  await expect(fanPosts.getByText('Für Mitglieder ab CHF 6 im Monat')).toBeVisible();
  await template.waitForTimeout(400);
  await pair(
    page,
    'fan-gesperrt',
    width,
    await shot(template, template.locator('#sec-posts')),
    await shot(product, fanPosts),
  );
  await template.locator('#viewer').selectOption({ label: 'Mitglied, Studio-Pass' });
  await product.getByLabel('Ansehen als').selectOption({ label: 'Mitglied, Studio-Pass' });
  await expect(fanPosts.getByText(/Der ganze Mix zum Hören/)).toBeVisible();
  await template.waitForTimeout(400);
  await template.locator('#sec-posts').scrollIntoViewIfNeeded();
  await fanPosts.scrollIntoViewIfNeeded();
  await pair(page, 'fan-mitglied', width, await shot(template), await shot(product));
});

test('several posts, pictures and a poll', async ({ page }, info) => {
  const width = widthOf(info);
  await openPage(page, 'bericht-mehrere', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  const product = await page.context().newPage();
  await product.emulateMedia({ reducedMotion: 'reduce' });
  await product.goto('/mein-bereich');
  const posts = product.locator('[data-section=posts]');

  // Pictures for members, one of them open.
  await posts.getByRole('button', { name: 'Beitrag schreiben' }).click();
  const pictures = product.getByRole('dialog', { name: 'Neuer Beitrag' });
  await pictures.getByLabel('Titel', { exact: true }).fill('Aus dem Studio');
  await pictures.getByLabel('Text', { exact: true }).fill('Zwei Bilder von gestern Abend.');
  await pictures.getByRole('radio', { name: /^Mitglieder/ }).check();
  await pictures.getByText('Weitere Einstellungen').click();
  await pictures.getByLabel('Art des Beitrags').selectOption('image');
  await pictures.getByLabel('Dateien wählen').setInputFiles([
    { name: 'pult.png', mimeType: 'image/png', buffer: pngPicture(1200, 900, [44, 70, 184]) },
    { name: 'raum.png', mimeType: 'image/png', buffer: pngPicture(900, 1200, [190, 96, 60]) },
  ]);
  await expect(pictures.getByText(/raum\.png, /)).toBeVisible({ timeout: 60_000 });
  await expect(pictures.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
  await pictures.getByRole('checkbox', { name: /^Gesperrt pult\.png/ }).uncheck();
  await wholeDialog(product, 'beitrag-bilder', width, pictures);
  await pictures.getByRole('button', { name: 'Veröffentlichen' }).click();
  await expect(pictures).toBeHidden();

  // A poll for everyone.
  await product.getByRole('button', { name: 'Erstellen' }).click();
  await product
    .getByRole('menu')
    .getByRole('menuitem', { name: /^Beitrag/ })
    .click();
  const poll = product.getByRole('dialog', { name: 'Neuer Beitrag' });
  await poll.getByLabel('Titel', { exact: true }).fill('Nächste Single?');
  await poll.getByLabel('Text', { exact: true }).fill('Ihr entscheidet, was als Nächstes kommt.');
  await poll.getByText('Weitere Einstellungen').click();
  await poll.getByLabel('Art des Beitrags').selectOption('poll');
  await poll.getByLabel('Antwort 1', { exact: true }).fill('Nachtbus');
  await poll.getByLabel('Antwort 2', { exact: true }).fill('Tonstudio');
  await poll.getByRole('button', { name: 'Veröffentlichen' }).click();
  await expect(poll).toBeHidden();

  // Several at once (V-6, F-06).
  await posts.getByRole('button', { name: 'Mehrere ändern' }).click();
  await posts.getByRole('checkbox', { name: 'Aus dem Studio auswählen' }).check();
  const size = product.viewportSize();
  await product.setViewportSize({ width, height: 3000 });
  await expect(product.getByText('Beitrag veröffentlicht.')).toBeHidden({ timeout: 15_000 });
  await alone(product, 'mehrere-auswahl', width, posts);
  if (size !== null) await product.setViewportSize(size);
  await posts.getByRole('button', { name: 'Zugang und Preis ändern' }).click();
  const bulk = product.getByRole('dialog', { name: 'Zugang und Preis ändern' });
  await bulk.getByRole('radio', { name: /^Einzelkauf/ }).check();
  await wholeDialog(product, 'mehrere-dialog', width, bulk);
  await product.keyboard.press('Escape');
  await expect(bulk).toBeHidden();

  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(product, 'Beiträge');
  const fanPosts = product.locator('#sec-posts');
  await expect(fanPosts.getByText('Dazu 1 gesperrte Datei.')).toBeVisible();
  // The whole section in one window: no sticky bar over it, every picture loaded.
  await product.setViewportSize({ width, height: 3000 });
  await expect(product.getByText('Beitrag veröffentlicht.')).toBeHidden({ timeout: 15_000 });
  await fanPosts.scrollIntoViewIfNeeded();
  for (const image of await fanPosts.locator('img').all()) {
    await expect
      .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  }
  await alone(product, 'fan-bilder-umfrage', width, fanPosts);
});
