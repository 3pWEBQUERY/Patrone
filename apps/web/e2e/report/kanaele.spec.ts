import { expect, test } from '@playwright/test';
import { pageOrigin, type Creator } from '../support/creator';
import { makeFan } from '../support/fans';
import { personOn } from '../support/inbox';
import { membershipScene } from '../support/memberships';
import { newPerson } from '../support/staff';
import { photoFolder, repo } from './prototypes';

/**
 * Photos for docs/berichte/31-studio.md, part 7a (F-98): the studio's tab
 * «Kanäle» with a thread open, the tab «Kanäle» on the page for a member,
 * and a channel locked for them, at 390 and 1440 px; part 7b adds the
 * reactions, a mention in bold, the suggestions after «@» and a message with
 * pictures, one more waiting in the composer; part 7c the card
 * «Moderation» beside the channels with its queue, «Melden» on a message,
 * and the word filter: the queue «Nachrichten freigeben» and a message that
 * waits, as its author sees it; «Stummschalten» from a message. There is no image of
 * the channels; the forum's look is the model. Run with
 * `pnpm --filter @aera/web report:photos kanaele`.
 */

const out = photoFolder('31-studio');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

test('the channels in the studio and on the page (F-98)', async ({ page, browser }) => {
  test.slow();
  const viewport = page.viewportSize();
  const width = viewport?.width ?? 1440;
  const scene = await membershipScene(page, 'kanal-fotos');
  const { creator } = scene;
  const team = headersOf(creator);
  const id = creator.creatorId;
  const on = await page.request.put(`/v1/creators/${id}/areas/channels`, {
    headers: team,
    data: { on: true },
  });
  expect(on.status(), 'channels on').toBe(200);

  const channels: Record<string, string> = {};
  for (const made of [
    {
      name: 'Allgemein',
      description: 'Hier reden alle mit: Fragen, Ideen, Hallo sagen.',
      access: {
        read: { audience: 'public', tierIds: [] },
        write: { audience: 'followers', tierIds: [] },
      },
    },
    {
      name: 'Tour 2027',
      description: 'Daten, Tickets und wer wo dabei ist.',
      access: {
        read: { audience: 'members', tierIds: [] },
        write: { audience: 'members', tierIds: [] },
      },
    },
    {
      name: 'Backstage',
      description: 'Proben, Skizzen und was sonst niemand hört.',
      access: {
        read: { audience: 'tiers', tierIds: [scene.backstage.id] },
        write: { audience: 'tiers', tierIds: [scene.backstage.id] },
      },
    },
  ]) {
    const response = await page.request.post(`/v1/creators/${id}/studio/channels`, {
      headers: team,
      data: made,
    });
    expect(response.status(), `POST channel ${made.name}`).toBe(201);
    channels[made.name] = ((await response.json()) as { id: string }).id;
  }

  const person = await newPerson(browser, 'kanal-foto-fan', viewport);
  const fan = await personOn(person.page);
  await makeFan(fan.userId, id, scene.fan.id);
  const named = await fan.page.request.put('/v1/me/profile', {
    headers: { 'x-csrf-token': fan.csrfToken, origin: WEB_ORIGIN },
    data: { displayName: 'Ruth' },
  });
  expect(named.ok(), 'display name').toBe(true);

  const write = async (
    who: typeof page,
    headers: Record<string, string>,
    body: string,
    parentId: string | null = null,
  ) => {
    const response = await who.request.post(
      `/v1/creators/${id}/channels/${channels.Allgemein}/messages`,
      { headers, data: { body, parentId } },
    );
    expect(response.status(), `message ${body}`).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };
  const fanHeaders = { 'x-csrf-token': fan.csrfToken, origin: WEB_ORIGIN };
  const welcome = await write(
    page,
    team,
    'Willkommen in den Kanälen! Hier geht es schneller als im Forum.',
  );
  const question = await write(
    fan.page,
    fanHeaders,
    'Hallo zusammen! Weiss schon jemand, ob es in Bern eine Zusatzshow gibt?',
  );
  await write(page, team, 'Wir sind dran. Mehr dazu Ende Januar.', question);
  await write(fan.page, fanHeaders, 'Super, danke!', question);
  await write(fan.page, fanHeaders, 'Ich bringe dann meine Schwester mit.');
  // A mention (part 7b): the team names Ruth with «@».
  const suggested = await page.request.get(
    `/v1/creators/${id}/channels/${channels.Allgemein}/mentions?q=Ruth`,
  );
  expect(suggested.status(), 'mentions').toBe(200);
  const ruth = (
    (await suggested.json()) as { people: { handle: string; name: string }[] }
  ).people.find((person) => person.name === 'Ruth');
  expect(ruth, 'Ruth suggested').toBeDefined();
  const mentioned = await page.request.post(
    `/v1/creators/${id}/channels/${channels.Allgemein}/messages`,
    {
      headers: team,
      data: {
        body: '@Ruth Schön! Für Begleitungen gibt es Tickets im Shop.',
        mentions: [ruth?.handle],
      },
    },
  );
  expect(mentioned.status(), 'mention').toBe(201);
  // Reactions (part 7b): the fan's on the welcome, the team's on the question.
  const react = async (
    who: typeof page,
    headers: Record<string, string>,
    messageId: string,
    reaction: string,
  ) => {
    const response = await who.request.put(
      `/v1/creators/${id}/channels/${channels.Allgemein}/messages/${messageId}/reactions/${reaction}`,
      { headers },
    );
    expect(response.status(), `reaction ${reaction}`).toBe(200);
  };
  await react(fan.page, fanHeaders, welcome, 'heart');
  await react(fan.page, fanHeaders, welcome, 'fire');
  await react(page, team, welcome, 'heart');
  await react(page, team, question, 'thumbs_up');
  // A report to the team (part 7c): Ruth reports what Noah wrote.
  const other = await personOn((await newPerson(browser, 'kanal-foto-noah', viewport)).page);
  await makeFan(other.userId, id, scene.fan.id);
  const otherHeaders = { 'x-csrf-token': other.csrfToken, origin: WEB_ORIGIN };
  expect(
    (
      await other.page.request.put('/v1/me/profile', {
        headers: otherHeaders,
        data: { displayName: 'Noah' },
      })
    ).ok(),
    'Noah named',
  ).toBe(true);
  const spam = await write(
    other.page,
    otherHeaders,
    'Tickets für Bern billig bei mir, schreibt mir privat!',
  );
  const reported = await fan.page.request.post(
    `/v1/creators/${id}/channels/${channels.Allgemein}/messages/${spam}/report`,
    {
      headers: fanHeaders,
      data: { ground: 'rules', description: 'Verkauft Tickets am Shop vorbei.' },
    },
  );
  expect(reported.status(), 'report').toBe(201);

  // The studio: «Community › Kanäle» with the thread open.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/studio/community');
  await page.locator('[data-channel="Allgemein"]').click();
  await page
    .locator('[data-channel-log] li', { hasText: 'Zusatzshow' })
    .getByRole('button', { name: '2 Antworten' })
    .click();
  await expect(
    page.getByRole('region', { name: 'Thread' }).getByText('Super, danke!'),
  ).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}kanaele-studio-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });

  // The suggestions after «@» in the studio's composer.
  await page
    .getByRole('region', { name: 'Thread' })
    .getByRole('button', { name: 'Thread schliessen' })
    .click();
  const field = page.getByRole('textbox', { name: 'Nachricht an Allgemein', exact: true });
  await field.click();
  await field.pressSequentially('Danke @Ru');
  await expect(
    page.locator('[data-forum-mentions]').getByRole('option', { name: 'Ruth' }),
  ).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}kanaele-erwaehnen-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });

  // The team's queue (part 7c), opened from the card «Moderation».
  await field.fill('');
  await page
    .locator('[data-studio-channel-moderation]')
    .getByRole('button', { name: 'Meldungen aus den Kanälen prüfen' })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Meldungen prüfen' }).locator('[data-queued-report]'),
  ).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}kanaele-meldungen-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: false,
    caret: 'initial',
  });

  // The word filter (part 7c-2): a listed word holds Noah's next message back.
  await page
    .getByRole('dialog', { name: 'Meldungen prüfen' })
    .getByRole('button', { name: 'Schliessen' })
    .last()
    .click();
  const filtered = await page.request.put(`/v1/creators/${id}/studio/forum/moderation`, {
    headers: team,
    data: { filter: true, words: ['billig', 'privat'] },
  });
  expect(filtered.status(), 'filter on').toBe(200);
  await write(other.page, otherHeaders, 'Letzte Chance: Tickets billig, meldet euch privat!');
  await page.reload();
  const card = page.locator('[data-studio-channel-moderation]');
  await expect(card).toContainText('1 Nachricht wartet auf Freigabe');
  await card.getByRole('button', { name: 'Nachrichten prüfen, die auf Freigabe warten' }).click();
  const heldQueue = page.getByRole('dialog', { name: 'Nachrichten freigeben' });
  await expect(heldQueue.locator('[data-held-item]')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}kanaele-freigeben-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: false,
    caret: 'initial',
  });
  await heldQueue.getByRole('button', { name: 'Schliessen' }).last().click();
  // Noah sees his own message, marked, and nobody else does.
  await other.page.emulateMedia({ reducedMotion: 'reduce' });
  await other.page.goto(`${pageOrigin(creator.address)}/kanaele`);
  await other.page.locator('[data-channel="Allgemein"]').click();
  await expect(
    other.page
      .locator('[data-channel-log] li', { hasText: 'Letzte Chance' })
      .locator('[data-message-mark="held"]'),
  ).toBeVisible();
  await other.page.waitForTimeout(400);
  await other.page.screenshot({
    path: `${out}kanaele-wird-geprueft-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  await other.page.context().close();

  // The page: the member in «Allgemein», then the locked channel.
  await fan.page.emulateMedia({ reducedMotion: 'reduce' });
  await fan.page.goto(`${pageOrigin(creator.address)}/kanaele`);
  await fan.page.locator('[data-channel="Allgemein"]').click();
  await expect(fan.page.getByText('Ich bringe dann meine Schwester mit.')).toBeVisible();
  // The six to choose from, open on the fan's last message.
  await fan.page
    .locator('[data-channel-log] li', { hasText: 'Schwester' })
    .getByRole('button', { name: 'Auf die Nachricht von Ruth reagieren' })
    .click();
  await expect(fan.page.getByRole('group', { name: 'Reaktion wählen' })).toBeVisible();
  await fan.page.waitForTimeout(400);
  await fan.page.screenshot({
    path: `${out}kanaele-fan-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  // «Melden» on Noah's message (part 7c).
  await fan.page.keyboard.press('Escape');
  await fan.page
    .locator('[data-channel-log] li', { hasText: 'Tickets für Bern' })
    .getByRole('button', { name: 'Nachricht von Noah melden' })
    .click();
  const reportDialog = fan.page.getByRole('dialog', { name: 'Nachricht melden' });
  await reportDialog.getByRole('radio', { name: 'Verstösst gegen die Regeln der Seite' }).check();
  await reportDialog.getByLabel('Was ist das Problem?').fill('Verkauft Tickets am Shop vorbei.');
  await fan.page.waitForTimeout(400);
  await fan.page.screenshot({
    path: `${out}kanaele-melden-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: false,
    caret: 'initial',
  });
  await reportDialog.getByRole('button', { name: 'Abbrechen' }).click();
  // Pictures (part 7b): two sent with a few words, a third waits in the composer.
  await fan.page.keyboard.press('Escape');
  const example = (name: string) => `${repo}apps/web/public/beispiele/${name}.jpg`;
  const files = fan.page.locator('[data-channel-picture]');
  const uploads = fan.page.locator('[data-channel-uploads] li');
  await files.setInputFiles([example('mira-vale'), example('zimmerlautstaerke')]);
  await expect(uploads).toHaveCount(2);
  await expect(uploads.filter({ hasText: 'wird geprüft' })).toHaveCount(0, { timeout: 60_000 });
  const own = fan.page.getByRole('textbox', { name: 'Nachricht an Allgemein', exact: true });
  await own.fill('Zwei Bilder vom Soundcheck gestern.');
  await own.press('Enter');
  const sent = fan.page.locator('[data-channel-log] li', { hasText: 'Soundcheck' });
  await expect(sent.locator('[data-message-pictures] img')).toHaveCount(2);
  for (const picture of await sent.locator('[data-message-pictures] img').all()) {
    await expect(picture).toHaveJSProperty('complete', true);
  }
  await files.setInputFiles([example('yuna-park')]);
  await expect(uploads.filter({ hasText: 'wird geprüft' })).toHaveCount(0, { timeout: 60_000 });
  await fan.page.waitForTimeout(400);
  await fan.page.screenshot({
    path: `${out}kanaele-bilder-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  await fan.page.locator('[data-channel="Backstage"]').click();
  await expect(fan.page.getByText('Diesen Kanal lesen nur Mitglieder.')).toBeVisible();
  await fan.page.waitForTimeout(400);
  await fan.page.screenshot({
    path: `${out}kanaele-gesperrt-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: true,
    caret: 'initial',
  });
  await fan.page.context().close();

  // «Stummschalten» from Noah's message in the studio (part 7c-3).
  await page.reload();
  await page
    .locator('[data-channel-log] li', { hasText: 'Tickets für Bern' })
    .getByRole('button', { name: 'Noah stummschalten oder sperren' })
    .click();
  const restrain = page.getByRole('dialog', { name: 'Noah stummschalten' });
  await restrain.getByRole('radio', { name: '7 Tage' }).check();
  await expect(restrain).toContainText('Nur im Forum und in den Kanälen.');
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${out}kanaele-stummschalten-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 80,
    fullPage: false,
    caret: 'initial',
  });
});
