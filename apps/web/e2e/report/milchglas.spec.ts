import { expect, test, type Locator, type Page } from '@playwright/test';
import { openPage, type Creator } from '../support/creator';
import { openTab } from '../support/hydration';
import { pngPicture } from '../support/image';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/09-milchglas.md at 390 and 1440 px: the glass of
 * the start page («Mitgliedschafts-Pass») and the locked post of «Mein
 * Bereich» on the left, Aera on the right; the dialog «Milchglas», the
 * settings of a post, the blurred pictures and the follower view (no
 * template: F-06) on their own.
 * Run with `pnpm --filter @aera/web report:photos milchglas`.
 */

const out = photoFolder('09-milchglas');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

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

/** A whole element: the window grows for the photo, so nothing is cut off. */
async function tall(page: Page, name: string, width: number, element: Locator) {
  const size = page.viewportSize();
  await page.setViewportSize({ width, height: 3000 });
  await alone(page, name, width, element);
  if (size !== null) await page.setViewportSize(size);
}

/** Every picture in the scope has arrived. */
async function loaded(scope: Locator) {
  for (const image of await scope.locator('img').all()) {
    await expect
      .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  }
}

async function writePost(
  page: Page,
  creator: Creator,
  post: {
    title: string;
    free: string;
    locked: string;
    audience: 'members' | 'followers';
    visibility?: 'glass' | 'title';
  },
) {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: post.audience, tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: post.visibility ?? 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status(), `POST ${post.title}`).toBe(201);
}

const NOTE_LOCKED =
  'Beim ersten Durchgang liegt der Synthesizer eine Oktave darüber, beim zweiten tauschen beide die Rollen.';

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('frosted glass', async ({ page }, info) => {
  // Four pictures go through the worker's check first.
  test.setTimeout(180_000);
  const width = widthOf(info);
  const creator = await openPage(page, 'bericht-milchglas', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    tier: { name: 'Studio-Pass', amount: 600 },
  });
  const followerTier = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: { kind: 'free', name: 'Follower', benefits: [], seatLimit: null, prices: [] },
  });
  expect(followerTier.status()).toBe(201);
  await writePost(page, creator, {
    title: 'Studio-Notiz',
    free: 'Der Bass spielt dieselbe Figur zweimal.',
    locked: NOTE_LOCKED,
    audience: 'members',
  });
  const product = await page.context().newPage();
  await product.emulateMedia({ reducedMotion: 'reduce' });
  await product.goto('/mein-bereich');
  await expect(product.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText('Mira Vale');
  const posts = product.locator('[data-section=posts]');

  // Pictures for members: three tiles, «+1», and the text behind the glass.
  await product.getByRole('button', { name: 'Erstellen' }).click();
  await product
    .getByRole('menu')
    .getByRole('menuitem', { name: /^Beitrag/ })
    .click();
  const pictures = product.getByRole('dialog', { name: 'Neuer Beitrag' });
  await pictures.getByLabel('Titel', { exact: true }).fill('Aus dem Studio');
  await pictures
    .getByLabel('Text', { exact: true })
    .fill('Vier Bilder von gestern Abend.\n\n[Ab hier gesperrt]\n\nWer wo stand und warum.');
  await pictures.getByRole('radio', { name: /^Mitglieder/ }).check();
  await pictures.getByText('Weitere Einstellungen').click();
  await pictures.getByLabel('Art des Beitrags').selectOption('image');
  await pictures.getByLabel('Dateien wählen').setInputFiles(
    (
      [
        [44, 70, 184],
        [190, 96, 60],
        [40, 140, 90],
        [210, 180, 60],
      ] as const
    ).map((rgb, index) => ({
      name: `bild-${index + 1}.png`,
      mimeType: 'image/png',
      buffer: pngPicture(900, 700, [...rgb]),
    })),
  );
  for (const number of [1, 2, 3, 4]) {
    await expect(pictures.getByText(new RegExp(`^bild-${number}\\.png, `))).toBeVisible({
      timeout: 60_000,
    });
  }
  await expect(pictures.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
  await pictures.getByRole('button', { name: 'Veröffentlichen' }).click();
  await expect(pictures).toBeHidden();

  // A post that shows only its title, with its own light glass.
  await product.getByRole('button', { name: 'Erstellen' }).click();
  await product
    .getByRole('menu')
    .getByRole('menuitem', { name: /^Beitrag/ })
    .click();
  const single = product.getByRole('dialog', { name: 'Neuer Beitrag' });
  await single.getByLabel('Titel', { exact: true }).fill('Neue Single');
  await single.getByLabel('Text', { exact: true }).fill('Die Single in voller Länge.');
  await single.getByRole('radio', { name: /^Mitglieder/ }).check();
  await single.getByText('Weitere Einstellungen').click();
  await single.getByRole('radio', { name: /^Nur den Titel/ }).check();
  await single.getByRole('checkbox', { name: 'Eigenes Milchglas für diesen Beitrag' }).check();
  await single.getByRole('radio', { name: /^Leicht/ }).check();
  await single.getByLabel('Text über dem Milchglas').fill('Bald auch im Radio.');
  const size = product.viewportSize();
  await product.setViewportSize({ width, height: 3000 });
  await single.getByRole('radio', { name: /^Nur den Titel/ }).scrollIntoViewIfNeeded();
  await alone(product, 'beitrag-milchglas', width, single);
  if (size !== null) await product.setViewportSize(size);
  await single.getByRole('button', { name: 'Veröffentlichen' }).click();
  await expect(single).toBeHidden();
  await expect(product.getByText('Beitrag veröffentlicht.')).toBeHidden({ timeout: 15_000 });
  await tall(product, 'editor-beitraege', width, posts);

  // The dialog of the page's glass.
  await posts.getByRole('button', { name: 'Milchglas einstellen' }).click();
  const glass = product.getByRole('dialog', { name: 'Milchglas' });
  await expect(glass.getByRole('radio', { name: /^Mittel/ })).toBeChecked();
  await tall(product, 'milchglas-dialog', width, glass);
  await product.keyboard.press('Escape');
  await expect(glass).toBeHidden();

  // Fans without a tier, next to the template's locked post and the start page's glass.
  const template = await page.context().newPage();
  await template.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(template);
  await template.goto(prototype('Aera Mein Bereich'));
  await template.waitForTimeout(400);
  // The same post in the template, written in its own dialog.
  const templatePosts = template.locator('#sec-posts');
  await templatePosts.getByRole('button', { name: 'Beitrag schreiben' }).click();
  await template.locator('#post-title').fill('Studio-Notiz');
  await template
    .locator('#post-body')
    .fill(`Der Bass spielt dieselbe Figur zweimal.\n\n[Ab hier gesperrt]\n\n${NOTE_LOCKED}`);
  await template.locator('input[name=access][value=members]').check({ force: true });
  await template.locator('#post-form button[data-status=published]').click();
  await template.waitForTimeout(400);
  await template.locator('input[name=mode][value=fan]').check({ force: true });
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(product, 'Beiträge');
  const fanPosts = product.locator('#sec-posts');
  await expect(fanPosts.getByText('Für Mitglieder ab CHF 6 im Monat').first()).toBeVisible();
  await template.waitForTimeout(400);
  await pair(
    page,
    'fan-gesperrt',
    width,
    await shot(template, templatePosts.locator('article').first()),
    await shot(product, card(fanPosts, 'Studio-Notiz')),
  );

  const start = await page.context().newPage();
  await start.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await start.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(start);
  await start.goto(prototype('Aera Startseite'));
  const peek = start.locator('#peek');
  await peek.scrollIntoViewIfNeeded();
  await start.waitForTimeout(600);
  await pair(
    page,
    'milchglas-anriss',
    width,
    await shot(start, peek),
    await shot(product, card(fanPosts, 'Studio-Notiz').locator('.paywall')),
  );
  await start.close();

  // The blurred pictures and the title-only post (no template).
  await product.setViewportSize({ width, height: 3000 });
  await loaded(card(fanPosts, 'Aus dem Studio'));
  await alone(product, 'fan-bilder', width, card(fanPosts, 'Aus dem Studio'));
  await alone(product, 'fan-nur-titel', width, card(fanPosts, 'Neue Single'));

  // A stronger glass with words, without date.
  await product.getByRole('radio', { name: 'Seite' }).check();
  await posts.getByRole('button', { name: 'Milchglas einstellen' }).click();
  await glass.getByRole('radio', { name: /^Stark/ }).check();
  await glass.getByLabel('Text über dem Milchglas').fill('Mit dem Studio-Pass siehst du alles.');
  await glass.getByRole('checkbox', { name: 'Datum', exact: true }).uncheck();
  await glass.getByRole('button', { name: 'Milchglas speichern' }).click();
  await expect(glass).toBeHidden();
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(product, 'Beiträge');
  await expect(card(fanPosts, 'Aus dem Studio').locator('.paywall')).toHaveAttribute(
    'data-strength',
    '3',
  );
  await loaded(card(fanPosts, 'Aus dem Studio'));
  await alone(product, 'fan-bilder-stark', width, card(fanPosts, 'Aus dem Studio'));

  // «Ansehen als» a follower.
  await writePost(page, creator, {
    title: 'Für Follower',
    free: 'Ein Gruss vorab.',
    locked: 'Danke fürs Folgen, hier ist die Demo.',
    audience: 'followers',
  });
  await product.getByRole('radio', { name: 'Seite' }).check();
  await product.reload();
  await product.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(product, 'Beiträge');
  await product.getByLabel('Ansehen als').selectOption({ label: 'Follower' });
  await expect(card(fanPosts, 'Für Follower').getByText(/Danke fürs Folgen/)).toBeVisible();
  if (size !== null) await product.setViewportSize(size);
  await alone(product, 'ansehen-als-follower', width);
  await template.close();
});
