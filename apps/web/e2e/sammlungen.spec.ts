import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { hydrated, openTab } from './support/hydration';
import { openMyArea, openPage, signUp, type Creator } from './support/creator';
import { makeFan, unsubscribePath } from './support/fans';

// Collections, keywords, search, post e-mails and notifications (BAUPLAN
// section 10). No template shows them (F-06); the views are built from the
// parts of the templates.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const editorPosts = (page: Page) => page.locator('[data-section=posts]');
const fanPosts = (page: Page) => page.locator('#sec-posts');

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

const titles = (scope: Locator) => scope.locator('article h3');

interface ApiPost {
  readonly title: string;
  readonly free: string;
  readonly locked?: string;
  readonly audience: 'public' | 'members';
  readonly tags?: readonly string[];
}

/** Writes a text post through the API, as the dialog does. */
async function writePost(page: Page, creator: Creator, post: ApiPost): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked ?? '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: post.audience, tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: post.tags ?? [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status(), `POST ${post.title}`).toBe(201);
}

/** Where the post's e-mail stands, as the editor's view of the page says. */
async function emailOf(page: Page, creator: Creator, title: string): Promise<string | null> {
  const response = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  const view = (await response.json()) as {
    posts: { posts: { title: string; email: { state: string } | null }[] };
  };
  return view.posts.posts.find((post) => post.title === title)?.email?.state ?? null;
}

async function editPost(page: Page, title: string): Promise<Locator> {
  await card(editorPosts(page), title).getByRole('button', { name: 'Bearbeiten' }).click();
  const dialog = page.getByRole('dialog', { name: 'Beitrag bearbeiten' });
  await dialog.getByText('Weitere Einstellungen').click();
  return dialog;
}

test.describe('Sammlungen und Suche', () => {
  test('puts posts in collections and under keywords, and fans find them', async ({ page }) => {
    // Three posts, two dialogs, e-mail and the fan search in one go: WebKit in
    // CI needs longer than the default 30 seconds for all of it.
    test.slow();
    const creator = await openMyArea(page, 'collections');
    await writePost(page, creator, {
      title: 'Reisenotizen',
      free: 'Mit dem Zug nach Genua.',
      audience: 'public',
    });
    await writePost(page, creator, {
      title: 'Studio-Tagebuch',
      free: 'Ein Blick hinein.',
      locked: 'Das Mischpult flüstert.',
      audience: 'members',
      tags: ['Studio'],
    });
    await writePost(page, creator, {
      title: 'Analoge Nacht',
      free: 'Mit Film durch die Nacht.',
      audience: 'public',
      tags: ['Analog', 'Nacht'],
    });
    await page.reload();
    const section = editorPosts(page);
    await expect(card(section, 'Analoge Nacht').getByText('#Analog #Nacht')).toBeVisible();

    // The dialog «Sammlungen»: make, refuse a title twice, delete and undo, change.
    const open = section.getByRole('button', { name: 'Sammlungen' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Sammlungen' });
    await expect(dialog.getByText('Noch keine Sammlung.')).toBeVisible();
    const title = dialog.getByLabel('Titel', { exact: true });
    await expect(title).toBeFocused();
    const add = dialog.getByRole('button', { name: 'Sammlung anlegen' });
    await add.click();
    await expect(dialog.getByText('Gib der Sammlung einen Titel.')).toBeVisible();
    await expect(title).toBeFocused();
    await title.fill('Unterwegs');
    await dialog.getByLabel('Beschreibung').fill('Notizen von unterwegs.');
    await add.click();
    await expect(dialog.getByRole('status')).toHaveText('Sammlung angelegt.');
    await expect(title).toHaveValue('');
    await expect(title).toBeFocused();
    await title.fill('Analog');
    await add.click();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog.getByRole('status')).toHaveText('Sammlung angelegt.');
    await title.fill('analog');
    await add.click();
    await expect(dialog.getByText('Eine Sammlung mit diesem Titel gibt es schon.')).toBeVisible();
    await title.fill('Archiv');
    await add.click();
    await expect(dialog.getByRole('listitem')).toHaveCount(3);
    await expect(dialog.getByRole('listitem').first()).toContainText('Archiv');
    await expect(dialog.getByRole('listitem').last()).toContainText(
      'Unterwegs' + 'Noch kein Beitrag · Notizen von unterwegs.',
    );
    await dialog.getByRole('button', { name: 'Archiv löschen' }).click();
    await expect(dialog.getByRole('status')).toContainText(
      'Sammlung gelöscht. Ihre Beiträge bleiben.',
    );
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Rückgängig gemacht.');
    await expect(dialog.getByRole('listitem')).toHaveCount(3);
    await dialog.getByRole('button', { name: 'Archiv löschen' }).click();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Unterwegs bearbeiten' }).click();
    await expect(dialog.getByRole('heading', { name: 'Sammlung bearbeiten' })).toBeVisible();
    await expect(title).toHaveValue('Unterwegs');
    await expect(title).toBeFocused();
    await title.fill('Unterwegs 2026');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Sammlung speichern' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Sammlung gespeichert.');
    await expect(dialog.getByRole('listitem').last()).toContainText('Unterwegs 2026');
    await dialog.getByRole('button', { name: 'Schliessen' }).click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();

    // Keywords and a collection from the post's own dialog.
    let post = await editPost(page, 'Reisenotizen');
    const tags = post.getByLabel('Schlagworte');
    await tags.fill('Reise, reise');
    await post.getByRole('button', { name: 'Änderungen veröffentlichen' }).click();
    await expect(post.getByText('Jedes Schlagwort nur einmal.')).toBeVisible();
    await expect(tags).toBeFocused();
    await tags.fill('#Reise, Zug');
    await post.getByRole('checkbox', { name: 'Unterwegs 2026', exact: true }).check();
    await expect(post.getByRole('checkbox', { name: 'Analog', exact: true })).not.toBeChecked();
    await expect(
      post.getByRole('switch', { name: 'Rundnachricht an Mitglieder' }),
    ).not.toBeChecked();
    await expectNoBlockingFindings(page);
    await post.getByRole('button', { name: 'Änderungen veröffentlichen' }).click();
    await expect(post).toBeHidden();
    await expect(card(section, 'Reisenotizen').getByText('#Reise #Zug')).toBeVisible();

    // Sent as an e-mail: the worker sends it to the fans who may read it.
    // The page is still a draft (section 11), so it goes to nobody.
    post = await editPost(page, 'Analoge Nacht');
    await post.getByRole('checkbox', { name: 'Analog', exact: true }).check();
    await post.getByRole('switch', { name: 'Rundnachricht an Mitglieder' }).check();
    await post.getByRole('button', { name: 'Änderungen veröffentlichen' }).click();
    await expect(post).toBeHidden();
    await expect
      .poll(() => emailOf(page, creator, 'Analoge Nacht'), { timeout: 30_000 })
      .toBe('sent');
    await page.reload();
    post = await editPost(page, 'Analoge Nacht');
    await expect(
      post.getByText(/^Als Rundnachricht verschickt am .+ an niemanden\.$/),
    ).toBeVisible();
    await expect(post.getByRole('switch', { name: 'Rundnachricht an Mitglieder' })).toHaveCount(0);
    await post.getByRole('button', { name: 'Schliessen' }).click();
    await expect(post).toBeHidden();

    // As a fan without access: collections, keywords and the search.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fan = fanPosts(page);
    await expect(titles(fan)).toHaveText(['Analoge Nacht', 'Studio-Tagebuch', 'Reisenotizen']);
    await expect(fan.getByRole('group', { name: 'Sammlungen' }).locator('label')).toHaveText([
      'Alle Beiträge',
      'Analog',
      'Unterwegs 2026',
    ]);
    await fan.getByRole('radio', { name: 'Unterwegs 2026' }).check();
    await expect(titles(fan)).toHaveText(['Reisenotizen']);
    await expect(fan.getByText('Notizen von unterwegs.')).toBeVisible();
    await expect(fan.getByRole('status')).toHaveText('1 Beitrag gefunden.');
    await fan.getByRole('radio', { name: 'Alle Beiträge' }).check();
    await expect(titles(fan)).toHaveCount(3);

    await card(fan, 'Analoge Nacht')
      .getByRole('button', { name: 'Beiträge mit #Nacht zeigen' })
      .click();
    await expect(titles(fan)).toHaveText(['Analoge Nacht']);
    const tagChip = fan.getByRole('button', { name: 'Filter #Nacht entfernen' });
    await expect(tagChip).toBeFocused();
    await expectNoBlockingFindings(page);
    await tagChip.click();
    await expect(titles(fan)).toHaveCount(3);

    // What is locked is not searched for those who may not read it.
    const search = fan.getByRole('searchbox', { name: 'Beiträge durchsuchen' });
    await search.fill('Mischpult');
    await search.press('Enter');
    await expect(fan.getByText('Keine Beiträge gefunden.')).toBeVisible();
    await expect(titles(fan)).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await fan.getByRole('button', { name: 'Filter zurücksetzen' }).click();
    await expect(titles(fan)).toHaveCount(3);
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await search.fill('genua');
    await fan.getByRole('button', { name: 'Suchen' }).click();
    await expect(titles(fan)).toHaveText(['Reisenotizen']);
    await fan.getByRole('button', { name: 'Suche löschen' }).click();
    await expect(titles(fan)).toHaveCount(3);

    // A member finds it.
    await page.getByLabel('Ansehen als').selectOption({ label: 'Mitglied, Mitglied' });
    await expect(
      page.getByText('Ansicht als Mitglied. Gesperrte Beiträge sind geöffnet.'),
    ).toBeAttached();
    await expect(titles(fan)).toHaveCount(3);
    await search.fill('Mischpult');
    await search.press('Enter');
    await expect(titles(fan)).toHaveText(['Studio-Tagebuch']);
    await expect(fan.getByText('Das Mischpult flüstert.')).toBeVisible();
  });

  test('makes a series, puts its parts in order, and fans read on part by part (F-47)', async ({
    page,
  }) => {
    const creator = await openMyArea(page, 'series');
    const headers = { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
    const made = await page.request.post(`/v1/creators/${creator.creatorId}/collections`, {
      headers,
      data: { title: 'Die Reise', description: '', kind: 'series' },
    });
    expect(made.status()).toBe(201);
    const seriesId = ((await made.json()) as { id: string }).id;

    // Three parts, written in this order.
    for (const title of ['Teil eins', 'Teil zwei', 'Teil drei']) {
      const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
        headers,
        data: {
          kind: 'text',
          title,
          body: { free: `${title} der Reise.`, locked: '' },
          media: [],
          pollOptions: [],
          linkUrl: null,
          access: { audience: 'public', tierIds: [], single: false, later: null },
          priceKind: 'fixed',
          prices: [],
          status: 'published',
          publishAt: null,
          visibility: 'glass',
          glass: null,
          tags: [],
          collectionIds: [seriesId],
          email: false,
        },
      });
      expect(response.status(), `POST ${title}`).toBe(201);
    }
    await page.reload();
    const section = editorPosts(page);
    const open = section.getByRole('button', { name: 'Sammlungen' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Sammlungen' });
    await expect(dialog.getByText('Serie, 3 Teile')).toBeVisible();

    // A series is chosen when it is made.
    await dialog.getByRole('radio', { name: /^Serie/ }).check();
    await dialog.getByLabel('Titel', { exact: true }).fill('Zweite Reise');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Serie anlegen' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Serie angelegt.');
    await expect(dialog.getByText('Serie, noch kein Teil')).toBeVisible();

    // The order: «Teil drei» to the front; the focus stays with it.
    await dialog.getByRole('button', { name: 'Reihenfolge von Die Reise ändern' }).click();
    await expect(
      dialog.getByRole('heading', { name: 'Reihenfolge von «Die Reise»' }),
    ).toBeFocused();
    const order = dialog.locator('[data-series-order] li b');
    await expect(order).toHaveText(['1. Teil eins', '2. Teil zwei', '3. Teil drei']);
    await expect(dialog.getByRole('button', { name: 'Teil eins nach oben' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Teil drei nach oben' }).click();
    await expect(dialog.getByRole('button', { name: 'Teil drei nach oben' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Teil drei nach oben' }).click();
    await expect(dialog.getByRole('button', { name: 'Teil drei nach unten' })).toBeFocused();
    await expect(order).toHaveText(['1. Teil drei', '2. Teil eins', '3. Teil zwei']);
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Reihenfolge speichern' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Reihenfolge gespeichert.');
    await dialog.getByRole('button', { name: 'Schliessen' }).click();

    // Fans: the place in the series, the series in its order, and on to the next part.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const fans = fanPosts(page);
    await expect(card(fans, 'Teil drei').getByText('Teil 1 von 3 · Die Reise')).toBeVisible();
    await expect(card(fans, 'Teil zwei').getByText('Teil 3 von 3 · Die Reise')).toBeVisible();
    await expect(
      card(fans, 'Teil zwei').getByRole('link', { name: 'Nächster Teil von «Die Reise»' }),
    ).toHaveCount(0);
    await fans.getByRole('radio', { name: 'Die Reise' }).check();
    await expect(titles(fans)).toHaveText(['Teil drei', 'Teil eins', 'Teil zwei']);
    await card(fans, 'Teil drei')
      .getByRole('link', { name: 'Nächster Teil von «Die Reise»' })
      .click();
    await expect(card(fans, 'Teil eins')).toBeFocused();
    await expectNoBlockingFindings(page);
  });
});

test.describe('Beitrags-E-Mails abbestellen', () => {
  test('ends the e-mails of a creator from the link and in the account', async ({
    page,
    browser,
    playwright,
  }) => {
    const creator = await openPage(page, 'mail-creator');
    // The creator follows nobody.
    await page.goto('/konto/benachrichtigungen');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Benachrichtigungen per E-Mail.',
    );
    await expect(page.getByText(/^Du folgst noch keiner Seite\./)).toBeVisible();
    await expectNoBlockingFindings(page);

    const fanContext = await browser.newContext();
    const fan = await fanContext.newPage();
    await signUp(fan, 'mail-fan');
    const session = (await (await fan.request.get('/v1/auth/session')).json()) as {
      user: { id: string };
    };
    const userId = session.user.id;
    await makeFan(userId, creator.creatorId);
    const link = unsubscribePath(userId, creator.creatorId);

    // In the account: on by default, off with a way back.
    await fan.goto('/konto/benachrichtigungen');
    // «Neue Beiträge»; «Rundnachrichten» has a switch of the page too (F-93).
    const newPosts = fan.getByRole('region', { name: 'Neue Beiträge' });
    const choice = newPosts.getByRole('switch', { name: creator.name });
    await expect(choice).toBeChecked();
    // A full page load: a click before React takes over would be lost.
    await hydrated(choice);
    await expect(
      fan.getByText(new RegExp(`^Neue Beiträge von ${creator.address}\\.`)),
    ).toBeVisible();
    await choice.uncheck();
    await expect(fan.getByText(`Keine E-Mails mehr von ${creator.name}.`)).toBeVisible();
    await fan.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(fan.getByText('Rückgängig gemacht.')).toBeVisible();
    await expect(choice).toBeChecked();
    await expectNoBlockingFindings(fan);

    // The link of the e-mail: the page asks first, then ends them.
    await fan.goto(link);
    await expect(fan).toHaveURL(/\/abmelden#token=/);
    const heading = fan.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(`Keine E-Mails mehr von ${creator.name}?`);
    await expectNoBlockingFindings(fan);
    await hydrated(fan.getByRole('button', { name: 'E-Mails abbestellen' }));
    await fan.getByRole('button', { name: 'E-Mails abbestellen' }).click();
    await expect(fan.getByText(`E-Mails von ${creator.name} abbestellt.`)).toBeVisible();
    await expect(heading).toHaveText(`Keine E-Mails von ${creator.name}.`);
    await fan.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(heading).toHaveText(`Keine E-Mails mehr von ${creator.name}?`);
    await fan.getByRole('button', { name: 'E-Mails abbestellen' }).click();
    await expect(heading).toHaveText(`Keine E-Mails von ${creator.name}.`);
    await expectNoBlockingFindings(fan);
    await fan.getByRole('link', { name: 'Alle E-Mails verwalten' }).click();
    await expect(fan).toHaveURL(/\/konto\/benachrichtigungen$/);
    await expect(choice).not.toBeChecked();
    await hydrated(choice);
    await choice.check();
    await expect(fan.getByText(`Du bekommst E-Mails von ${creator.name}.`)).toBeVisible();

    // A link that was cut off.
    await fan.goto('/abmelden#token=kaputt');
    await expect(fan.getByRole('heading', { level: 1 })).toHaveText('Dieser Link gilt nicht.');
    await expect(fan.getByRole('main').getByRole('alert')).toContainText(
      'Vielleicht wurde er nicht ganz kopiert.',
    );
    await expectNoBlockingFindings(fan);
    await fanContext.close();

    // Signed out, in another browser: the page works the same.
    const strangerContext = await browser.newContext();
    const stranger = await strangerContext.newPage();
    await stranger.goto(link);
    await hydrated(stranger.getByRole('button', { name: 'E-Mails abbestellen' }));
    await stranger.getByRole('button', { name: 'E-Mails abbestellen' }).click();
    await expect(stranger.getByRole('heading', { level: 1 })).toHaveText(
      `Keine E-Mails von ${creator.name}.`,
    );
    await stranger.getByRole('button', { name: 'E-Mails wieder bekommen' }).click();
    await expect(
      stranger.getByText(`Du bekommst wieder E-Mails von ${creator.name}.`),
    ).toBeVisible();
    await strangerContext.close();

    // The mail program's one-click unsubscribe (RFC 8058), through the web origin.
    const mailProgram = await playwright.request.newContext({ baseURL: WEB_ORIGIN });
    const oneClick = await mailProgram.post(link, { form: { 'List-Unsubscribe': 'One-Click' } });
    expect(oneClick.status()).toBe(200);
    expect(await oneClick.json()).toMatchObject({ pageName: creator.name, email: false });
    await mailProgram.dispose();
  });
});
