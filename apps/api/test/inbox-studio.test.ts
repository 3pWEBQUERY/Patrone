import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Secret, TOTP } from 'otpauth';
import { loadApiConfig } from '@aera/config';
import {
  answerConversation,
  createPrismaClient,
  databaseFromClient,
  findOrder,
  saveInboxSettings,
  writeAsFan,
  type Database,
  type PrismaClient,
  type TenantDb,
  type WantedPrice,
} from '@aera/db';
import {
  createTestDatabase,
  payOpenTestOrder,
  payTestMembership,
  type TestDatabase,
} from '@aera/db/testing';
import {
  decodeInboxChanged,
  INBOX_EVENTS_CHANNEL,
  type InboxChanged,
} from '@aera/email/inbox-events';
import { createMemoryProvider } from '@aera/payments/testing';
import { CONVERSATIONS_PAGE } from '../src/inbox.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The inbox as the page's team uses it (section 24): the conversations and
 * their filters, a conversation, the answer with a free or paid attachment,
 * the settings, the team member's own e-mails, templates and blocking a fan.
 * Paying a message is done as the webhook's worker does it.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TIMING = { delayDays: 7, newCreatorDays: 7 };

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
const clock = new Date('2026-12-12T12:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {
      rateLimitPerMinute: 5000,
      checkout: {
        ...loadApiConfig().checkout,
        publishableKey: 'pk_test_memory',
        expiryMinutes: 60,
        perIpPerHour: 100,
      },
    },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      provider: createMemoryProvider(),
      now: () => clock,
    },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let addresses = 0;
const nextAddress = () => {
  addresses += 1;
  return `198.52.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

const chf = (amount: number): WantedPrice => ({
  currency: 'CHF',
  interval: null,
  kind: 'fixed',
  amount,
  suggestedAmount: null,
  converted: false,
});
const price = (currency: string, amount: number, converted = false) => ({
  currency,
  amount,
  suggestedAmount: null,
  converted,
});

interface Page {
  creatorId: string;
  slug: string;
  tenant: TenantDb;
  ownerId: string;
  ownerEmail: string;
  team: Identity;
  /** `/v1/creators/:creatorId/inbox` */
  inbox: string;
}

/** A live page with its inbox on, and its team signed in. */
async function page(
  options: {
    writers?: 'paid_all' | 'members_free' | 'members_only';
    live?: boolean;
    inbox?: boolean;
    minor?: boolean;
  } = {},
): Promise<Page> {
  const ownerEmail = `${unique('inhaberin')}@example.test`;
  const owner = await client.user.create({
    data: {
      email: ownerEmail,
      birthDate: new Date(options.minor === true ? '2010-06-15' : '1990-04-02'),
    },
  });
  const slug = unique('seite');
  const creator = await client.creator.create({
    data: {
      slug,
      types: ['music'],
      areasOn: options.inbox === false ? [] : ['inbox'],
      areasOff: options.inbox === false ? ['inbox'] : [],
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: {
      creatorId,
      name: 'Mara Lindqvist',
      publishedAt: options.live === false ? null : at(-DAY),
    },
  });
  if (options.writers !== undefined) {
    await saveInboxSettings(tenant, {
      writers: options.writers,
      deadlineHours: 48,
      prices: [chf(650)],
      at: at(-DAY),
    });
  }
  return {
    creatorId,
    slug,
    tenant,
    ownerId: owner.id,
    ownerEmail,
    team: await signIn(test, ownerEmail, { remoteAddress: nextAddress() }),
    inbox: `/v1/creators/${creatorId}/inbox`,
  };
}

type Fan = Identity & { userId: string; email: string };

async function fan(): Promise<Fan> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id, email };
}

/** A fan with an account that never signs in. */
async function quietFan(): Promise<string> {
  const user = await client.user.create({ data: { email: `${unique('still')}@example.test` } });
  return user.id;
}

function send(
  who: Identity,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  return test.app.inject(as(who, { method, url, ...(payload === undefined ? {} : { payload }) }));
}

async function ok<T>(who: Identity, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
}

async function refused(
  response: Awaited<ReturnType<typeof send>>,
  status: number,
  code?: string,
): Promise<void> {
  expect(response.statusCode, response.body).toBe(status);
  if (code !== undefined) expect(response.json()).toMatchObject({ error: { code } });
}

/** An upload of the page: a picture, ready unless said otherwise. */
async function upload(
  p: Page,
  options: { status?: 'ready' | 'processing'; purpose?: 'image' | 'file' } = {},
) {
  const purpose = options.purpose ?? 'image';
  const status = options.status ?? 'ready';
  const type = purpose === 'image' ? 'image/jpeg' : 'application/zip';
  return p.tenant.media.create({
    data: {
      creatorId: p.creatorId,
      uploadedBy: p.ownerId,
      purpose,
      status,
      fileName: purpose === 'image' ? 'Probe.jpg' : 'Probe.zip',
      declaredType: type,
      contentType: type,
      byteSize: 4096n,
      variants: status === 'ready' ? [{ name: 'original', contentType: type, byteSize: 4096 }] : [],
      createdAt: at(-2 * DAY),
      uploadExpiresAt: at(-2 * DAY + HOUR),
      ...(status === 'ready' ? { processedAt: at(-2 * DAY + 2 * HOUR) } : {}),
    },
  });
}

/** The fan pays for a message, as the webhook's worker books it. */
async function paidMessage(p: Page, f: Fan, text: string, paidAt: Date) {
  const response = await test.app.inject(
    as(f, {
      method: 'POST',
      url: `/v1/creators/${p.creatorId}/checkout`,
      payload: {
        kind: 'message',
        text,
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: `${test.config.webOrigin}/${p.slug}`,
      },
      remoteAddress: nextAddress(),
    }),
  );
  expect(response.statusCode, response.body).toBe(201);
  const order = await findOrder(p.tenant, response.json<{ orderId: string }>().orderId);
  if (order === null) throw new Error('no order');
  await payOpenTestOrder(p.tenant, order, paidAt);
  const message = await client.message.findFirstOrThrow({
    where: { creatorId: p.creatorId, orderId: order.id },
  });
  return { orderId: order.id, messageId: message.id, conversationId: message.conversationId };
}

/** Listens to what the API says about conversations. */
async function hearing() {
  const subscriber = test.redis.duplicate();
  const heard: InboxChanged[] = [];
  subscriber.on('message', (_channel: string, raw: string) => {
    const event = decodeInboxChanged(raw);
    if (event !== null) heard.push(event);
  });
  await subscriber.subscribe(INBOX_EVENTS_CHANNEL);
  return { heard, stop: () => subscriber.quit() };
}

async function until(check: () => boolean): Promise<void> {
  for (let tries = 0; tries < 50 && !check(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

interface Entry {
  id: string;
  fanId: string;
  fanEmail: string | null;
  fanName: string | null;
  blocked: boolean;
  lastAuthor: string;
  unread: boolean;
  preview: { author: string; body: string | null; paid: boolean } | null;
  hasPaid: boolean;
  openDeadlines: string[];
  openPaid: { deadlineAt: string; amount: number; currency: string }[];
}

interface InboxList {
  conversations: Entry[];
  next: string | null;
  open: { count: number; nextDeadline: string | null };
}

const list = (p: Page, query = '') => ok<InboxList>(p.team, 'GET', `${p.inbox}${query}`);

interface MessageView {
  id: string;
  author: string;
  body: string | null;
  paid: { amount: number; state: string } | null;
  attachment: {
    id: string;
    purpose: string;
    paid: boolean;
    prices: { currency: string; amount: number }[];
    open: boolean;
    mediaId: string | null;
  } | null;
}

interface TeamConversation {
  conversation: { id: string; fanId: string; fanEmail: string | null; blocked: boolean };
  messages: MessageView[];
  before: string | null;
  canAnswer: boolean;
  fan: {
    member: { tier: { name: string | null }; status: string; note: string | null } | null;
    revenue: { currency: string; amount: number };
    purchases: number;
    messages: number;
  };
}

const answer = (p: Page, conversationId: string, payload: object) =>
  send(p.team, 'POST', `${p.inbox}/conversations/${conversationId}/messages`, payload);

describe('the team’s conversations (D-4, F-73 point 7)', () => {
  it('lists them newest first, with the filters and the open paid messages', async () => {
    const p = await page({ writers: 'members_free' });
    const free = await fan();
    const paying = await fan();
    const hurried = await fan();
    const answered = await fan();

    const asked = await writeAsFan(p.tenant, {
      fanId: answered.userId,
      body: 'Wann kommt das Album?',
      at: at(-5 * HOUR),
    });
    await answerConversation(p.tenant, {
      conversationId: asked.conversationId,
      senderId: p.ownerId,
      body: 'Im Frühling!',
      at: at(-4 * HOUR),
      attachment: null,
      timing: TIMING,
    });
    await writeAsFan(p.tenant, { fanId: free.userId, body: 'Hallo Mara', at: at(-3 * HOUR) });
    await paidMessage(p, paying, 'Eine bezahlte Frage', at(-2 * HOUR));
    // A shorter deadline counts for messages paid after it.
    await saveInboxSettings(p.tenant, {
      writers: 'members_free',
      deadlineHours: 24,
      prices: [chf(650)],
      at: at(-90 * MINUTE),
    });
    await paidMessage(p, hurried, 'Noch eine Frage', at(-HOUR));

    const all = await list(p);
    expect(all.conversations.map((entry) => entry.fanEmail)).toEqual([
      hurried.email,
      paying.email,
      free.email,
      answered.email,
    ]);
    expect(all.conversations[0]).toMatchObject({
      fanId: hurried.userId,
      blocked: false,
      lastAuthor: 'fan',
      unread: true,
      hasPaid: true,
      preview: { author: 'fan', body: 'Noch eine Frage', paid: true },
      openDeadlines: [at(23 * HOUR).toISOString()],
      // Images of 16.12.2026: «Bezahlt CHF 6.50» beside the deadline.
      openPaid: [{ deadlineAt: at(23 * HOUR).toISOString(), amount: 650, currency: 'CHF' }],
    });
    expect(all.conversations[3]).toMatchObject({
      lastAuthor: 'creator',
      unread: false,
      hasPaid: false,
      openDeadlines: [],
      openPaid: [],
    });
    expect(all.open).toEqual({ count: 2, nextDeadline: at(23 * HOUR).toISOString() });
    expect(all.next).toBeNull();

    const emails = async (filter: string) =>
      (await list(p, `?filter=${filter}`)).conversations.map((entry) => entry.fanEmail);
    expect(await emails('paid')).toEqual([hurried.email, paying.email]);
    expect(await emails('unanswered')).toEqual([hurried.email, paying.email, free.email]);
    expect(await emails('expiring')).toEqual([hurried.email]);
    await refused(await send(p.team, 'GET', `${p.inbox}?filter=spam`), 400);

    // The studio's start shows the task (template: «N bezahlte Nachrichten beantworten»).
    const studio = await ok<{ inbox: { open: number; nextDeadline: string | null } }>(
      p.team,
      'GET',
      `/v1/creators/${p.creatorId}/studio`,
    );
    expect(studio.inbox).toEqual({ open: 2, nextDeadline: at(23 * HOUR).toISOString() });
  });

  it('pages through many conversations', async () => {
    const p = await page();
    for (let index = 0; index <= CONVERSATIONS_PAGE; index += 1) {
      await writeAsFan(p.tenant, {
        fanId: await quietFan(),
        body: `Nachricht ${index}`,
        at: at(-(index + 1) * MINUTE),
      });
    }
    const first = await list(p);
    expect(first.conversations).toHaveLength(CONVERSATIONS_PAGE);
    expect(first.next).not.toBeNull();
    const second = await list(p, `?cursor=${first.next ?? ''}`);
    expect(second.conversations.map((entry) => entry.preview?.body)).toEqual([
      `Nachricht ${CONVERSATIONS_PAGE}`,
    ]);
    expect(second.next).toBeNull();
    await refused(await send(p.team, 'GET', `${p.inbox}?cursor=kaputt`), 400, 'cursor_invalid');
  });

  it('is the team’s only: fans and other teams find no inbox, the signed-out sign in', async () => {
    const p = await page();
    const other = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    for (const who of [f, other.team]) {
      await refused(await send(who, 'GET', p.inbox), 404, 'not_found');
      await refused(
        await send(who, 'GET', `${p.inbox}/conversations/${written.conversationId}`),
        404,
      );
      await refused(await send(who, 'GET', `${p.inbox}/settings`), 404);
    }
    await refused(await send(ANONYMOUS, 'GET', p.inbox), 401);
    // A conversation of another page is not there for this team.
    await refused(
      await send(other.team, 'GET', `${other.inbox}/conversations/${written.conversationId}`),
      404,
    );
    await refused(await send(p.team, 'GET', `${p.inbox}/conversations/${randomUUID()}`), 404);
    await refused(await send(p.team, 'GET', `${p.inbox}/conversations/kaputt`), 404);
  });
});

describe('a conversation as the team reads it', () => {
  it('names the fan beside it: the membership with the note, and what they paid', async () => {
    const p = await page({ writers: 'paid_all' });
    const member = await fan();
    const stranger = await fan();
    const basic = await client.tier.create({
      data: { creatorId: p.creatorId, name: 'Studio-Pass', position: 0 },
    });
    const price = await client.price.create({
      data: {
        creatorId: p.creatorId,
        tierId: basic.id,
        amount: 1_200,
        currency: 'CHF',
        interval: 'month',
      },
    });
    await payTestMembership(
      p.tenant,
      { tierId: basic.id, priceId: price.id, userId: member.userId },
      at(-3 * DAY),
    );
    await client.memberNote.create({
      data: {
        creatorId: p.creatorId,
        userId: member.userId,
        text: 'Baut ein Heimstudio.',
        updatedByUserId: p.ownerId,
      },
    });
    const asked = await paidMessage(p, member, 'Kannst du mein Set anschauen?', at(-HOUR));
    const plain = await writeAsFan(p.tenant, {
      fanId: stranger.userId,
      body: 'Hallo Mara',
      at: at(-HOUR),
    });

    const seen = await ok<TeamConversation>(
      p.team,
      'GET',
      `${p.inbox}/conversations/${asked.conversationId}`,
    );
    // CHF 12.00 for the month and CHF 6.50 for the message.
    expect(seen.fan).toMatchObject({
      member: { tier: { name: 'Studio-Pass' }, status: 'active', note: 'Baut ein Heimstudio.' },
      revenue: { currency: 'CHF', amount: 1_850 },
      purchases: 0,
      messages: 1,
    });
    const other = await ok<TeamConversation>(
      p.team,
      'GET',
      `${p.inbox}/conversations/${plain.conversationId}`,
    );
    expect(other.fan).toMatchObject({
      member: null,
      revenue: { currency: 'CHF', amount: 0 },
      purchases: 0,
      messages: 0,
    });
  });

  it('shows every attachment open to the team and marks the conversation read', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const media = await upload(p);
    await answerConversation(p.tenant, {
      conversationId: written.conversationId,
      senderId: p.ownerId,
      body: 'Hier das Bild',
      at: at(-30 * MINUTE),
      attachment: { mediaId: media.id, prices: [chf(1_200)] },
      timing: TIMING,
    });
    await writeAsFan(p.tenant, { fanId: f.userId, body: 'Danke!', at: at(-10 * MINUTE) });

    const url = `${p.inbox}/conversations/${written.conversationId}`;
    // The name the fan chose for comments names them here too (F-46).
    await client.user.update({ where: { id: f.userId }, data: { displayName: 'Lea Brunner' } });
    const seen = await ok<TeamConversation>(p.team, 'GET', url);
    expect(seen.conversation).toMatchObject({
      id: written.conversationId,
      fanId: f.userId,
      fanEmail: f.email,
      fanName: 'Lea Brunner',
      blocked: false,
    });
    const listed = await ok<{ conversations: Entry[] }>(p.team, 'GET', p.inbox);
    expect(listed.conversations[0]).toMatchObject({ fanEmail: f.email, fanName: 'Lea Brunner' });
    expect(seen.canAnswer).toBe(true);
    expect(seen.before).toBeNull();
    expect(seen.messages.map((message) => [message.author, message.body])).toEqual([
      ['fan', 'Hallo'],
      ['creator', 'Hier das Bild'],
      ['fan', 'Danke!'],
    ]);
    expect(seen.messages[1]?.attachment).toMatchObject({
      purpose: 'image',
      paid: true,
      prices: [{ currency: 'CHF', amount: 1_200 }],
      open: true,
      mediaId: media.id,
    });

    expect((await list(p)).conversations[0]?.unread).toBe(true);
    const listening = await hearing();
    try {
      const read = await send(p.team, 'POST', `${url}/read`);
      expect(read.statusCode, read.body).toBe(204);
      await until(() => listening.heard.length > 0);
      expect(listening.heard).toEqual([
        { creatorId: p.creatorId, conversationId: written.conversationId, fanId: f.userId },
      ]);
    } finally {
      await listening.stop();
    }
    expect((await list(p)).conversations[0]?.unread).toBe(false);
    // Read again: nothing changes, nobody is told, no e-mail.
    expect((await send(p.team, 'POST', `${url}/read`)).statusCode).toBe(204);
    expect(test.inboxJobs.notified.filter((job) => job.includes(written.conversationId))).toEqual(
      [],
    );
  });
});

describe('the team’s answer (F-73 points 4 and 6)', () => {
  it('answers the open paid messages, plans the share and tells the fan', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan();
    const paid = await paidMessage(p, f, 'Was ist dein Lieblingslied?', at(-HOUR));
    expect((await list(p)).open.count).toBe(1);

    const listening = await hearing();
    let response;
    try {
      response = await answer(p, paid.conversationId, { text: '  «Nordlicht», klar!  ' });
      expect(response.statusCode, response.body).toBe(201);
      await until(() => listening.heard.length > 0);
      expect(listening.heard).toEqual([
        { creatorId: p.creatorId, conversationId: paid.conversationId, fanId: f.userId },
      ]);
    } finally {
      await listening.stop();
    }
    expect(response.json()).toMatchObject({
      author: 'creator',
      body: '«Nordlicht», klar!',
      attachment: null,
    });
    expect(test.inboxJobs.notified).toContain(`${p.creatorId}/${paid.conversationId}/fan`);

    const message = await client.message.findUniqueOrThrow({ where: { id: paid.messageId } });
    expect(message).toMatchObject({ paidState: 'answered', answeredAt: clock });
    expect(await client.transfer.count({ where: { creatorId: p.creatorId } })).toBe(1);
    const after = await list(p);
    expect(after.open).toEqual({ count: 0, nextDeadline: null });
    expect(after.conversations[0]).toMatchObject({ lastAuthor: 'creator', unread: false });
    const fanSees = await ok<{ messages: MessageView[] }>(f, 'GET', `${p.inbox}/conversation`);
    expect(fanSees.messages.map((m) => m.paid?.state ?? m.author)).toEqual(['answered', 'creator']);

    // The fan's bell shows the answer (F-96 point 2) until they open the conversation.
    type Bell = { unread: number; items: { kind: string; read: boolean; creatorId: string }[] };
    expect(await ok<Bell>(f, 'GET', '/v1/me/bell')).toMatchObject({
      unread: 1,
      items: [{ kind: 'inbox_answer', read: false, creatorId: p.creatorId }],
    });
    expect((await ok<Bell>(p.team, 'GET', '/v1/me/bell')).items).toEqual([]);
    expect((await send(f, 'POST', `${p.inbox}/read`)).statusCode).toBe(204);
    expect(await ok<Bell>(f, 'GET', '/v1/me/bell')).toMatchObject({
      unread: 0,
      items: [{ kind: 'inbox_answer', read: true }],
    });
  });

  it('sends a free or a paid attachment; the fan sees the paid one closed', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const gift = await upload(p);
    const sold = await upload(p, { purpose: 'file' });

    const free = await answer(p, written.conversationId, {
      text: 'Ein Geschenk',
      attachment: { mediaId: gift.id, prices: [] },
    });
    expect(free.statusCode, free.body).toBe(201);
    expect(free.json()).toMatchObject({
      attachment: { purpose: 'image', paid: false, prices: [], open: true, mediaId: gift.id },
    });
    const forSale = await answer(p, written.conversationId, {
      text: 'Die Noten',
      attachment: {
        mediaId: sold.id,
        prices: [price('CHF', 1_500), price('EUR', 1_600, true)],
      },
    });
    expect(forSale.statusCode, forSale.body).toBe(201);
    expect(forSale.json()).toMatchObject({
      attachment: {
        purpose: 'file',
        paid: true,
        prices: [
          { currency: 'CHF', amount: 1_500 },
          { currency: 'EUR', amount: 1_600 },
        ],
        open: true,
      },
    });

    const fanSees = await ok<{ messages: MessageView[] }>(f, 'GET', `${p.inbox}/conversation`);
    expect(
      fanSees.messages.map((m) => m.attachment && [m.attachment.open, m.attachment.mediaId]),
    ).toEqual([null, [true, gift.id], [false, null]]);
  });

  it('refuses an upload that is not ready, shown elsewhere or attached already', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const reply = (mediaId: string) =>
      answer(p, written.conversationId, { text: 'Bitte', attachment: { mediaId, prices: [] } });

    await refused(
      await reply((await upload(p, { status: 'processing' })).id),
      422,
      'attachment_unavailable',
    );
    await refused(await reply(randomUUID()), 422, 'attachment_unavailable');
    await refused(await reply('kaputt'), 422, 'attachment_unavailable');
    const otherPage = await page();
    await refused(await reply((await upload(otherPage)).id), 422, 'attachment_unavailable');

    const inPost = await upload(p);
    const post = await p.tenant.post.create({
      data: { creatorId: p.creatorId, kind: 'image', title: 'Skizze', status: 'draft' },
    });
    await p.tenant.postMedia.create({
      data: {
        creatorId: p.creatorId,
        postId: post.id,
        mediaId: inPost.id,
        position: 0,
        locked: false,
      },
    });
    await refused(await reply(inPost.id), 422, 'attachment_unavailable');

    const once = await upload(p);
    expect((await reply(once.id)).statusCode).toBe(201);
    await refused(await reply(once.id), 409, 'attachment_used');

    // Nor does a product take an attachment's file: it is seen through its message only.
    const file = await upload(p, { purpose: 'file' });
    expect((await reply(file.id)).statusCode).toBe(201);
    const product = await send(p.team, 'POST', `/v1/creators/${p.creatorId}/products`, {
      name: 'Noten',
      description: 'Alle Noten.',
      priceKind: 'fixed',
      prices: [price('CHF', 1_200)],
      fileIds: [file.id],
      licenseKeys: [],
    });
    await refused(product, 422, 'file_unavailable');
  });

  it('sells an attachment only where the page sells, at a price in its currency', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const sell = async (
      prices: object[],
      target: Page = p,
      conversationId = written.conversationId,
    ) =>
      answer(target, conversationId, {
        text: 'Gegen Bezahlung',
        attachment: { mediaId: (await upload(target)).id, prices },
      });
    await refused(await sell([price('EUR', 1_200)]), 422, 'main_price_missing');
    await refused(await sell([price('CHF', 50)]), 422);
    await refused(await sell([price('CHF', 1_200), price('CHF', 1_300)]), 422, 'price_repeated');

    const offline = await page({ live: false });
    const there = await writeAsFan(offline.tenant, { fanId: f.userId, body: 'Hi', at: at(-HOUR) });
    await refused(
      await sell([price('CHF', 1_200)], offline, there.conversationId),
      409,
      'page_draft',
    );
    const freeThere = await answer(offline, there.conversationId, {
      text: 'Das geht',
      attachment: { mediaId: (await upload(offline)).id, prices: [] },
    });
    expect(freeThere.statusCode, freeThere.body).toBe(201);

    await client.pageClosure.create({
      data: {
        creatorId: p.creatorId,
        requestedBy: p.ownerId,
        requestedAt: at(-HOUR),
        messageKind: 'suggested',
        sendAt: at(DAY),
      },
    });
    await refused(await sell([price('CHF', 1_200)]), 409, 'page_closing');
    // Paid messages are still answered while the page runs out.
    expect((await answer(p, written.conversationId, { text: 'Gerne doch' })).statusCode).toBe(201);
  });

  it('answers only while the inbox is on and the page is not locked; checks the text', async () => {
    const off = await page({ inbox: false });
    const f = await fan();
    const there = await writeAsFan(off.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const seen = await ok<TeamConversation>(
      off.team,
      'GET',
      `${off.inbox}/conversations/${there.conversationId}`,
    );
    expect(seen.canAnswer).toBe(false);
    await refused(await answer(off, there.conversationId, { text: 'Hallo' }), 403, 'inbox_closed');

    const p = await page();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    await refused(await answer(p, written.conversationId, { text: 'x' }), 422, 'text_too_short');
    await refused(
      await answer(p, written.conversationId, { text: 'x'.repeat(1_201) }),
      422,
      'text_too_long',
    );
    const moderator = await client.user.create({
      data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
    });
    const locked = await db.moderation.lock({
      target: { type: 'page', creatorId: p.creatorId, id: p.creatorId },
      reason: 'Verstoss gegen die Regeln',
      actorUserId: moderator.id,
      now: at(-1),
    });
    expect(locked.status).toBe('done');
    await refused(await answer(p, written.conversationId, { text: 'Hallo' }), 403, 'inbox_closed');
    expect(await client.message.count({ where: { creatorId: p.creatorId } })).toBe(1);
  });
});

interface Settings {
  open: boolean;
  on: boolean;
  saved: boolean;
  writers: string;
  deadlineHours: number;
  deadlineChoices: number[];
  prices: { currency: string; amount: number; converted: boolean }[];
  mainCurrency: string;
  emails: { paid: boolean; free: boolean };
}

describe('the settings of the inbox (F-73 points 1, 3 and 9)', () => {
  it('shows the start values until saved, then what was saved', async () => {
    const p = await page();
    const url = `${p.inbox}/settings`;
    const start = await ok<Settings>(p.team, 'GET', url);
    expect(start).toEqual({
      open: true,
      on: true,
      saved: false,
      writers: 'paid_all',
      deadlineHours: test.config.paidMessage.defaultDeadlineHours,
      deadlineChoices: [24, 48, 72, 96, 120, 144, 168],
      prices: [
        { currency: 'CHF', amount: test.config.paidMessage.defaultPriceMinor, converted: false },
      ],
      mainCurrency: 'CHF',
      emails: { paid: true, free: true },
    });
    // Reading saves nothing.
    expect(await client.inboxSettings.count({ where: { creatorId: p.creatorId } })).toBe(0);

    const saved = await ok<Settings>(p.team, 'PUT', url, {
      writers: 'members_only',
      deadlineHours: 120,
      prices: [price('CHF', 900), price('USD', 1_000, true)],
    });
    expect(saved).toMatchObject({
      saved: true,
      writers: 'members_only',
      deadlineHours: 120,
      prices: [
        { currency: 'CHF', amount: 900, converted: false },
        { currency: 'USD', amount: 1_000, converted: true },
      ],
    });
    expect(await ok<Settings>(p.team, 'GET', url)).toEqual(saved);

    const put = (payload: object) => send(p.team, 'PUT', url, payload);
    const base = { writers: 'paid_all', deadlineHours: 72, prices: [price('CHF', 500)] };
    await refused(await put({ ...base, deadlineHours: 30 }), 422, 'deadline_invalid');
    await refused(await put({ ...base, deadlineHours: 192 }), 422, 'deadline_invalid');
    await refused(await put({ ...base, prices: [price('EUR', 500)] }), 422, 'main_price_missing');
    await refused(
      await put({ ...base, prices: [{ ...price('CHF', 500), suggestedAmount: 700 }] }),
      422,
    );
    await refused(await put({ ...base, writers: 'everyone' }), 400);
  });

  it('lets a team member choose their own e-mails', async () => {
    const p = await page();
    const emails = await ok<{ paid: boolean; free: boolean }>(p.team, 'PUT', `${p.inbox}/emails`, {
      kind: 'inbox_free',
      email: false,
    });
    expect(emails).toEqual({ paid: true, free: false });
    expect((await ok<Settings>(p.team, 'GET', `${p.inbox}/settings`)).emails).toEqual(emails);
    expect(
      await ok(p.team, 'PUT', `${p.inbox}/emails`, { kind: 'inbox_paid', email: false }),
    ).toEqual({ paid: false, free: false });
    await refused(
      await send(p.team, 'PUT', `${p.inbox}/emails`, { kind: 'new_post', email: false }),
      400,
    );
    const pref = await client.notificationPref.findMany({ where: { creatorId: p.creatorId } });
    expect(pref.map((row) => [row.userId, row.kind, row.email]).sort()).toEqual([
      [p.ownerId, 'inbox_free', false],
      [p.ownerId, 'inbox_paid', false],
    ]);
  });

  it('keeps the inbox closed under 18: nothing to switch on, nothing to save', async () => {
    const p = await page({ minor: true });
    const settings = await ok<Settings>(p.team, 'GET', `${p.inbox}/settings`);
    expect(settings).toMatchObject({ open: false, on: false });
    await refused(
      await send(p.team, 'PUT', `${p.inbox}/settings`, {
        writers: 'paid_all',
        deadlineHours: 72,
        prices: [price('CHF', 500)],
      }),
      403,
      'inbox_closed',
    );
  });
});

interface Template {
  id: string;
  name: string;
  text: string;
  quickSlot: number | null;
}

describe('templates and quick replies (D-4, F-73 point 8)', () => {
  it('saves, changes and deletes templates; a quick reply slot moves', async () => {
    const p = await page();
    const url = `${p.inbox}/templates`;
    expect(await ok(p.team, 'GET', url)).toEqual({ templates: [], max: 20, quickRepliesMax: 3 });

    const thanks = await ok<Template>(p.team, 'POST', url, {
      name: '  Danke  ',
      text: 'Danke für deine Nachricht!\r\nBis bald',
      quickSlot: 1,
    });
    expect(thanks).toMatchObject({
      name: 'Danke',
      text: 'Danke für deine Nachricht!\nBis bald',
      quickSlot: 1,
    });
    const later = await ok<Template>(p.team, 'POST', url, {
      name: 'Später',
      text: 'Ich melde mich später.',
      quickSlot: 1,
    });
    const all = await ok<{ templates: Template[] }>(p.team, 'GET', url);
    expect(all.templates.map((template) => [template.name, template.quickSlot])).toEqual([
      ['Danke', null],
      ['Später', 1],
    ]);

    const changed = await ok<Template>(p.team, 'PUT', `${url}/${thanks.id}`, {
      name: 'Dankeschön',
      text: 'Herzlichen Dank!',
      quickSlot: 2,
    });
    expect(changed).toMatchObject({ id: thanks.id, name: 'Dankeschön', quickSlot: 2 });
    expect((await send(p.team, 'DELETE', `${url}/${later.id}`)).statusCode).toBe(204);
    await refused(await send(p.team, 'DELETE', `${url}/${later.id}`), 404);
    await refused(
      await send(p.team, 'PUT', `${url}/${later.id}`, {
        name: 'X',
        text: 'Hallo',
        quickSlot: null,
      }),
      404,
    );
    await refused(await send(p.team, 'DELETE', `${url}/kaputt`), 404);

    const bad = (payload: object) => send(p.team, 'POST', url, payload);
    await refused(
      await bad({ name: '   ', text: 'Hallo', quickSlot: null }),
      422,
      'template_name_empty',
    );
    await refused(
      await bad({ name: 'x'.repeat(61), text: 'Hallo', quickSlot: null }),
      422,
      'template_name_too_long',
    );
    await refused(
      await bad({ name: 'Kurz', text: 'x', quickSlot: null }),
      422,
      'template_text_too_short',
    );
    await refused(await bad({ name: 'Slot', text: 'Hallo', quickSlot: 4 }), 400);

    // Another page's team sees none of them.
    const other = await page();
    await refused(
      await send(other.team, 'PUT', `${other.inbox}/templates/${thanks.id}`, {
        name: 'Fremd',
        text: 'Hallo',
        quickSlot: null,
      }),
      404,
    );
  });

  it('keeps at most 20 templates', async () => {
    const p = await page();
    const url = `${p.inbox}/templates`;
    for (let index = 0; index < 20; index += 1) {
      const response = await send(p.team, 'POST', url, {
        name: `Vorlage ${index}`,
        text: 'Hallo du',
        quickSlot: null,
      });
      expect(response.statusCode, response.body).toBe(201);
    }
    await refused(
      await send(p.team, 'POST', url, { name: 'Zu viel', text: 'Hallo du', quickSlot: null }),
      409,
      'templates_full',
    );
  });
});

describe('blocking a fan (F-73 point 11)', () => {
  it('stops the fan writing, lets them write again, and tells the open pages', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const terms = async () => (await ok<{ terms: string }>(f, 'GET', `${p.inbox}/terms`)).terms;
    expect(await terms()).toBe('paid');

    const listening = await hearing();
    try {
      const blocked = await send(p.team, 'PUT', `${p.inbox}/blocks/${f.userId}`);
      expect(blocked.statusCode, blocked.body).toBe(204);
      await until(() => listening.heard.length > 0);
      expect(listening.heard).toEqual([
        { creatorId: p.creatorId, conversationId: written.conversationId, fanId: f.userId },
      ]);
    } finally {
      await listening.stop();
    }
    expect(await terms()).toBe('closed');
    expect((await list(p)).conversations[0]).toMatchObject({ fanId: f.userId, blocked: true });
    const seen = await ok<TeamConversation>(
      p.team,
      'GET',
      `${p.inbox}/conversations/${written.conversationId}`,
    );
    expect(seen.conversation.blocked).toBe(true);
    // Blocking twice changes nothing.
    expect((await send(p.team, 'PUT', `${p.inbox}/blocks/${f.userId}`)).statusCode).toBe(204);
    expect(await client.inboxBlock.count({ where: { creatorId: p.creatorId } })).toBe(1);

    expect((await send(p.team, 'DELETE', `${p.inbox}/blocks/${f.userId}`)).statusCode).toBe(204);
    expect(await terms()).toBe('paid');
    expect((await send(p.team, 'DELETE', `${p.inbox}/blocks/${f.userId}`)).statusCode).toBe(204);
  });

  it('blocks only fans who wrote to the page', async () => {
    const p = await page();
    const stranger = await fan();
    await refused(await send(p.team, 'PUT', `${p.inbox}/blocks/${stranger.userId}`), 404);
    await refused(await send(p.team, 'DELETE', `${p.inbox}/blocks/${stranger.userId}`), 404);
    await refused(await send(p.team, 'PUT', `${p.inbox}/blocks/kaputt`), 404);
    await refused(await send(stranger, 'PUT', `${p.inbox}/blocks/${stranger.userId}`), 404);
    expect(await client.inboxBlock.count({ where: { creatorId: p.creatorId } })).toBe(0);
  });
});

describe('reporting a message (F-73 point 11)', () => {
  /** Platform staff with a second factor, as /konto/sicherheit sets it up. */
  async function moderator(): Promise<Identity> {
    const email = `${unique('moderation')}@example.test`;
    await client.user.create({ data: { email, platformRole: 'moderator' } });
    const who = await signIn(test, email, { remoteAddress: nextAddress() });
    const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
    const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
    await ok(who, 'POST', '/v1/auth/totp/confirm', {
      code: totp.generate({ timestamp: clock.getTime() }),
    });
    return who;
  }

  const report = (
    who: Identity,
    p: Page,
    messageId: string,
    description = 'Das ist beleidigend.',
  ) =>
    send(who, 'POST', `${p.inbox}/messages/${messageId}/report`, {
      reason: 'harassment',
      description,
    });

  it('lets the fan and the team report; the moderation sees that message only', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, {
      fanId: f.userId,
      body: 'Eine böse Nachricht',
      at: at(-HOUR),
    });
    const media = await upload(p);
    const answered = await answerConversation(p.tenant, {
      conversationId: written.conversationId,
      senderId: p.ownerId,
      body: 'Ein fragwürdiges Bild',
      at: at(-30 * MINUTE),
      attachment: { mediaId: media.id, prices: [chf(900)] },
      timing: TIMING,
    });
    const answerId = answered.message.id;

    const staff = await moderator();
    const review = `/v1/admin/content/message/${p.creatorId}/${answerId}`;
    await refused(await send(staff, 'GET', review), 404, 'not_found');

    const byFan = await report(f, p, answerId);
    expect(byFan.statusCode, byFan.body).toBe(201);
    expect(byFan.json()).toMatchObject({ id: expect.any(String), dueAt: expect.any(String) });
    await refused(await report(f, p, answerId), 409, 'already_reported');
    const byTeam = await report(p.team, p, written.id, 'Beleidigung im Postfach');
    expect(byTeam.statusCode, byTeam.body).toBe(201);
    const reports = await client.report.findMany({ where: { creatorId: p.creatorId } });
    expect(reports.map((row) => [row.targetType, row.targetId, row.reporterUserId]).sort()).toEqual(
      [
        ['message', answerId, f.userId],
        ['message', written.id, p.ownerId],
      ].sort(),
    );

    const seen = await ok<{
      type: string;
      author: string;
      body: string | null;
      files: { id: string; variants: string[] }[];
      lockedAt: string | null;
    }>(staff, 'GET', review);
    expect(seen).toEqual({
      type: 'message',
      author: 'creator',
      body: 'Ein fragwürdiges Bild',
      createdAt: at(-30 * MINUTE).toISOString(),
      files: [expect.objectContaining({ id: media.id, variants: ['original'] })],
      lockedAt: null,
    });
    // Nothing else of the conversation comes with it.
    expect(JSON.stringify(seen)).not.toContain('Eine böse Nachricht');
    const file = await send(staff, 'GET', `/v1/admin/media/${p.creatorId}/${media.id}/original`);
    expect(file.statusCode, file.body).toBe(302);
    // A message nobody reported stays closed to the moderation.
    const quiet = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Danke', at: at(-MINUTE) });
    await refused(
      await send(staff, 'GET', `/v1/admin/content/message/${p.creatorId}/${quiet.id}`),
      404,
    );
  });

  it('is open to those who read the conversation only, and needs a description', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const stranger = await fan();
    const other = await page();
    await refused(await report(stranger, p, written.id), 404, 'not_found');
    await refused(await report(other.team, p, written.id), 404);
    await refused(await report(other.team, other, written.id), 404);
    await refused(await report(f, p, randomUUID()), 404);
    await refused(await report(f, p, 'kaputt'), 404);
    await refused(await report(ANONYMOUS, p, written.id), 401);
    await refused(await report(f, p, written.id, '   '), 422, 'description_missing');
    await refused(await report(f, p, written.id, 'x'.repeat(2_001)), 422, 'description_too_long');
    expect(await client.report.count({ where: { creatorId: p.creatorId } })).toBe(0);
  });

  it('finds nothing to report once the message is locked', async () => {
    const p = await page();
    const f = await fan();
    const written = await writeAsFan(p.tenant, { fanId: f.userId, body: 'Hallo', at: at(-HOUR) });
    const staffUser = await client.user.create({
      data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
    });
    const locked = await db.moderation.lock({
      target: { type: 'message', creatorId: p.creatorId, id: written.id },
      reason: 'Verstoss gegen die Regeln',
      actorUserId: staffUser.id,
      now: at(-1),
    });
    expect(locked.status).toBe('done');
    await refused(await report(p.team, p, written.id), 404);
  });
});

describe('the fan’s library and purchases', () => {
  interface Library {
    creators: {
      creatorId: string;
      posts: unknown[];
      products: unknown[];
      memberships: unknown[];
      attachments: {
        id: string;
        purpose: string;
        fileName: string;
        byteSize: number;
        mediaId: string;
        since: string;
      }[];
    }[];
  }
  interface Orders {
    orders: { id: string; kind: string; title: string | null; amount: number }[];
  }

  it('holds a bought attachment, lists paid messages and attachments, and drops what was locked', async () => {
    const p = await page({ writers: 'paid_all' });
    const f = await fan();
    const paid = await paidMessage(p, f, 'Hast du die Noten?', at(-3 * HOUR));
    const gift = await upload(p);
    const sheet = await upload(p, { purpose: 'file' });
    const free = await answerConversation(p.tenant, {
      conversationId: paid.conversationId,
      senderId: p.ownerId,
      body: 'Ein Bild als Geschenk',
      at: at(-2 * HOUR),
      attachment: { mediaId: gift.id, prices: [] },
      timing: TIMING,
    });
    const sold = await answerConversation(p.tenant, {
      conversationId: paid.conversationId,
      senderId: p.ownerId,
      body: 'Die Noten',
      at: at(-2 * HOUR + MINUTE),
      attachment: { mediaId: sheet.id, prices: [chf(1_500)] },
      timing: TIMING,
    });
    const attachmentId = sold.message.attachment?.id ?? '';

    // Nothing bought yet: the paid message is a purchase, the library holds nothing.
    expect((await ok<Library>(f, 'GET', '/v1/me/library')).creators).toEqual([]);
    const opened = await test.app.inject(
      as(f, {
        method: 'POST',
        url: `/v1/creators/${p.creatorId}/checkout`,
        payload: {
          kind: 'attachment',
          attachmentId,
          currency: 'CHF',
          locale: 'de-CH',
          returnUrl: `${test.config.webOrigin}/konto/postfach`,
        },
        remoteAddress: nextAddress(),
      }),
    );
    expect(opened.statusCode, opened.body).toBe(201);
    const order = await findOrder(p.tenant, opened.json<{ orderId: string }>().orderId);
    if (order === null) throw new Error('no order');
    await payOpenTestOrder(p.tenant, order, at(-HOUR));

    const library = await ok<Library>(f, 'GET', '/v1/me/library');
    expect(library.creators).toEqual([
      expect.objectContaining({
        creatorId: p.creatorId,
        memberships: [],
        posts: [],
        products: [],
        // The free picture stays in the conversation; only what was bought is held.
        attachments: [
          {
            id: attachmentId,
            purpose: 'file',
            fileName: 'Probe.zip',
            byteSize: 4096,
            mediaId: sheet.id,
            since: at(-HOUR).toISOString(),
          },
        ],
      }),
    ]);
    expect(free.message.attachment?.paid).toBe(false);

    const purchases = await ok<Orders>(f, 'GET', '/v1/me/orders');
    expect(purchases.orders).toEqual([
      expect.objectContaining({ id: order.id, kind: 'attachment', title: null, amount: 1_500 }),
      expect.objectContaining({ id: paid.orderId, kind: 'message', title: null, amount: 650 }),
    ]);
    // Someone else holds and bought none of it.
    const other = await fan();
    expect((await ok<Library>(other, 'GET', '/v1/me/library')).creators).toEqual([]);
    expect((await ok<Orders>(other, 'GET', '/v1/me/orders')).orders).toEqual([]);

    // The moderation locks the answer: its attachment leaves the library, the purchase stays.
    const staff = await client.user.create({
      data: { email: `${unique('moderation')}@example.test`, platformRole: 'moderator' },
    });
    const locked = await db.moderation.lock({
      target: { type: 'message', creatorId: p.creatorId, id: sold.message.id },
      reason: 'Fremdes Werk.',
      actorUserId: staff.id,
      now: at(-MINUTE),
      requestId: unique('req'),
    });
    expect(locked.status).toBe('done');
    expect((await ok<Library>(f, 'GET', '/v1/me/library')).creators).toEqual([]);
    expect((await ok<Orders>(f, 'GET', '/v1/me/orders')).orders.map((o) => o.kind)).toEqual([
      'attachment',
      'message',
    ]);
  });
});

describe('the support refunds a paid message (F-73, section 22)', () => {
  /** An admin with a second factor, as /konto/sicherheit sets it up. */
  async function admin(): Promise<Identity> {
    const email = `${unique('admin')}@example.test`;
    await client.user.create({ data: { email, platformRole: 'admin' } });
    const who = await signIn(test, email, { remoteAddress: nextAddress() });
    const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
    const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
    await ok(who, 'POST', '/v1/auth/totp/confirm', {
      code: totp.generate({ timestamp: clock.getTime() }),
    });
    return who;
  }

  it('refunds an unanswered message only in full, an answered one also in part', async () => {
    const p = await page({ writers: 'paid_all' });
    const f = await fan();
    const staff = await admin();
    const refundsOf = async (orderId: string) => {
      const order = await findOrder(p.tenant, orderId);
      return `/v1/admin/creators/${p.creatorId}/payments/${order?.paymentId ?? ''}/refunds`;
    };
    const refund = (amount: number) => ({
      amount,
      reason: 'Anfrage an den Support',
      requestKey: randomUUID(),
    });

    const open = await paidMessage(p, f, 'Noch offen?', at(-3 * HOUR));
    const openUrl = await refundsOf(open.orderId);
    // A part would leave money that was never the creator's: refused, nothing stored.
    await refused(await send(staff, 'POST', openUrl, refund(100)), 422, 'unanswered_in_full');
    expect(await p.tenant.refund.count()).toBe(0);
    const whole = await send(staff, 'POST', openUrl, refund(650));
    expect(whole.statusCode, whole.body).toBe(201);

    // Once answered, a part goes back as with a purchase.
    const asked = await paidMessage(p, f, 'Und diese?', at(-2 * HOUR));
    await answer(p, asked.conversationId, { text: 'Hier die Antwort.' });
    const part = await send(staff, 'POST', await refundsOf(asked.orderId), refund(100));
    expect(part.statusCode, part.body).toBe(201);
    expect(part.json<{ payment: { refundable: number } }>().payment.refundable).toBe(550);
  });
});
