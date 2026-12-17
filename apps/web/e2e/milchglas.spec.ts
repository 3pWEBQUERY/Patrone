import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, openPage, pageOrigin, type Creator } from './support/creator';
import { openTab } from './support/hydration';
import { pngPicture } from './support/image';

// The frosted glass (BAUPLAN section 9): what fans without access see of a
// locked post, set per page and per post, and «Ansehen als» a follower.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const editorPosts = (page: Page) => page.locator('[data-section=posts]');
const fanPosts = (page: Page) => page.locator('#sec-posts');

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

interface ApiPost {
  readonly title: string;
  readonly free?: string;
  readonly locked?: string;
  readonly audience: 'public' | 'members' | 'followers';
  readonly visibility?: 'glass' | 'title' | 'hidden';
}

/** Writes a text post through the API, as the dialog does. */
async function writePost(page: Page, creator: Creator, post: ApiPost): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free ?? '', locked: post.locked ?? '' },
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

/** A free tier, so that followers exist. */
async function addFollowerTier(page: Page, creator: Creator): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: { kind: 'free', name: 'Follower', benefits: [], seatLimit: null, prices: [] },
  });
  expect(response.status(), 'POST free tier').toBe(201);
}

/** Every picture in the scope has arrived and has a size. */
async function expectLoaded(images: Locator) {
  for (const image of await images.all()) {
    await expect(image).toHaveJSProperty('complete', true);
    expect(await image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  }
}

test.describe('Milchglas', () => {
  test('shows locked pictures only blurred and follows the page’s glass', async ({ page }) => {
    await openMyArea(page, 'glass-page');
    const section = editorPosts(page);

    // Four locked pictures: three tiles, the last with «+1».
    await section.getByRole('button', { name: 'Beitrag schreiben' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await dialog.getByLabel('Titel', { exact: true }).fill('Vier Bilder');
    await dialog
      .getByLabel('Text', { exact: true })
      .fill('Vom Abend im Studio.\n\n[Ab hier gesperrt]\n\nDie Geschichte dazu.');
    await dialog.getByRole('radio', { name: /^Mitglieder/ }).check();
    await dialog.getByText('Weitere Einstellungen').click();
    await dialog.getByLabel('Art des Beitrags').selectOption('image');
    await dialog.getByLabel('Dateien wählen').setInputFiles(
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
        buffer: pngPicture(480, 360, [...rgb]),
      })),
    );
    await expect(dialog.getByText(/bild-4\.png, /)).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
    // The page's glass holds until the post gets its own.
    await expect(
      dialog.getByRole('radio', { name: /^Den Beitrag hinter Milchglas/ }),
    ).toBeChecked();
    await expect(
      dialog.getByRole('checkbox', { name: 'Eigenes Milchglas für diesen Beitrag' }),
    ).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fan = card(fanPosts(page), 'Vier Bilder');
    const blurred = fan.locator('img[src*="/files/blur-"]');
    await expect(blurred).toHaveCount(3);
    await expect(fan.locator('img')).toHaveCount(3);
    for (const image of await blurred.all()) {
      await expect(image).toHaveAttribute('src', /\/files\/blur-2$/);
    }
    await expectLoaded(blurred);
    await expect(fan.getByText('+1', { exact: true })).toBeVisible();
    await expect(fan.getByText('Dazu 4 gesperrte Dateien.')).toBeVisible();
    await expect(fan.getByText('Die Geschichte dazu.')).toHaveCount(0);
    await expect(fan.locator('.paywall')).toHaveAttribute('data-strength', '2');
    await expect(fan.locator('time')).toHaveCount(1);
    await expectNoBlockingFindings(page);
    await page.getByRole('radio', { name: 'Seite' }).check();

    // The page's glass: stronger, with words, without date and count.
    const open = section.getByRole('button', { name: 'Milchglas einstellen' });
    await open.click();
    const glass = page.getByRole('dialog', { name: 'Milchglas' });
    await expect(glass.getByRole('radio', { name: /^Mittel/ })).toBeChecked();
    await glass.getByRole('radio', { name: /^Stark/ }).check();
    const words = glass.getByLabel('Text über dem Milchglas');
    await words.fill('x'.repeat(121));
    await glass.getByRole('button', { name: 'Milchglas speichern' }).click();
    await expect(glass.getByText('Der Text ist zu lang. Höchstens 120 Zeichen.')).toBeVisible();
    await expect(words).toBeFocused();
    await words.fill('Mit dem Studio-Pass siehst du alles.');
    await glass.getByRole('checkbox', { name: 'Datum', exact: true }).uncheck();
    await expectNoBlockingFindings(page);
    await glass.getByRole('button', { name: 'Milchglas speichern' }).click();
    await expect(glass).toBeHidden();
    await expect(page.getByText('Milchglas gespeichert.')).toBeVisible();
    await expect(open).toBeFocused();

    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    await expect(fan.locator('.paywall')).toHaveAttribute('data-strength', '3');
    await expect(fan.getByText('Mit dem Studio-Pass siehst du alles.')).toBeVisible();
    for (const image of await blurred.all()) {
      await expect(image).toHaveAttribute('src', /\/files\/blur-3$/);
    }
    await expectLoaded(blurred);
    await expect(fan.locator('time')).toHaveCount(0);
    await page.getByRole('radio', { name: 'Seite' }).check();

    // Without the count there are no previews either.
    await open.click();
    await glass.getByRole('checkbox', { name: /^Anzahl gesperrter Dateien/ }).uncheck();
    await expect(glass.getByRole('checkbox', { name: 'Dauer von Video und Audio' })).toBeDisabled();
    await expect(
      glass.getByText('Dauer und Dateiangaben zeigen sich nur mit der Anzahl gesperrter Dateien.'),
    ).toBeVisible();
    await glass.getByRole('button', { name: 'Milchglas speichern' }).click();
    await expect(glass).toBeHidden();
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    await expect(fan.locator('img')).toHaveCount(0);
    await expect(fan.getByText(/gesperrte Datei/)).toHaveCount(0);
    await expect(fan.getByText('Vom Abend im Studio.')).toBeVisible();

    // Members see every picture as it is.
    await page.getByLabel('Ansehen als').selectOption({ label: 'Mitglied, Mitglied' });
    await expect(fan.locator('img')).toHaveCount(4);
    await expect(blurred).toHaveCount(0);
    await expect(fan.getByText('Die Geschichte dazu.')).toBeVisible();
  });

  test('lets the start of a post without the mark through, as long as set (F-44)', async ({
    page,
  }) => {
    const creator = await openMyArea(page, 'glass-teaser');
    const sentence = (n: number) => `Satz ${n} erzählt vom Abend im Studio.`;
    await writePost(page, creator, {
      title: 'Ohne Marke',
      locked: Array.from({ length: 40 }, (_, i) => sentence(i + 1)).join(' '),
      audience: 'members',
    });
    await page.reload();
    const section = editorPosts(page);
    const fan = card(fanPosts(page), 'Ohne Marke');

    // As in the template: without the mark, all of it is locked.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    await expect(fan.locator('.paywall')).toBeVisible();
    await expect(fan.getByText(sentence(1), { exact: false })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Seite' }).check();

    const open = section.getByRole('button', { name: 'Milchglas einstellen' });
    await open.click();
    const glass = page.getByRole('dialog', { name: 'Milchglas' });
    await expect(glass.getByRole('radio', { name: /^Kein Anriss/ })).toBeChecked();
    await expect(
      glass.getByText(
        'Gilt für Beiträge ohne Marke [Ab hier gesperrt]. Mit Marke ist der Anriss der Text über der Marke.',
      ),
    ).toBeVisible();
    await glass.getByRole('radio', { name: /^Kurz/ }).check();
    await expectNoBlockingFindings(page);
    await glass.getByRole('button', { name: 'Milchglas speichern' }).click();
    await expect(glass).toBeHidden();

    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    await expect(fan.getByText(sentence(1), { exact: false })).toBeVisible();
    await expect(fan.locator('.paywall')).toBeVisible();
    // The view as a fan comes from the server as a guest gets it; the API
    // test shows that what lies beyond the teaser never leaves the server.
    await expect(fan).not.toContainText(sentence(20));

    // Members read all of it.
    await page.getByLabel('Ansehen als').selectOption({ label: 'Mitglied, Mitglied' });
    await expect(fan.getByText(sentence(40), { exact: false })).toBeVisible();
  });

  test('keeps posts to the title or hidden, and views the page as a follower', async ({ page }) => {
    const creator = await openMyArea(page, 'glass-post');
    await addFollowerTier(page, creator);
    await writePost(page, creator, {
      title: 'Nur für Follower',
      free: 'Ein Gruss vorab.',
      locked: 'Danke fürs Folgen.',
      audience: 'followers',
    });
    await writePost(page, creator, {
      title: 'Geheime Session',
      locked: 'Die ganze Session.',
      audience: 'members',
      visibility: 'hidden',
    });
    await page.reload();
    const section = editorPosts(page);

    // A post shows only its title, with its own glass.
    await page.getByRole('button', { name: 'Erstellen' }).click();
    await page
      .getByRole('menu')
      .getByRole('menuitem', { name: /^Beitrag/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await dialog.getByLabel('Titel', { exact: true }).fill('Neue Single');
    await dialog.getByLabel('Text', { exact: true }).fill('Die Single in voller Länge.');
    await dialog.getByRole('radio', { name: /^Mitglieder/ }).check();
    await dialog.getByText('Weitere Einstellungen').click();
    await dialog.getByRole('radio', { name: /^Nur den Titel/ }).check();
    await dialog.getByRole('checkbox', { name: 'Eigenes Milchglas für diesen Beitrag' }).check();
    await dialog.getByRole('radio', { name: /^Leicht/ }).check();
    await dialog.getByLabel('Text über dem Milchglas').fill('Bald auch im Radio.');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(dialog).toBeHidden();
    const single = card(section, 'Neue Single');
    await expect(single.getByText('Nur Titel sichtbar', { exact: true })).toBeVisible();
    await expect(single.getByText('Eigenes Milchglas', { exact: true })).toBeVisible();
    await expect(
      card(section, 'Geheime Session').getByText('Verborgen für Fans ohne Zugang', {
        exact: true,
      }),
    ).toBeVisible();

    // Fans without a tier: the title and the way in, the hidden post not at all.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fan = fanPosts(page);
    const titleOnly = card(fan, 'Neue Single');
    await expect(titleOnly.getByText('Die Single in voller Länge.')).toHaveCount(0);
    await expect(titleOnly.getByText('Bald auch im Radio.')).toBeVisible();
    await expect(titleOnly.locator('.paywall')).toHaveAttribute('data-strength', '1');
    await expect(titleOnly.getByText('Für Mitglieder ab CHF 5 im Monat')).toBeVisible();
    await expect(card(fan, 'Geheime Session')).toHaveCount(0);
    const followers = card(fan, 'Nur für Follower');
    await expect(followers.getByText('Ein Gruss vorab.')).toBeVisible();
    await expect(followers.getByText('Danke fürs Folgen.')).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // «Ansehen als» a follower: the follower post opens, the others stay closed.
    const viewAs = page.getByLabel('Ansehen als');
    // The free tier comes first, as on the page.
    await expect(viewAs.getByRole('option')).toHaveText([
      'Nicht-Mitglied',
      'Follower',
      'Mitglied, Mitglied',
    ]);
    await viewAs.selectOption({ label: 'Follower' });
    await expect(followers.getByText('Danke fürs Folgen.')).toBeVisible();
    await expect(
      page.getByText('Ansicht als Follower. Beiträge für Follower sind geöffnet.'),
    ).toBeAttached();
    await expect(titleOnly.getByText('Die Single in voller Länge.')).toHaveCount(0);
    await expect(card(fan, 'Geheime Session')).toHaveCount(0);

    // A member reads everything, the hidden post included.
    await viewAs.selectOption({ label: 'Mitglied, Mitglied' });
    await expect(titleOnly.getByText('Die Single in voller Länge.')).toBeVisible();
    await expect(card(fan, 'Geheime Session').getByText('Die ganze Session.')).toBeVisible();
    await expect(fan.locator('.paywall')).toHaveCount(0);
  });

  test('tells search engines which posts are free, without the locked part (M-11)', async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    const creator = await openPage(page, 'glass-search');
    await writePost(page, creator, {
      title: 'Für alle',
      free: 'Ein offener Gruss.',
      audience: 'public',
    });
    await writePost(page, creator, {
      title: 'Für Mitglieder',
      free: 'Der Anfang.',
      locked: 'Der geheime Rest.',
      audience: 'members',
    });
    await page.goto(`${pageOrigin(creator.address)}/`);
    await expect(card(fanPosts(page), 'Für Mitglieder')).toBeVisible();
    const script = page.locator('script[type="application/ld+json"]');
    await expect(script).toHaveCount(1);
    const text = (await script.textContent()) ?? '';
    expect(text).not.toContain('Der geheime Rest.');
    const data = JSON.parse(text) as {
      '@type': string;
      name: string;
      url: string;
      isAccessibleForFree: boolean;
      hasPart: { headline: string; isAccessibleForFree: boolean }[];
    };
    expect(data['@type']).toBe('ProfilePage');
    expect(data.name).toBe(creator.name);
    expect(data.url).toBe(`${pageOrigin(creator.address)}/`);
    expect(data.isAccessibleForFree).toBe(false);
    expect(data.hasPart.map((part) => [part.headline, part.isAccessibleForFree]).sort()).toEqual([
      ['Für Mitglieder', false],
      ['Für alle', true],
    ]);
  });
});
