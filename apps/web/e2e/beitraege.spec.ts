import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, pageOrigin, type Creator } from './support/creator';
import { openTab } from './support/hydration';
import { pngPicture } from './support/image';

// Posts (BAUPLAN section 8): written in «Mein Bereich», split at the paywall
// mark, shown to fans as the server hands them out, changed several at once.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const editorPosts = (page: Page) => page.locator('[data-section=posts]');
const fanPosts = (page: Page) => page.locator('#sec-posts');

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

/** «Erstellen», then «Beitrag»: the way to a new post once the section has posts. */
async function createPost(page: Page) {
  await page.getByRole('button', { name: 'Erstellen' }).click();
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: /^Beitrag/ })
    .click();
}

interface ApiPost {
  readonly title: string;
  readonly free?: string;
  readonly locked?: string;
  readonly audience?: 'public' | 'members' | 'followers' | 'tiers' | 'purchase';
  readonly status?: 'draft' | 'published';
}

/** Writes a text post through the API, as the dialog does. */
async function writePost(page: Page, creator: Creator, post: ApiPost): Promise<string> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free ?? '', locked: post.locked ?? '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: post.audience ?? 'public', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: post.status ?? 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status(), `POST ${post.title}`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

test.describe('Beiträge', () => {
  test('writes a post with a paywall mark and opens it to members only', async ({ page }) => {
    await openMyArea(page, 'posts-mark');
    const section = editorPosts(page);
    await expect(section.getByText('Dein erster Beitrag')).toBeVisible();
    await section.getByRole('button', { name: 'Beitrag schreiben' }).click();

    const dialog = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    const title = dialog.getByLabel('Titel', { exact: true });
    await expect(title).toBeFocused();
    // As in the template, a new post is for everyone until told otherwise.
    await expect(dialog.getByRole('radio', { name: /^Alle/ })).toBeChecked();
    await dialog.getByRole('radio', { name: /^Mitglieder/ }).check();
    await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(dialog.getByText('Gib dem Beitrag einen Titel.')).toBeVisible();
    await expect(title).toBeFocused();

    // Enter in the title goes on to the text; it does not publish.
    await title.fill('Neuer Mix');
    await title.press('Enter');
    const text = dialog.getByLabel('Text', { exact: true });
    await expect(text).toBeFocused();
    await text.fill('Heute gibt es eine Vorschau.');
    await dialog.getByRole('button', { name: 'Paywall-Marke einfügen' }).click();
    await expect(text).toBeFocused();
    await page.keyboard.type('Der ganze Mix zum Hören.');
    await expect(text).toHaveValue(
      'Heute gibt es eine Vorschau.\n\n[Ab hier gesperrt]\n\nDer ganze Mix zum Hören.',
    );
    // One mark only (F-42).
    await dialog.getByRole('button', { name: 'Paywall-Marke einfügen' }).click();
    await expect(
      dialog.getByText(
        'Die Marke steht schon im Text. Verschiebe sie mit Ausschneiden und Einfügen.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Beitrag veröffentlicht.')).toBeVisible();
    const mix = card(section, 'Neuer Mix');
    await expect(mix.getByText('Veröffentlicht', { exact: true })).toBeVisible();
    await expect(mix.getByText('Für Mitglieder', { exact: true })).toBeVisible();
    await expect(mix.getByText('Heute gibt es eine Vorschau.')).toBeVisible();
    await expect(mix.getByText('Ab hier gesperrt', { exact: true })).toBeVisible();
    await expect(mix.getByText('24 Zeichen hinter Milchglas.', { exact: false })).toBeVisible();
    await expect(mix.getByText('Der ganze Mix zum Hören.')).toHaveCount(0);

    // Fans without a tier see the free part and the glass, not the locked part.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fan = card(fanPosts(page), 'Neuer Mix');
    await expect(fan.getByText('Heute gibt es eine Vorschau.')).toBeVisible();
    await expect(fan.getByText('Der ganze Mix zum Hören.')).toHaveCount(0);
    await expect(fan.getByText('Für Mitglieder ab CHF 5 im Monat')).toBeVisible();
    await expect(fan.getByRole('link', { name: 'Mitglied werden' })).toHaveAttribute(
      'href',
      '#sec-membership',
    );
    await expectNoBlockingFindings(page);

    // «Ansehen als» a member: the server opens the post.
    await page.getByLabel('Ansehen als').selectOption({ label: 'Mitglied, Mitglied' });
    await expect(fan.getByText('Der ganze Mix zum Hören.')).toBeVisible();
    await expect(
      page.getByText('Ansicht als Mitglied. Gesperrte Beiträge sind geöffnet.'),
    ).toBeAttached();
    await page.getByLabel('Ansehen als').selectOption({ label: 'Nicht-Mitglied' });
    await expect(fan.getByText('Der ganze Mix zum Hören.')).toHaveCount(0);

    await page.getByRole('radio', { name: 'Seite' }).check();
    await page.reload();
    await card(section, 'Neuer Mix').getByRole('button', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: 'Beitrag bearbeiten' });
    await expect(edit.getByLabel('Text', { exact: true })).toHaveValue(
      'Heute gibt es eine Vorschau.\n\n[Ab hier gesperrt]\n\nDer ganze Mix zum Hören.',
    );
    await expect(edit.getByRole('button', { name: 'Änderungen veröffentlichen' })).toBeVisible();
    await expect(edit.getByRole('button', { name: 'Zurück auf Entwurf' })).toBeVisible();
  });

  test('plans a post and keeps a draft', async ({ page }) => {
    await openMyArea(page, 'posts-plan');
    const section = editorPosts(page);
    await section.getByRole('button', { name: 'Beitrag schreiben' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await dialog.getByLabel('Titel', { exact: true }).fill('Tourdaten');
    await dialog.getByLabel('Text', { exact: true }).fill('Bald geht es los.');
    await dialog.getByRole('radio', { name: /^Alle/ }).check();
    await dialog.getByText('Weitere Einstellungen').click();
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 11);
    await dialog.getByLabel('Veröffentlichen am').fill(`${local}09:30`);
    await expect(dialog.getByRole('button', { name: 'Veröffentlichung planen' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Veröffentlichung planen' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^Beitrag geplant für /)).toBeVisible();
    const planned = card(section, 'Tourdaten');
    await expect(planned.getByText('Geplant', { exact: true })).toBeVisible();
    await expect(planned.getByText('Öffentlich', { exact: true })).toBeVisible();

    await createPost(page);
    const draft = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await draft.getByLabel('Titel', { exact: true }).fill('Notizen');
    await draft.getByLabel('Text', { exact: true }).fill('Noch nicht fertig.');
    await draft.getByRole('button', { name: 'Als Entwurf speichern' }).click();
    await expect(draft).toBeHidden();
    await expect(page.getByText('Entwurf gespeichert.')).toBeVisible();
    await expect(card(section, 'Notizen').getByText('Entwurf', { exact: true })).toBeVisible();

    // Fans see neither the planned post nor the draft.
    // With nothing published «Beiträge» has no tab of its own.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await expect(page.getByText(/^So sehen Fans deine Seite\./)).toBeVisible();
    await expect(fanPosts(page).getByText('Tourdaten')).toHaveCount(0);
    await expect(fanPosts(page).getByText('Notizen')).toHaveCount(0);
  });

  test('changes access and price of several posts at once', async ({ page }) => {
    const creator = await openMyArea(page, 'posts-bulk');
    await writePost(page, creator, {
      title: 'Probe eins',
      free: 'Erster Teil.',
      locked: 'Zweiter Teil.',
      audience: 'members',
    });
    await writePost(page, creator, { title: 'Probe zwei', free: 'Ganz offen.' });
    await page.reload();
    const section = editorPosts(page);

    await section.getByRole('button', { name: 'Mehrere ändern' }).click();
    await expect(section.getByText('Keiner ausgewählt')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Zugang und Preis ändern' })).toBeDisabled();
    await section.getByRole('checkbox', { name: 'Probe eins auswählen' }).check();
    await section.getByRole('checkbox', { name: 'Probe zwei auswählen' }).check();
    await expect(section.getByText('2 Beiträge ausgewählt')).toBeVisible();
    await section.getByRole('button', { name: 'Zugang und Preis ändern' }).click();

    // Everyone may read both: the locked part opens.
    const bulk = page.getByRole('dialog', { name: 'Zugang und Preis ändern' });
    await expect(
      bulk.getByText('Gilt für 2 Beiträge. Titel, Text und Zeitpunkt bleiben, wie sie sind.'),
    ).toBeVisible();
    await bulk.getByRole('radio', { name: /^Alle/ }).check();
    await expectNoBlockingFindings(page);
    await bulk.getByRole('button', { name: 'Änderungen übernehmen' }).click();
    await expect(bulk).toBeHidden();
    await expect(page.getByText('2 Beiträge geändert.')).toBeVisible();
    const one = card(section, 'Probe eins');
    await expect(one.getByText('Öffentlich', { exact: true })).toBeVisible();
    await expect(one.getByText('Zweiter Teil.')).toBeVisible();

    // The selection ends with the change. A public post that closes again closes as a whole.
    await expect(section.getByRole('checkbox')).toHaveCount(0);
    await section.getByRole('button', { name: 'Mehrere ändern' }).click();
    await section.getByRole('checkbox', { name: 'Probe zwei auswählen' }).check();
    await section.getByRole('button', { name: 'Zugang und Preis ändern' }).click();
    const sale = page.getByRole('dialog', { name: 'Zugang und Preis ändern' });
    await sale.getByRole('radio', { name: /^Einzelkauf/ }).check();
    await sale.getByLabel('Preis für den Einzelkauf').fill('3');
    await sale.getByRole('button', { name: 'Änderungen übernehmen' }).click();
    await expect(sale).toBeHidden();
    await expect(page.getByText('1 Beitrag geändert.')).toBeVisible();
    // «Fertig» leaves the selection without a change.
    await section.getByRole('button', { name: 'Mehrere ändern' }).click();
    await section.getByRole('button', { name: 'Fertig' }).click();
    await expect(section.getByRole('checkbox')).toHaveCount(0);
    await expect(section.getByRole('button', { name: 'Mehrere ändern' })).toBeFocused();
    const two = card(section, 'Probe zwei');
    await expect(two.getByText('Einzelkauf CHF 3', { exact: true })).toBeVisible();
    await expect(two.getByText('Ganz offen.')).toHaveCount(0);

    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fan = card(fanPosts(page), 'Probe zwei');
    await expect(fan.getByText('Einzeln für CHF 3')).toBeVisible();
    await expect(fan.getByRole('button', { name: 'Freischalten' })).toBeDisabled();
    await expect(fan.getByText('Ganz offen.')).toHaveCount(0);
    await expect(card(fanPosts(page), 'Probe eins').getByText('Zweiter Teil.')).toBeVisible();
  });

  test('loads more posts, deletes one with undo, demotes member posts', async ({ page }) => {
    const creator = await openMyArea(page, 'posts-more');
    for (let index = 1; index <= 21; index += 1) {
      await writePost(page, creator, { title: `Folge ${index}`, free: `Text ${index}.` });
    }
    await writePost(page, creator, {
      title: 'Nur Mitglieder',
      free: 'Hallo.',
      locked: 'Geheim.',
      audience: 'members',
    });
    await page.reload();
    const section = editorPosts(page);
    // Twenty at a time, newest first.
    await expect(section.locator('article')).toHaveCount(20);
    await expect(card(section, 'Folge 1')).toHaveCount(0);
    await section.getByRole('button', { name: 'Mehr laden' }).click();
    await expect(section.locator('article')).toHaveCount(22);
    await expect(
      card(section, 'Folge 2').getByRole('button', { name: 'Bearbeiten' }),
    ).toBeFocused();
    await expect(section.getByRole('button', { name: 'Mehr laden' })).toHaveCount(0);

    // Deleting asks once more and can be undone.
    await card(section, 'Folge 21').getByRole('button', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: 'Beitrag bearbeiten' });
    await edit.getByRole('button', { name: 'Löschen' }).click();
    await edit.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByText('Beitrag gelöscht.')).toBeVisible();
    await expect(card(section, 'Folge 21')).toHaveCount(0);
    await expect(section.getByRole('button', { name: 'Mehrere ändern' })).toBeFocused();
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(card(section, 'Folge 21')).toBeVisible();

    // Fans get twenty, then the rest.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fan = fanPosts(page);
    await expect(fan.locator('article')).toHaveCount(20);
    await fan.getByRole('button', { name: 'Mehr laden' }).click();
    await expect(fan.locator('article')).toHaveCount(22);
    await page.getByRole('radio', { name: 'Seite' }).check();

    // Without a paid tier, posts for members go back to draft (template rule).
    const membership = page.locator('[data-section=membership]');
    await membership.getByRole('button', { name: 'Stufe bearbeiten' }).click();
    const tier = page.getByRole('dialog', { name: 'Stufe bearbeiten' });
    await tier.getByRole('button', { name: 'Löschen' }).click();
    await tier.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(
      page.getByText('Stufe gelöscht. 1 Mitglieder-Beitrag ist wieder Entwurf.'),
    ).toBeVisible();
    await expect(
      card(section, 'Nur Mitglieder').getByText('Entwurf', { exact: true }),
    ).toBeVisible();
  });

  test('shows pictures and a poll on the page itself', async ({ page, browserName }) => {
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    const creator = await openMyArea(page, 'posts-media');
    const section = editorPosts(page);

    // Pictures: one stays open, one is locked.
    await section.getByRole('button', { name: 'Beitrag schreiben' }).click();
    const pictures = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await pictures.getByLabel('Titel', { exact: true }).fill('Aus dem Studio');
    await pictures.getByLabel('Text', { exact: true }).fill('Zwei Bilder von gestern.');
    await pictures.getByRole('radio', { name: /^Mitglieder/ }).check();
    await pictures.getByText('Weitere Einstellungen').click();
    await pictures.getByLabel('Art des Beitrags').selectOption('image');
    await pictures.getByLabel('Dateien wählen').setInputFiles([
      { name: 'pult.png', mimeType: 'image/png', buffer: pngPicture(800, 600, [44, 70, 184]) },
      { name: 'raum.png', mimeType: 'image/png', buffer: pngPicture(640, 800, [190, 96, 60]) },
    ]);
    await expect(pictures.getByText(/raum\.png, /)).toBeVisible({ timeout: 60_000 });
    await expect(pictures.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
    await pictures.getByRole('checkbox', { name: /^Gesperrt pult\.png/ }).uncheck();
    // F-43: a description for screen readers, for each picture on its own.
    await pictures
      .getByRole('textbox', { name: 'Beschreibung (für Screenreader), pult.png' })
      .fill('Mischpult mit blauen Reglern');
    await pictures
      .getByRole('textbox', { name: 'Beschreibung (für Screenreader), raum.png' })
      .fill('Aufnahmeraum mit rotem Licht');
    await expectNoBlockingFindings(page);
    await pictures.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(pictures).toBeHidden();
    await expect(
      card(section, 'Aus dem Studio').getByText('Gesperrt', { exact: true }),
    ).toHaveCount(1);

    // Fans without a tier: the open picture, the locked one only blurred
    // (section 9), and a note on it.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const guest = card(fanPosts(page), 'Aus dem Studio');
    const blurred = guest.locator('img[src*="/files/blur-"]');
    await expect(guest.locator('img')).toHaveCount(2);
    await expect(blurred).toHaveCount(1);
    await expect(guest.getByText('Dazu 1 gesperrte Datei.')).toBeVisible();
    // The open picture says what it shows; the locked one gives nothing away.
    await expect(guest.getByRole('img', { name: 'Mischpult mit blauen Reglern' })).toBeVisible();
    await expect(blurred).toHaveAttribute('alt', '');
    await expect(guest.getByText('Aufnahmeraum mit rotem Licht')).toHaveCount(0);
    await page.getByLabel('Ansehen als').selectOption({ label: 'Mitglied, Mitglied' });
    await expect(blurred).toHaveCount(0);
    await expect(guest.locator('img')).toHaveCount(2);
    await expect(guest.getByRole('img', { name: 'Aufnahmeraum mit rotem Licht' })).toBeVisible();
    await page.getByRole('radio', { name: 'Seite' }).check();

    // A poll for everyone.
    await createPost(page);
    const poll = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await poll.getByLabel('Titel', { exact: true }).fill('Nächste Single?');
    await poll.getByLabel('Text', { exact: true }).fill('Ihr entscheidet.');
    await poll.getByRole('radio', { name: /^Alle/ }).check();
    await poll.getByText('Weitere Einstellungen').click();
    await poll.getByLabel('Art des Beitrags').selectOption('poll');
    await poll.getByLabel('Antwort 1', { exact: true }).fill('Nachtbus');
    await poll.getByLabel('Antwort 2', { exact: true }).fill('Tonstudio');
    await poll.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(poll).toBeHidden();

    // On the page's own host the team reads everything and may answer.
    await page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const fan = fanPosts(page);
    await expect(card(fan, 'Aus dem Studio').locator('img')).toHaveCount(2);
    for (const image of await card(fan, 'Aus dem Studio').locator('img').all()) {
      await expect(image).toHaveJSProperty('complete', true);
      expect(await image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(
        0,
      );
    }
    const single = card(fan, 'Nächste Single?');
    await single.getByRole('button', { name: /Nachtbus/ }).click();
    await expect(single.getByRole('button', { name: /Nachtbus/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(single.getByText('Stimme gezählt.')).toBeAttached();
    await expect(single.getByText('1 Stimme', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);
    await page.reload();
    await expect(
      card(fanPosts(page), 'Nächste Single?').getByRole('button', { name: /Nachtbus/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('keeps every picture of many uploads that end at once', async ({ page, browserName }) => {
    await openMyArea(page, 'posts-batch');
    // A slow device widens the gap between a render and its effects, where
    // an upload that ended in between used to be lost.
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    }
    const section = editorPosts(page);
    await section.getByRole('button', { name: 'Beitrag schreiben' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await dialog.getByLabel('Titel', { exact: true }).fill('Zwölf Bilder');
    await dialog.getByText('Weitere Einstellungen').click();
    await dialog.getByLabel('Art des Beitrags').selectOption('image');
    // Small pictures finish almost together: none may push another out.
    const names = Array.from({ length: 12 }, (_, index) => `klein-${index + 1}.png`);
    await dialog.getByLabel('Dateien wählen').setInputFiles(
      names.map((name, index) => ({
        name,
        mimeType: 'image/png',
        buffer: pngPicture(40, 30, [index * 20, 90, 200 - index * 10]),
      })),
    );
    for (const name of names) {
      await expect(dialog.getByText(new RegExp(`^${name.replace('.', '\\.')}, `))).toBeVisible({
        timeout: 60_000,
      });
    }
    await expect(dialog.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
    await dialog.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(dialog).toBeHidden();
    const pictures = card(section, 'Zwölf Bilder');
    for (const name of names) {
      await expect(pictures.getByText(new RegExp(`^${name.replace('.', '\\.')}, `))).toBeVisible();
    }
  });
});
