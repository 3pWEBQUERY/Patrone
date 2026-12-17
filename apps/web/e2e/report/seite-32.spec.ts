import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from '../support/creator';
import { addMembers } from '../support/fans';
import { pdfDocument } from '../support/image';
import { setUpPayout, uploadMedia } from '../support/shop';
import { openTab } from '../support/hydration';
import { photoFolder, repo } from './prototypes';

/**
 * Photos for docs/berichte/32-seite.md (F-91): «Seite» in edit mode, «Als
 * Fan ansehen» and the public page at 390 and 1440 px, and at 1440 px next
 * to Alexander's images 1 to 3 of 17.12.2026 (left). The page is made with
 * the product, so its figures are real and small, not the image's examples.
 * The members are granted by hand, as the API's tests do. Run with
 * `pnpm --filter @aera/web report:photos seite-32`.
 */

const out = photoFolder('32-seite');
const images = `${repo}vorlagen/seite-2026-12-17/`;
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const HIDE_TOASTS = '[class*="Toast-module__"]{visibility:hidden !important}';

const headersOf = (creator: Creator) => ({
  'x-csrf-token': creator.csrfToken,
  origin: WEB_ORIGIN,
});

async function addTier(
  page: Page,
  creator: Creator,
  name: string,
  amount: number,
  benefits: readonly string[],
): Promise<string> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: {
      kind: 'paid',
      name,
      benefits,
      seatLimit: null,
      prices: [
        { currency: 'CHF', interval: 'month', amount, converted: false },
        { currency: 'CHF', interval: 'year', amount: amount * 10, converted: false },
      ],
    },
  });
  expect(response.status(), `POST tier ${name}`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function writePost(
  page: Page,
  creator: Creator,
  title: string,
  publishAt?: Date,
  options: {
    kind?: 'text' | 'image';
    audience?: 'public' | 'members' | 'purchase';
    price?: number;
    pictures?: readonly { id: string; locked: boolean }[];
  } = {},
) {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: options.kind ?? 'text',
      title,
      body: {
        free: 'Diese Woche habe ich das Set komplett umgebaut.',
        locked: options.audience === undefined ? '' : 'Wo jede Lampe stand und warum.',
      },
      media: (options.pictures ?? []).map((picture) => ({ ...picture, description: null })),
      pollOptions: [],
      linkUrl: null,
      access: {
        audience: options.audience ?? 'public',
        tierIds: [],
        single: false,
        later: null,
      },
      priceKind: 'fixed',
      prices:
        options.price === undefined
          ? []
          : [{ currency: 'CHF', amount: options.price, suggestedAmount: null, converted: false }],
      status: publishAt === undefined ? 'published' : 'scheduled',
      publishAt: publishAt?.toISOString() ?? null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status(), `POST ${title}`).toBe(201);
}

/** A picture from the examples on the start page, checked by the worker. */
function picture(
  page: Page,
  creator: Creator,
  name: string,
  purpose: 'image' | 'product_image' = 'image',
): Promise<string> {
  return uploadMedia(page, creator, {
    purpose,
    fileName: `${name}.jpg`,
    contentType: 'image/jpeg',
    file: readFileSync(`${repo}apps/web/public/beispiele/${name}.jpg`),
  });
}

async function addProduct(
  page: Page,
  creator: Creator,
  name: string,
  amount: number,
  image: string,
) {
  // The picture of its card, as on image 3 (part 2c).
  const imageId = await picture(page, creator, image, 'product_image');
  const file = await uploadMedia(page, creator, {
    purpose: 'file',
    fileName: `${name}.pdf`,
    contentType: 'application/pdf',
    file: pdfDocument(),
  });
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/products`, {
    headers: headersOf(creator),
    data: {
      name,
      description: 'Als PDF zum Herunterladen.',
      priceKind: 'fixed',
      prices: [{ currency: 'CHF', amount, suggestedAmount: null, converted: false }],
      fileIds: [file],
      licenseKeys: [],
      imageId,
    },
  });
  expect(response.status(), `POST product ${name}`).toBe(201);
}

/** One picture: image 1 of 17.12.2026 on the left, Aera on the right. */
async function pair(page: Page, name: string, image: string, aera: Buffer, width = 1440) {
  const sheet = await page.context().newPage();
  // Image 3 shows the whole page; Aera's photo is then of the whole page too.
  await sheet.setViewportSize({ width: width * 2 + 24, height: 400 });
  const template = readFileSync(`${images}${image}.webp`).toString('base64');
  await sheet.setContent(
    `<body style="margin:0;display:flex;gap:24px;align-items:flex-start;background:#fff">` +
      `<img src="data:image/webp;base64,${template}" style="width:${width}px" alt="">` +
      `<img src="data:image/png;base64,${aera.toString('base64')}" style="width:${width}px" alt=""></body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((entry) => entry.complete));
  await sheet.screenshot({
    path: `${out}${name}-${width}-bild-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
  });
  await sheet.close();
}

async function photo(
  page: Page,
  name: string,
  width: number,
  image?: string,
  whole = width !== 1440,
) {
  const focused = page.locator(':focus');
  if ((await focused.count()) > 0) {
    await focused.evaluate((element) => (element as HTMLElement).blur());
  }
  await page.waitForTimeout(500);
  await page.evaluate(() => document.fonts.ready);
  const shot = await page.screenshot({ type: 'png', fullPage: whole, caret: 'initial' });
  await page.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  if ((width === 1440 || width === 2000) && image !== undefined) {
    await pair(page, name, image, shot, width);
  }
}

test('«Seite» after image 1 of 17.12.2026', async ({ page }, info) => {
  test.setTimeout(240_000);
  const width = info.project.use.viewport?.width ?? 1440;
  const creator = await openPage(page, 'bericht-seite-32', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    types: ['art', 'video', 'community'],
    areas: { on: ['inbox', 'tips'] },
    tier: { name: 'Zuschauer', amount: 500 },
  });
  const atelier = await addTier(page, creator, 'Atelier', 1200, [
    'Alles aus Zuschauer',
    'Farbwerte und Aufbaupläne',
    'Monatliche Fragerunde',
  ]);
  const pass = await addTier(page, creator, 'Studio-Pass', 2900, [
    'Alles aus Atelier',
    '48 Stunden früher Zugang',
    'Eine bezahlte Nachricht pro Monat',
  ]);
  // «Atelier» gets the most new members: «Beliebt» (F-91 point 2).
  await addMembers(creator.creatorId, atelier, [
    { label: 'atelier-a' },
    { label: 'atelier-b' },
    { label: 'atelier-c' },
  ]);
  await addMembers(creator.creatorId, pass, [{ label: 'pass-a' }]);
  await writePost(page, creator, 'Studio-Tagebuch 11: Licht');
  await writePost(
    page,
    creator,
    'Studio-Tagebuch 12: Neues Set',
    new Date(Date.now() + 2 * 86_400_000),
  );
  // «Start» as on image 3: an open post with its picture, one sold on its own
  // and one for members behind the glass, and three products.
  const studio = await picture(page, creator, 'kontaktbogen');
  const light = await picture(page, creator, 'atelier-kobalt');
  await writePost(page, creator, 'Fragerunde Dezember', undefined, { audience: 'members' });
  await writePost(page, creator, 'Hinter den Kulissen: Lichtaufbau', undefined, {
    kind: 'image',
    audience: 'purchase',
    price: 900,
    pictures: [{ id: light, locked: true }],
  });
  await writePost(page, creator, 'Meine Ausrüstung 2026', undefined, {
    kind: 'image',
    pictures: [{ id: studio, locked: false }],
  });
  await addProduct(page, creator, 'Preset-Paket Winter', 2900, 'weg-produkt');
  await addProduct(page, creator, 'Aufbauplan Heimstudio (PDF)', 1900, 'kontaktbogen');
  await addProduct(page, creator, 'Licht-Spickzettel', 900, 'atelier-kobalt');
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);
  const published = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(published.status(), 'publish').toBe(200);

  // «Über mich» as on image 2, in the column on the right of «Start».
  const about = await page.request.patch(`/v1/creators/${creator.creatorId}/page`, {
    headers: headersOf(creator),
    data: {
      about:
        'Ich bin Mira und zeige dir, wie gutes Licht entsteht. Jede Woche ein neuer Blick ins Studio.',
    },
  });
  expect(about.status(), 'about').toBe(200);

  // The order of the image: «Mitgliedschaft» before «Über mich».
  const ordered = await page.request.put(`/v1/creators/${creator.creatorId}/page/sections`, {
    headers: headersOf(creator),
    data: { sections: ['membership', 'about', 'posts', 'shop', 'tips'] },
  });
  expect(ordered.status(), 'sections').toBe(200);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/mein-bereich');
  await page.addStyleTag({ content: HIDE_TOASTS });
  const side = page.getByRole('navigation', { name: 'Seite gestalten' });
  // The cover and the tagline, as on the image.
  await side
    .getByLabel('Titelbild: Hochladen')
    .setInputFiles(`${repo}apps/web/public/beispiele/atelier-kobalt.jpg`);
  await expect(page.getByText('Titelbild gespeichert.')).toBeAttached({ timeout: 60_000 });
  const tagline = page.getByRole('textbox', { name: 'Kurzbeschreibung' });
  await tagline.click();
  await tagline.fill('Licht, Farbe und der Weg zum eigenen Heimstudio.');
  await tagline.press('Enter');
  // «Trinkgeld» hidden from fans, as «Forum» on the image (the forum comes later).
  await side.getByRole('button', { name: 'Trinkgeld für Fans sichtbar' }).click();
  await expect(side.getByText('ausgeblendet', { exact: true })).toBeVisible();
  // «Mitgliedschaft» chosen, with its dashed frame and tools.
  await side.getByRole('button', { name: 'Mitgliedschaft', exact: true }).click();
  await expect(page.locator('[data-section=membership]')).toHaveAttribute('data-selected', 'true');
  // At 390 px the overview is folded above the page.
  await expect(page.getByText(/^Zuletzt gespeichert: heute, /)).toBeAttached();
  await page.evaluate(() => window.scrollTo(0, 0));
  await photo(page, 'seite', width, '1-seite-bearbeiten');

  // «Handy»: the sheet at a phone's width (only wide windows have the switch).
  if (width === 1440) {
    await side.getByRole('radio', { name: 'Handy' }).check();
    await page.evaluate(() => window.scrollTo(0, 0));
    await photo(page, 'seite-handy', width);
    await side.getByRole('radio', { name: 'Desktop' }).check();
  }

  // «Trinkgeld» back for fans: «Trinkgeld geben» beside «Mitglied werden», as on images 2 and 3.
  await side.getByRole('button', { name: 'Trinkgeld für Fans sichtbar' }).click();
  await expect(side.getByText('ausgeblendet', { exact: true })).toHaveCount(0);

  // «Als Fan ansehen» (image 2): the bar with «Ansehen als» and the page without its sheet.
  await page.getByRole('radio', { name: /Als Fan/ }).check();
  const fan = page.getByRole('article', { name: 'Mira Vale' });
  await expect(fan.getByRole('list', { name: 'Auf einen Blick' })).toContainText('4 Mitglieder');
  await expect(fan.getByText('Beliebt', { exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await photo(page, 'fan', width, '2-als-fan-ansehen');
  // At the width of image 2, «Über mich» and tips stand on the right of «Start».
  if (width === 1440) {
    await page.setViewportSize({ width: 2000, height: 1125 });
    await expect(fan.locator('[class*="startAside"]')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await photo(page, 'fan', 2000, '2-als-fan-ansehen', false);
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // The public page (image 3): the bar for visitors, titles with a second line.
  await page.context().clearCookies();
  await page.goto(`${pageOrigin(creator.address)}/`);
  await expect(page.getByRole('searchbox', { name: 'Creator suchen' })).toBeVisible();
  await expect(page.getByText('Wähle, wie nah du dabei bist.')).toBeVisible();
  await picturesLoaded(page, '[data-product] img', 3);
  await photo(page, 'oeffentlich', width, '3-oeffentliche-seite', true);

  // The shop with the pictures on its cards (part 2c).
  await openTab(page, 'Shop');
  await picturesLoaded(page, '#sec-shop img', 3);
  await photo(page, 'shop', width, undefined, true);
});

/** Waits until these pictures came through the access check and were decoded. */
async function picturesLoaded(page: Page, selector: string, count: number) {
  const pictures = page.locator(selector);
  await expect(pictures).toHaveCount(count);
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}
