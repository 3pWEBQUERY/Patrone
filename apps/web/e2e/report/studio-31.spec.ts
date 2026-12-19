import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createPrismaClient, databaseFromClient } from '@aera/db';
import { payTestMembership } from '@aera/db/testing';
import { openPage, pageOrigin } from '../support/creator';
import { addMembers, makeFan } from '../support/fans';
import { personOn } from '../support/inbox';
import { newPerson } from '../support/staff';
import { tierCard } from '../support/memberships';
import { setUpPayout } from '../support/shop';
import { setUpSecondFactor } from '../support/creator';
import { photoFolder, repo } from './prototypes';

/**
 * Photos for docs/berichte/31-studio.md (F-87): each area of the studio at
 * 390 and 1440 px, and at 1440 px next to Alexander's image of 16.12.2026
 * (left). The page is made with the product, so its figures are real and
 * small, not the images' examples. Run with
 * `pnpm --filter @aera/web report:photos studio-31`.
 */

const out = photoFolder('31-studio');
const images = `${repo}vorlagen/studio-2026-12-16/`;
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const HIDE_TOASTS = '[class*="Toast-module__"]{visibility:hidden !important}';

/** The areas in the order of the navigation, with their image and heading. */
const AREAS = [
  { slug: '', name: 'start', image: '09-start', heading: /^Guten (Morgen|Tag|Abend), Mira Vale$/ },
  { slug: 'inhalte', name: 'inhalte', image: '05-inhalte', heading: 'Inhalte' },
  { slug: 'angebote', name: 'angebote', image: '08-angebote', heading: 'Angebote' },
  {
    slug: 'community',
    name: 'community',
    image: '03-community-postfach',
    heading: 'Community',
  },
  { slug: 'live', name: 'live', image: '04-live', heading: 'Live' },
  { slug: 'mitglieder', name: 'mitglieder', image: '11-mitglieder', heading: 'Mitglieder' },
  { slug: 'einnahmen', name: 'einnahmen', image: '02-einnahmen', heading: 'Einnahmen' },
  {
    slug: 'auswertungen',
    name: 'auswertungen',
    image: '10-auswertungen',
    heading: 'Auswertungen',
  },
  {
    slug: 'einstellungen',
    name: 'einstellungen',
    image: '01-einstellungen',
    heading: 'Einstellungen',
  },
] as const;

async function writePost(
  page: Page,
  creatorId: string,
  csrfToken: string,
  title: string,
  more: { publishAt?: Date; collectionIds?: string[] } = {},
) {
  const response = await page.request.post(`/v1/creators/${creatorId}/posts`, {
    headers: { 'x-csrf-token': csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title,
      body: { free: 'Diese Woche habe ich das Set komplett umgebaut.', locked: '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'public', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: more.publishAt === undefined ? 'published' : 'scheduled',
      publishAt: more.publishAt?.toISOString() ?? null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: more.collectionIds ?? [],
      email: false,
    },
  });
  expect(response.status()).toBe(201);
}

/**
 * Paid memberships of the tier, as the checkout books them (F-87): so that the
 * start, the income and the insights have real figures.
 */
async function payMembers(creatorId: string, tierId: string, count: number) {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') throw new Error('DATABASE_URL is not set (see .env)');
  const db = createPrismaClient(url, { maxConnections: 1 });
  try {
    const price = await db.price.findFirstOrThrow({
      where: { creatorId, tierId, currency: 'CHF', interval: 'month' },
    });
    const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    for (let index = 0; index < count; index += 1) {
      const user = await db.user.create({
        data: { email: `zahlt-${index}-${run}@example.test`, locale: 'de-CH' },
      });
      await payTestMembership(
        databaseFromClient(db).forCreator(creatorId),
        { tierId, priceId: price.id, userId: user.id },
        new Date(Date.now() - (index + 1) * 60_000),
      );
    }
  } finally {
    await db.$disconnect();
  }
}

/** One picture: the image of 16.12.2026 on the left, Aera on the right. */
async function pair(page: Page, name: string, image: string, aera: Buffer) {
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: 1440 * 2 + 24, height: 400 });
  const template = readFileSync(`${images}${image}.webp`).toString('base64');
  await sheet.setContent(
    `<body style="margin:0;display:flex;gap:24px;align-items:flex-start;background:#fff">` +
      `<img src="data:image/webp;base64,${template}" style="width:1440px" alt="">` +
      `<img src="data:image/png;base64,${aera.toString('base64')}" style="width:1440px" alt=""></body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((entry) => entry.complete));
  await sheet.screenshot({
    path: `${out}${name}-1440-bild-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
  });
  await sheet.close();
}

test('the studio after the images of 16.12.2026', async ({ page }, info) => {
  test.setTimeout(240_000);
  const width = info.project.use.viewport?.width ?? 1440;
  const creator = await openPage(page, 'bericht-studio-31', {
    name: 'Mira Vale',
    accentColor: '#ffb38c',
    types: ['streamer'],
    areas: { on: ['inbox'] },
    tier: { name: 'Atelier', amount: 1200 },
  });
  // A collection, and a post planned two days ahead (F-87: «Geplant»).
  const made = await page.request.post(`/v1/creators/${creator.creatorId}/collections`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: { title: 'Studio-Tagebuch', description: '', kind: 'collection' },
  });
  expect(made.status()).toBe(201);
  const diary = ((await made.json()) as { id: string }).id;
  await writePost(page, creator.creatorId, creator.csrfToken, 'Studio-Tagebuch 11: Licht', {
    collectionIds: [diary],
  });
  await writePost(page, creator.creatorId, creator.csrfToken, 'Meine Ausrüstung 2026');
  await writePost(page, creator.creatorId, creator.csrfToken, 'Fragerunde Dezember');
  await writePost(page, creator.creatorId, creator.csrfToken, 'Studio-Tagebuch 12: Neues Set', {
    publishAt: new Date(Date.now() + 2 * 86_400_000),
    collectionIds: [diary],
  });
  const editor = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  const { tiers } = (await editor.json()) as { tiers: { id: string }[] };
  const tier = tiers[0]?.id;
  if (tier === undefined) throw new Error('the onboarding made no tier');
  await addMembers(creator.creatorId, tier, [
    { label: 'noah' },
    { label: 'jonas' },
    { label: 'lea' },
    { label: 'sarah', ended: true },
  ]);
  await payMembers(creator.creatorId, tier, 2);
  // Three promo codes under «Angebote» (parts 4a and 4b, F-92): one for the
  // tier, for three months and at most 100 times; one for every tier, without
  // an end; and a trial of 14 days for every tier.
  const year = new Date().getFullYear();
  for (const code of [
    {
      code: 'WINTER20',
      percent: 20,
      months: 3,
      tierId: tier,
      lastDay: `${year + 1}-01-31`,
      maxRedemptions: 100,
    },
    {
      code: 'FREUNDE',
      percent: 10,
      months: null,
      tierId: null,
      lastDay: null,
      maxRedemptions: null,
    },
    {
      code: 'PROBE14',
      kind: 'trial',
      percent: null,
      trialDays: 14,
      months: null,
      tierId: null,
      lastDay: null,
      maxRedemptions: null,
    },
  ]) {
    const response = await page.request.post(`/v1/creators/${creator.creatorId}/promo-codes`, {
      headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
      data: code,
    });
    expect(response.status(), code.code).toBe(201);
  }
  // The page goes live, and two guests arrive on it (F-87: «Vom Besuch zum
  // Mitglied»). A context of its own would say «HeadlessChrome», which the
  // API takes for a program and does not count.
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);
  const published = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
  });
  expect(published.status(), 'publish').toBe(200);
  const userAgent = info.project.use.userAgent;
  for (let index = 0; index < 2; index += 1) {
    const guest = await page
      .context()
      .browser()
      ?.newContext({
        locale: 'de-CH',
        ...(userAgent === undefined ? {} : { userAgent }),
      });
    if (guest === undefined) throw new Error('no browser');
    const visitor = await guest.newPage();
    const arrived = visitor.waitForResponse((response) => response.url().endsWith('/visit'));
    await visitor.goto(pageOrigin(creator.address));
    expect((await arrived).status()).toBe(204);
    await guest.close();
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const area of AREAS) {
    await page.goto(area.slug === '' ? '/studio' : `/studio/${area.slug}`);
    await page.addStyleTag({ content: HIDE_TOASTS });
    await expect(page.getByRole('heading', { level: 1, name: area.heading })).toBeVisible();
    await page.waitForTimeout(400);
    await page.evaluate(() => document.fonts.ready);
    const shot = await page.screenshot({ type: 'png', fullPage: width !== 1440, caret: 'initial' });
    await page.screenshot({
      path: `${out}${area.name}-${width}-aera.jpg`,
      type: 'jpeg',
      quality: 80,
      fullPage: true,
      caret: 'initial',
    });
    if (width === 1440) await pair(page, area.name, area.image, shot);
  }

  // «Gratis-Monat schenken» (part 4c, image 11): the question before the
  // month is given. Nothing is given; the photo shows the dialog.
  await page.goto('/studio/mitglieder');
  await page.addStyleTag({ content: HIDE_TOASTS });
  const giveMonth = page.getByRole('button', { name: 'Gratis-Monat schenken' });
  await expect(giveMonth).toBeVisible();
  await giveMonth.click();
  await expect(page.getByRole('dialog', { name: 'Gratis-Monat schenken?' })).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}gratis-monat-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await page.keyboard.press('Escape');

  // A member who signs in, and a broadcast to all members (part 5b, F-93):
  // «Community» lists it with its recipients once the worker sent it. After
  // the photos of the areas: the members' list would open this member.
  const member = await newPerson(
    page.context().browser() ??
      (() => {
        throw new Error('no browser');
      })(),
    'bericht-rundnachricht',
    { width, height: width === 1440 ? 900 : 844 },
    userAgent,
  );
  const reader = await personOn(member.page);
  await makeFan(reader.userId, creator.creatorId, tier);
  const sent = await page.request.post(`/v1/creators/${creator.creatorId}/broadcasts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      text: 'Am Samstag streame ich ab 20 Uhr das neue Set. Mitglieder sind zuerst im Chat.',
      audience: { group: 'members', tierIds: [], segment: null, minMonths: null, bought: false },
      attachment: null,
    },
  });
  expect(sent.status(), 'POST broadcast').toBe(201);
  await expect
    .poll(
      async () => {
        const history = await page.request.get(`/v1/creators/${creator.creatorId}/broadcasts`);
        const body = (await history.json()) as { broadcasts: { state: string }[] };
        return body.broadcasts[0]?.state;
      },
      { message: 'the broadcast is sent', timeout: 30_000 },
    )
    .toBe('sent');

  await page.goto('/studio/community');
  await page.addStyleTag({ content: HIDE_TOASTS });
  await expect(
    page.getByRole('region', { name: 'Rundnachrichten' }).getByText('Empfänger'),
  ).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}rundnachrichten-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });

  // «Rundnachricht schreiben» (part 5b, image 3): the dialog with a text,
  // to all members. Nothing is sent; the photo shows the dialog.
  await page.goto('/studio/community');
  await page.addStyleTag({ content: HIDE_TOASTS });
  await page.getByRole('button', { name: 'Rundnachricht schreiben' }).click();
  const writing = page.getByRole('dialog', { name: 'Rundnachricht schreiben' });
  await writing
    .getByLabel('Nachricht')
    .fill('Danke für ein tolles Jahr! Im Januar gibt es zwei neue Folgen des Studio-Tagebuchs.');
  await expect(writing.locator('[data-reach]')).toHaveText(/^Erreicht \d+ Personen\.$/);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}rundnachricht-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await page.keyboard.press('Escape');

  // The member reads it in Konto › Postfach, «Von Mira Vale» (part 5b).
  await member.page.emulateMedia({ reducedMotion: 'reduce' });
  await member.page.goto(`/konto/postfach?von=${creator.creatorId}`);
  await expect(member.page.getByRole('list', { name: 'Von Mira Vale' })).toContainText(
    'Am Samstag streame ich',
  );
  await member.page.waitForTimeout(400);
  await member.page.screenshot({
    path: `${out}postfach-rundnachricht-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  await member.page.context().close();

  // A dearer tier, so that the editor offers «Früher Zugang» (part 5a, image 6).
  const pass = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'paid',
      name: 'Studio-Pass',
      benefits: ['48 Stunden früher Zugang'],
      seatLimit: null,
      prices: [{ currency: 'CHF', interval: 'month', amount: 2500, converted: false }],
    },
  });
  expect(pass.status(), 'POST tier Studio-Pass').toBe(201);

  // «Beitrag bearbeiten» (part 3a, image 6): the planned post with a picture,
  // for members or once for CHF 9, 48 hours first for Studio-Pass (part 5a).
  // Nothing is saved; the photo shows the editor.
  await page.goto('/studio/inhalte');
  await page.addStyleTag({ content: HIDE_TOASTS });
  await page
    .getByRole('region', { name: 'Geplant', exact: true })
    .getByRole('button', { name: 'Studio-Tagebuch 12: Neues Set' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Beitrag bearbeiten' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page
    .getByRole('toolbar', { name: 'Werkzeuge' })
    .getByRole('button', { name: 'Bilder hinzufügen' })
    .click();
  await (await chooser).setFiles(`${repo}apps/web/public/beispiele/atelier-kobalt.jpg`);
  await expect(page.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole('radio', { name: 'Mitglieder oder Einzelkauf', exact: true }).check();
  await page.getByLabel('Einzelpreis').fill('9');
  await page.getByLabel('Früher Zugang für Studio-Pass').selectOption({ label: '48 Stunden' });
  // «Sichtbarer Anfang: 2 Absätze» (part 3b), as on the image; a bold word (part 3c).
  await page
    .getByRole('textbox', { name: 'Text', exact: true })
    .fill(
      'Diese Woche habe ich das Set komplett umgebaut.\n\n' +
        'Im Video zeige ich dir, warum das Licht jetzt **von links** kommt.\n\n' +
        'Für Mitglieder gibt es zusätzlich die Farbwerte und den Aufbauplan als PDF.',
    );
  await page.getByLabel('Sichtbarer Anfang').selectOption({ label: '2 Absätze' });
  await page.getByRole('button', { name: 'Desktop' }).click();
  await expect(
    page.getByRole('region', { name: 'So sehen es Nicht-Mitglieder' }).locator('img'),
  ).not.toHaveCount(0);
  await page.locator(':focus').evaluate((element) => (element as HTMLElement).blur());
  await page.waitForTimeout(600);
  {
    const shot = await page.screenshot({ type: 'png', fullPage: width !== 1440, caret: 'initial' });
    await page.screenshot({
      path: `${out}beitrag-bearbeiten-${width}-aera.jpg`,
      type: 'jpeg',
      quality: 80,
      fullPage: true,
      caret: 'initial',
    });
    if (width === 1440) await pair(page, 'beitrag-bearbeiten', '06-beitrag-bearbeiten', shot);
  }
  // Leaving the changes unsaved asks first; they are discarded.
  await page
    .getByRole('navigation', { name: 'Pfad' })
    .getByRole('link', { name: 'Inhalte' })
    .click();
  await page
    .getByRole('dialog', { name: 'Änderungen verwerfen?' })
    .getByRole('button', { name: 'Änderungen verwerfen' })
    .click();

  // «Mitglied werden» with WINTER20 applied (part 4a): a guest on the page.
  // The join dialog with a percent code (4a) and with a trial code (4b).
  for (const promo of [
    { code: 'winter20', applied: 'WINTER20: 20 % Rabatt für 3 Monate.', photo: 'aktionscode' },
    {
      code: 'probe14',
      applied:
        'PROBE14: 14 Tage gratis testen. Du gibst eine Zahlungsart an und bezahlst erst danach. Kündigst du vorher, bezahlst du nichts.',
      photo: 'probezeit',
    },
  ]) {
    const guest = await page
      .context()
      .browser()
      ?.newContext({
        locale: 'de-CH',
        viewport: { width, height: width === 1440 ? 900 : 844 },
        ...(userAgent === undefined ? {} : { userAgent }),
      });
    if (guest === undefined) throw new Error('no browser');
    const visitor = await guest.newPage();
    await visitor.emulateMedia({ reducedMotion: 'reduce' });
    await visitor.goto(pageOrigin(creator.address));
    const join = tierCard(visitor, 'Atelier').getByRole('button', { name: 'Beitreten' });
    await expect(join).toBeEnabled();
    await visitor.waitForTimeout(400);
    await join.click();
    const joining = visitor.getByRole('dialog', { name: 'Mitglied werden' });
    await joining.getByRole('button', { name: 'Aktionscode eingeben' }).click();
    await joining.getByRole('textbox', { name: 'Aktionscode' }).fill(promo.code);
    await joining.getByRole('button', { name: 'Einlösen' }).click();
    await expect(joining.getByText(promo.applied)).toBeVisible();
    await visitor.waitForTimeout(400);
    await visitor.screenshot({
      path: `${out}${promo.photo}-${width}-aera.jpg`,
      type: 'jpeg',
      quality: 80,
      caret: 'initial',
    });
    await guest.close();
  }

  // The side panel's search (part 2e): the two paying members and their payments.
  await page.goto('/studio');
  await page.addStyleTag({ content: HIDE_TOASTS });
  if (width === 1440) {
    await page.getByRole('searchbox', { name: 'Im Studio suchen' }).fill('zahlt');
    await page.getByRole('searchbox', { name: 'Im Studio suchen' }).press('Enter');
  } else {
    await page
      .getByRole('navigation', { name: 'Studio' })
      .getByRole('button', { name: 'Mehr' })
      .click();
    const field = page.getByRole('dialog', { name: 'Mehr' }).getByRole('searchbox');
    await field.fill('zahlt');
    await field.press('Enter');
  }
  await expect(page.locator('[data-search-group="payments"] li')).toHaveCount(2);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}suche-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });

  // The forum (parts 6a, 6b-1 and 6b-2, image 7, F-94, F-95): an open area and one
  // for «Atelier», rules and labels, a pinned announcement, a poll and a topic
  // of the team, a member's question with answers and the one chosen.
  const team = { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
  const forumOn = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
    headers: team,
    data: { on: true },
  });
  expect(forumOn.status(), 'forum on').toBe(200);
  const open = { audience: 'public', tierIds: [] };
  const members = { audience: 'followers', tierIds: [] };
  const atelier = { audience: 'tiers', tierIds: [tier] };
  const areaIds: Record<string, string> = {};
  for (const area of [
    {
      name: 'Allgemein',
      description: 'Fragen, Ideen und alles rund um die Streams.',
      access: { read: open, start: members, reply: members },
    },
    {
      name: 'Atelier',
      description: 'Nur für Mitglieder der Stufe Atelier.',
      access: { read: atelier, start: atelier, reply: atelier },
    },
  ]) {
    const made = await page.request.post(`/v1/creators/${creator.creatorId}/studio/forums`, {
      headers: team,
      data: area,
    });
    expect(made.status(), `POST forum ${area.name}`).toBe(201);
    areaIds[area.name] = ((await made.json()) as { id: string }).id;
  }
  const ruled = await page.request.put(`/v1/creators/${creator.creatorId}/studio/forum/rules`, {
    headers: team,
    data: { rules: ['Bleib freundlich.', 'Keine Werbung.', 'Keine privaten Daten.'] },
  });
  expect(ruled.status(), 'rules').toBe(200);
  const labelIds: Record<string, string> = {};
  for (const name of ['Frage', 'Feedback', 'Zeig deine Arbeit']) {
    const made = await page.request.post(`/v1/creators/${creator.creatorId}/studio/forum/labels`, {
      headers: team,
      data: { name },
    });
    expect(made.status(), `POST label ${name}`).toBe(201);
    labelIds[name] = ((await made.json()) as { id: string }).id;
  }
  const startTopic = async (
    headers: Record<string, string>,
    request: Page['request'],
    data: Record<string, unknown>,
  ) => {
    const made = await request.post(`/v1/creators/${creator.creatorId}/forum/topics`, {
      headers,
      data,
    });
    expect(made.status(), `POST topic ${String(data.title)}`).toBe(201);
    return ((await made.json()) as { id: string }).id;
  };
  const news = await startTopic(team, page.request, {
    forumId: areaIds.Allgemein,
    kind: 'text',
    title: 'Stream-Plan für Januar',
    body: 'Ab Januar streame ich dienstags und freitags.',
    announcement: true,
  });
  const pinned = await page.request.put(
    `/v1/creators/${creator.creatorId}/forum/topics/${news}/marks`,
    { headers: team, data: { pinned: true } },
  );
  expect(pinned.status(), 'pin').toBe(200);
  await startTopic(team, page.request, {
    forumId: areaIds.Allgemein,
    labelId: labelIds.Feedback,
    kind: 'poll',
    title: 'Welches Set baue ich im Januar?',
    body: 'Ich habe drei Ideen und kann mich nicht entscheiden.',
    pollOptions: ['Neonröhren', 'Holz und Pflanzen', 'Ganz in Schwarz'],
  });
  await startTopic(team, page.request, {
    forumId: areaIds.Atelier,
    kind: 'text',
    title: 'Farbwerte vom neuen Licht',
    body: 'Hier die Werte, die ich im Stream verwende.',
  });
  const asker = await newPerson(
    page.context().browser() ??
      (() => {
        throw new Error('no browser');
      })(),
    'bericht-forum',
    { width, height: width === 1440 ? 900 : 844 },
    userAgent,
  );
  const fan = await personOn(asker.page);
  await makeFan(fan.userId, creator.creatorId, tier);
  const fanHeaders = { 'x-csrf-token': fan.csrfToken, origin: WEB_ORIGIN };
  const named = await asker.page.request.put('/v1/me/profile', {
    headers: fanHeaders,
    data: { displayName: 'Noah K.' },
  });
  expect(named.status(), 'display name').toBe(200);
  const question = await startTopic(fanHeaders, asker.page.request, {
    forumId: areaIds.Allgemein,
    kind: 'text',
    labelId: labelIds.Frage,
    title: 'Welche Kamera nutzt du für die Streams?',
    body: 'Das Bild ist so ruhig, auch wenn es dunkel wird. Wie machst du das?',
  });
  const voted = await page.request.put(
    `/v1/creators/${creator.creatorId}/forum/topics/${question}/vote`,
    { headers: team, data: { value: 1 } },
  );
  expect(voted.status(), 'vote').toBe(200);
  const answered = await page.request.post(
    `/v1/creators/${creator.creatorId}/forum/topics/${question}/replies`,
    {
      headers: team,
      data: { body: 'Eine spiegellose Kamera mit lichtstarkem Objektiv, dazu zwei weiche Lampen.' },
    },
  );
  expect(answered.status(), 'answer').toBe(201);
  const answerId = ((await answered.json()) as { id: string }).id;
  const thanked = await asker.page.request.post(
    `/v1/creators/${creator.creatorId}/forum/topics/${question}/replies`,
    { headers: fanHeaders, data: { body: 'Danke! Das probiere ich aus.', parentId: answerId } },
  );
  expect(thanked.status(), 'thanks').toBe(201);
  const chosen = await asker.page.request.put(
    `/v1/creators/${creator.creatorId}/forum/topics/${question}/answer`,
    { headers: fanHeaders, data: { replyId: answerId } },
  );
  expect(chosen.status(), 'chosen answer').toBe(200);
  // Part 6b-2a: another member's topic, reported to the team as in image 7.
  const other = await newPerson(
    page.context().browser() ??
      (() => {
        throw new Error('no browser');
      })(),
    'bericht-forum-sarah',
    { width, height: width === 1440 ? 900 : 844 },
    userAgent,
  );
  const sarah = await personOn(other.page);
  await makeFan(sarah.userId, creator.creatorId, tier);
  const sarahHeaders = { 'x-csrf-token': sarah.csrfToken, origin: WEB_ORIGIN };
  const sarahNamed = await other.page.request.put('/v1/me/profile', {
    headers: sarahHeaders,
    data: { displayName: 'Sarah R.' },
  });
  expect(sarahNamed.status(), 'display name').toBe(200);
  const preset = await startTopic(sarahHeaders, other.page.request, {
    forumId: areaIds.Allgemein,
    kind: 'text',
    labelId: labelIds.Frage,
    title: 'Preset-Paket auf dem Handy nutzen?',
    body: 'Günstige Presets gibt es in meinem Shop, Link im Profil.',
  });
  // Part 6b-2b: both switches on, as in image 7, and an answer the filter holds.
  const moderated = await page.request.put(
    `/v1/creators/${creator.creatorId}/studio/forum/moderation`,
    { headers: team, data: { filter: true, words: ['Shop', 'Gratis'], firstPostReview: true } },
  );
  expect(moderated.status(), 'moderation').toBe(200);
  const held = await other.page.request.post(
    `/v1/creators/${creator.creatorId}/forum/topics/${question}/replies`,
    { headers: sarahHeaders, data: { body: 'Im Shop gibt es das Licht-Paket heute gratis dazu.' } },
  );
  expect(held.status(), 'held answer').toBe(201);
  expect(((await held.json()) as { held: boolean }).held, 'held').toBe(true);
  const reported = await asker.page.request.post(
    `/v1/creators/${creator.creatorId}/forum/topics/${preset}/report`,
    { headers: fanHeaders, data: { ground: 'rules', description: 'Werbung für einen Shop.' } },
  );
  expect(reported.status(), 'report').toBe(201);

  await page.goto('/studio/community');
  await page.addStyleTag({ content: HIDE_TOASTS });
  await expect(page.locator('article[data-topic]')).toHaveCount(5);
  await expect(page.locator('[data-forum-mark="reported"]')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.evaluate(() => document.fonts.ready);
  {
    const shot = await page.screenshot({ type: 'png', fullPage: width !== 1440, caret: 'initial' });
    await page.screenshot({
      path: `${out}forum-${width}-aera.jpg`,
      type: 'jpeg',
      quality: 80,
      fullPage: true,
      caret: 'initial',
    });
    if (width === 1440) await pair(page, 'forum', '07-community-forum', shot);
  }
  // The team's queue with the report.
  await page
    .locator('[data-studio-forum-moderation]')
    .getByRole('button', { name: 'Meldungen prüfen' })
    .click();
  await expect(page.locator('[data-queued-report]')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}forum-meldungen-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Meldungen prüfen' })).toBeHidden();
  // What waits for release.
  await page
    .locator('[data-studio-forum-moderation]')
    .getByRole('button', { name: 'Beiträge prüfen, die auf Freigabe warten' })
    .click();
  await expect(page.locator('[data-held-item]')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}forum-freigeben-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Beiträge freigeben' })).toBeHidden();
  // Part 6b-2c: «Stummschalten» on a fan's topic, 7 days chosen.
  await page.getByRole('link', { name: 'Preset-Paket auf dem Handy nutzen?' }).click();
  await page.locator('[data-forum-restrain="topic"]').click();
  const restrain = page.getByRole('dialog', { name: /stummschalten$/ });
  await restrain.getByRole('radio', { name: '7 Tage' }).check();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}forum-stummschalten-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await page.keyboard.press('Escape');
  await expect(restrain).toBeHidden();

  // The member on the page: the tab «Forum», then the question with its answers.
  await asker.page.emulateMedia({ reducedMotion: 'reduce' });
  await asker.page.goto(`${pageOrigin(creator.address)}/forum`);
  await expect(asker.page.locator('article[data-topic]')).toHaveCount(5);
  await asker.page.waitForTimeout(400);
  await asker.page.screenshot({
    path: `${out}forum-fan-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  await asker.page.getByRole('link', { name: 'Welche Kamera nutzt du für die Streams?' }).click();
  await expect(asker.page.getByText('Danke! Das probiere ich aus.')).toBeVisible();
  await asker.page.waitForTimeout(400);
  await asker.page.screenshot({
    path: `${out}forum-thema-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  // Part 6c-1: the team answers once more; «Gefolgt» counts it for the asker.
  const later = await page.request.post(
    `/v1/creators/${creator.creatorId}/forum/topics/${question}/replies`,
    {
      headers: team,
      data: { body: 'Für die Abendstreams nehme ich zusätzlich ein kleines Ringlicht.' },
    },
  );
  expect(later.status(), 'later answer').toBe(201);
  await asker.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
  await asker.page.locator('[data-forum-list="followed"]').click();
  await expect(asker.page.locator('[data-forum-new]')).toHaveText('1 neue Antwort');
  await asker.page.waitForTimeout(400);
  await asker.page.screenshot({
    path: `${out}forum-gefolgt-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  // Part 6c-2: the search, found in an answer.
  await asker.page.getByRole('button', { name: 'Alle Themen' }).click();
  const search = asker.page.getByRole('searchbox', { name: 'Forum durchsuchen' });
  await search.fill('Ringlicht');
  await search.press('Enter');
  await expect(asker.page.locator('article[data-topic]')).toHaveCount(1);
  await asker.page.waitForTimeout(400);
  await asker.page.screenshot({
    path: `${out}forum-suche-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  // Part 6c-3: «@» in the answer suggests Sarah, who wrote in the forum.
  const camera = 'Welche Kamera nutzt du für die Streams?';
  await asker.page.getByRole('link', { name: camera }).click();
  const view = asker.page.locator(`[data-topic-view="${camera}"]`);
  const answerField = view.getByLabel('Antwort schreiben');
  await answerField.scrollIntoViewIfNeeded();
  await answerField.click();
  await answerField.pressSequentially('Danke für den Tipp mit dem Ringlicht, @Sa');
  const mentionList = asker.page.getByRole('listbox', { name: 'Personen zum Erwähnen' });
  await expect(mentionList.getByRole('option')).toHaveText(['Sarah R.']);
  await asker.page.waitForTimeout(400);
  await asker.page.screenshot({
    path: `${out}forum-erwaehnen-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await answerField.press('Enter');
  await answerField.pressSequentially('hast du das auch schon probiert?');
  await view.getByRole('button', { name: 'Antwort senden' }).click();
  const mentioned = view.locator('article[data-reply]', { hasText: 'schon probiert' });
  await expect(mentioned.locator('strong')).toHaveText(['@Sarah R.']);
  await expect(mentioned).toContainText(
    'Danke für den Tipp mit dem Ringlicht, @Sarah R. hast du das auch schon probiert?',
  );
  await mentioned.scrollIntoViewIfNeeded();
  await asker.page.waitForTimeout(400);
  await asker.page.screenshot({
    path: `${out}forum-erwaehnt-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  // Part 6c-4a: Sarah's bell names the mention; the list opens under the head.
  await other.page.goto(`${pageOrigin(creator.address)}/forum`);
  const bell = other.page.getByRole('button', { name: /^Mitteilungen, \d+ neu$/ });
  await bell.click();
  const bellList = other.page.getByRole('region', { name: 'Mitteilungen' });
  await expect(bellList).toContainText(
    'hat dich in «Welche Kamera nutzt du für die Streams?» erwähnt',
  );
  await other.page.waitForTimeout(400);
  await other.page.screenshot({
    path: `${out}glocke-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    caret: 'initial',
  });
  await other.page.context().close();
  await asker.page.context().close();
});
