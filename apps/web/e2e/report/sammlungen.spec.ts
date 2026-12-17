import { renderEmail } from '@aera/email';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openPage, signUp, type Creator } from '../support/creator';
import { makeFan, unsubscribePath } from '../support/fans';
import { openTab } from '../support/hydration';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/10-sammlungen-suche.md at 390 and 1440 px. No
 * template shows collections, keywords, the search, post e-mails or the
 * notification pages (F-06), so they stand on their own; only the fans'
 * list of posts is next to the template's.
 * Run with `pnpm --filter @aera/web report:photos sammlungen`.
 */

const out = photoFolder('10-sammlungen-suche');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

async function shot(element: Locator): Promise<Buffer> {
  await element.page().evaluate(() => document.fonts.ready);
  return element.screenshot({ type: 'png', caret: 'initial' });
}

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

async function writePost(
  page: Page,
  creator: Creator,
  post: {
    title: string;
    free: string;
    locked?: string;
    tags: string[];
    members?: boolean;
    collectionIds?: string[];
  },
) {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked ?? '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: {
        audience: post.members === true ? 'members' : 'public',
        tierIds: [],
        single: false,
        later: null,
      },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: post.tags,
      collectionIds: post.collectionIds ?? [],
      email: false,
    },
  });
  expect(response.status(), `POST ${post.title}`).toBe(201);
}

async function makeCollection(
  page: Page,
  creator: Creator,
  title: string,
  description: string,
): Promise<string> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/collections`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: { title, description },
  });
  expect(response.status(), `POST ${title}`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('collections, keywords and search', async ({ page }, info) => {
  test.setTimeout(120_000);
  const width = widthOf(info);
  const creator = await openPage(page, 'bericht-sammlungen', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
  });
  await makeCollection(page, creator, 'Neue Single', 'Wie «Nachtzug» entsteht.');
  const tour = await makeCollection(page, creator, 'Auf Tour', 'Notizen von unterwegs.');
  await writePost(page, creator, {
    title: 'Studio-Notiz',
    free: 'Der Bass spielt dieselbe Figur zweimal.',
    locked: 'Beim zweiten Durchgang tauschen beide die Rollen.',
    tags: ['Studio', 'Bass'],
    members: true,
  });
  await writePost(page, creator, {
    title: 'Auf Tour in Genua',
    free: 'Drei Abende am Hafen, und jeden Abend ein anderes Publikum.',
    tags: ['Tour'],
    collectionIds: [tour],
  });

  await page.goto('/mein-bereich');
  await expect(page.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText('Mira Vale');
  const posts = page.locator('[data-section=posts]');

  // The dialog «Sammlungen», while one is edited.
  await posts.getByRole('button', { name: 'Sammlungen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sammlungen' });
  await dialog.getByRole('button', { name: 'Neue Single bearbeiten' }).click();
  await expect(dialog.getByLabel('Titel', { exact: true })).toHaveValue('Neue Single');
  await tall(page, 'sammlungen-dialog', width, dialog);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Keywords, collections and the e-mail in the post's further settings.
  await card(posts, 'Studio-Notiz').getByRole('button', { name: 'Bearbeiten' }).click();
  const post = page.getByRole('dialog', { name: 'Beitrag bearbeiten' });
  await post.getByText('Weitere Einstellungen').click();
  await post.getByRole('checkbox', { name: 'Neue Single', exact: true }).check();
  await post.getByRole('switch', { name: 'Als E-Mail senden' }).check();
  const size = page.viewportSize();
  await page.setViewportSize({ width, height: 3000 });
  await post.getByLabel('Schlagworte').scrollIntoViewIfNeeded();
  await alone(page, 'beitrag-weitere', width, post);
  if (size !== null) await page.setViewportSize(size);
  // Saved: the e-mail goes to the fans who may read it (none yet, section 11).
  await post.getByRole('button', { name: 'Änderungen veröffentlichen' }).click();
  await expect(post).toBeHidden();
  await expect(page.getByText('Beitrag veröffentlicht.')).toBeHidden({ timeout: 15_000 });
  await tall(page, 'editor-beitraege', width, posts);

  // Fans: the list of posts next to the template's.
  const template = await page.context().newPage();
  await template.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(template);
  await template.goto(prototype('Aera Mein Bereich'));
  await template.waitForTimeout(400);
  const templatePosts = template.locator('#sec-posts');
  await templatePosts.getByRole('button', { name: 'Beitrag schreiben' }).click();
  await template.locator('#post-title').fill('Auf Tour in Genua');
  await template
    .locator('#post-body')
    .fill('Drei Abende am Hafen, und jeden Abend ein anderes Publikum.');
  await template.locator('#post-form button[data-status=published]').click();
  await template.waitForTimeout(400);
  await template.locator('input[name=mode][value=fan]').check({ force: true });
  await template.waitForTimeout(400);

  await page.getByRole('radio', { name: /Als Fan/ }).check();
  await openTab(page, 'Beiträge');
  const fan = page.locator('#sec-posts');
  await expect(fan.getByRole('group', { name: 'Sammlungen' })).toBeVisible();
  await page.setViewportSize({ width, height: 3000 });
  await pair(page, 'fan-beitraege', width, await shot(templatePosts), await shot(fan));

  // A keyword chosen, and a search that finds nothing.
  await card(fan, 'Auf Tour in Genua')
    .getByRole('button', { name: 'Beiträge mit #Tour zeigen' })
    .click();
  await expect(fan.locator('article')).toHaveCount(1);
  await alone(page, 'fan-schlagwort', width, fan);
  await fan.getByRole('button', { name: 'Filter #Tour entfernen' }).click();
  await expect(fan.locator('article')).toHaveCount(2);
  const search = fan.getByRole('searchbox', { name: 'Beiträge durchsuchen' });
  await search.fill('Rollen');
  await search.press('Enter');
  await expect(fan.getByText('Keine Beiträge gefunden.')).toBeVisible();
  await alone(page, 'fan-keine-treffer', width, fan);
  if (size !== null) await page.setViewportSize(size);
  await template.close();

  // The e-mail a fan gets (no template; built like the sign-in e-mail).
  const mail = renderEmail({
    kind: 'new_post',
    to: 'fan@example.org',
    locale: 'de-CH',
    pageName: 'Mira Vale',
    title: 'Studio-Notiz',
    text: 'Der Bass spielt dieselbe Figur zweimal.',
    whole: false,
    postUrl: `${WEB_ORIGIN}/`,
    unsubscribeUrl: `${WEB_ORIGIN}/abmelden`,
  });
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width, height: 900 });
  await sheet.setContent(mail.html);
  await alone(sheet, 'e-mail-neuer-beitrag', width, sheet.locator('body'));
  await sheet.close();
});

test('notifications and unsubscribing', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const width = widthOf(info);
  const creator = await openPage(page, 'bericht-mail', { name: 'Mira Vale' });
  await page.goto('/konto/benachrichtigungen');
  await expect(page.getByText(/^Du folgst noch keiner Seite\./)).toBeVisible();
  await alone(page, 'konto-benachrichtigungen-leer', width);

  const context = await browser.newContext({
    viewport: page.viewportSize(),
    deviceScaleFactor: 2,
  });
  const fan = await context.newPage();
  await fan.emulateMedia({ reducedMotion: 'reduce' });
  await signUp(fan, 'bericht-mail-fan');
  const session = (await (await fan.request.get('/v1/auth/session')).json()) as {
    user: { id: string };
  };
  await makeFan(session.user.id, creator.creatorId);
  await fan.goto('/konto/benachrichtigungen');
  await expect(fan.getByRole('switch', { name: 'Mira Vale' })).toBeChecked();
  await alone(fan, 'konto-benachrichtigungen', width);

  await fan.goto(unsubscribePath(session.user.id, creator.creatorId));
  await expect(fan.getByRole('heading', { level: 1 })).toHaveText(
    'Keine E-Mails mehr von Mira Vale?',
  );
  await alone(fan, 'abmelden-frage', width);
  await fan.getByRole('button', { name: 'E-Mails abbestellen' }).click();
  await expect(fan.getByRole('heading', { level: 1 })).toHaveText('Keine E-Mails von Mira Vale.');
  await alone(fan, 'abmelden-erledigt', width);
  await fan.getByRole('button', { name: 'E-Mails wieder bekommen' }).click();
  await expect(fan.getByRole('heading', { level: 1 })).toHaveText(
    'Keine E-Mails mehr von Mira Vale?',
  );

  // A new document, as from a link in the mail program: changing only the
  // fragment would keep the toast of the step before.
  await fan.goto('about:blank');
  await fan.goto('/abmelden#token=kaputt');
  await expect(fan.getByRole('heading', { level: 1 })).toHaveText('Dieser Link gilt nicht.');
  await alone(fan, 'abmelden-kaputt', width);
  await context.close();
});
