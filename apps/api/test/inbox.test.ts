import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { WebSocket } from 'ws';
import { loadApiConfig } from '@aera/config';
import {
  answerConversation,
  blockFan,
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
import { createTestDatabase, payOpenTestOrder, type TestDatabase } from '@aera/db/testing';
import {
  decodeInboxChanged,
  encodeInboxChanged,
  INBOX_EVENTS_CHANNEL,
  type InboxChanged,
} from '@aera/email/inbox-events';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { CLOSE_TOO_MANY, MAX_INBOX_SOCKETS } from '../src/routes/inbox-live.js';
import { CONVERSATIONS_PAGE, MESSAGES_PAGE } from '../src/inbox.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The inbox as a fan uses it (section 24): what writing costs, the fan's
 * conversation with a page, a free message, the read mark, the fan's
 * conversations, the sockets, and the checkout of a paid message or
 * attachment. Paying is done as the webhook's worker does it.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TIMING = { delayDays: 7, newCreatorDays: 7 };

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let test: TestApp;
/** The same platform with a short heartbeat and lifetime of its sockets. */
let quick: TestApp;
const clock = new Date('2026-12-12T12:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  provider = createMemoryProvider();
  const settings = { rateLimitPerMinute: 5000 };
  test = await createTestApp(
    {
      ...settings,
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
      provider,
      now: () => clock,
    },
  );
  quick = await createTestApp(settings, {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
    now: () => clock,
    inboxRecheckMs: 100,
    inboxLifetimeMs: 1_500,
  });
  await Promise.all([test.app.ready(), quick.app.ready()]);
});

afterAll(async () => {
  await test.close();
  await quick.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let addresses = 0;
const nextAddress = () => {
  addresses += 1;
  return `198.51.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

const chf = (amount: number): WantedPrice => ({
  currency: 'CHF',
  interval: null,
  kind: 'fixed',
  amount,
  suggestedAmount: null,
  converted: false,
});

interface Page {
  creatorId: string;
  slug: string;
  tenant: TenantDb;
  ownerId: string;
  ownerEmail: string;
  tierId: string;
  inbox: string;
}

/** A live page with its inbox open and a paid tier. */
async function page(
  options: {
    writers?: 'paid_all' | 'members_free' | 'members_only';
    live?: boolean;
    inbox?: boolean;
    name?: string;
  } = {},
): Promise<Page> {
  const ownerEmail = `${unique('inhaberin')}@example.test`;
  const owner = await client.user.create({ data: { email: ownerEmail } });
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
      name: options.name ?? 'Mara Lindqvist',
      publishedAt: options.live === false ? null : at(-DAY),
    },
  });
  const tier = await tenant.tier.create({
    data: { creatorId, kind: 'paid', name: 'Gold', position: 1 },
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
    tierId: tier.id,
    inbox: `/v1/creators/${creatorId}/inbox`,
  };
}

type Fan = Identity & { userId: string; email: string };

/** A signed-in fan; a member of the pages given. */
async function fan(...memberOf: Page[]): Promise<Fan> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  for (const p of memberOf) {
    await client.entitlement.create({
      data: {
        userId: user.id,
        creatorId: p.creatorId,
        resourceType: 'tier',
        resourceId: p.tierId,
        // A paid membership: only those are members of the inbox (D-1).
        sourceType: 'gift',
        sourceId: randomUUID(),
        startsAt: at(-HOUR),
      },
    });
  }
  return { ...who, userId: user.id, email };
}

const team = (p: Page) => signIn(test, p.ownerEmail, { remoteAddress: nextAddress() });

function send(
  who: Identity,
  method: 'GET' | 'POST',
  url: string,
  payload?: object,
  app: TestApp = test,
) {
  return app.app.inject(as(who, { method, url, ...(payload === undefined ? {} : { payload }) }));
}

/** A picture of the page, ready to send. */
async function picture(p: Page) {
  return p.tenant.media.create({
    data: {
      creatorId: p.creatorId,
      uploadedBy: p.ownerId,
      purpose: 'image',
      status: 'ready',
      fileName: 'Probe.jpg',
      declaredType: 'image/jpeg',
      contentType: 'image/jpeg',
      byteSize: 4096n,
      variants: [
        { name: 'original', contentType: 'image/jpeg', byteSize: 4096 },
        { name: 'w480', contentType: 'image/webp', byteSize: 1024 },
      ],
      createdAt: at(-2 * DAY),
      uploadExpiresAt: at(-2 * DAY + HOUR),
      processedAt: at(-2 * DAY + 2 * HOUR),
    },
  });
}

/** Platform staff lock a message (A-4). */
async function lockMessage(p: Page, messageId: string) {
  const moderator = await client.user.create({
    data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
  });
  const result = await db.moderation.lock({
    target: { type: 'message', creatorId: p.creatorId, id: messageId },
    reason: 'Verstoss gegen die Regeln',
    actorUserId: moderator.id,
    now: at(-1),
  });
  expect(result.status).toBe('done');
}

/** The page runs out (F-13): from now on, only its paying members see it. */
async function runOut(p: Page) {
  await client.pageClosure.create({
    data: {
      creatorId: p.creatorId,
      requestedBy: p.ownerId,
      requestedAt: at(-HOUR),
      messageKind: 'suggested',
      sendAt: at(DAY),
    },
  });
}

/** The fan writes, the team answers with a picture, for CHF 12 or free. */
async function answered(p: Page, f: Fan, options: { price?: number | null } = {}) {
  const written = await writeAsFan(p.tenant, {
    fanId: f.userId,
    body: 'Hallo Mara',
    at: at(-2 * MINUTE),
  });
  const media = await picture(p);
  const price = options.price === undefined ? 1_200 : options.price;
  const answer = await answerConversation(p.tenant, {
    conversationId: written.conversationId,
    senderId: p.ownerId,
    body: 'Hier ist das Bild',
    at: at(-MINUTE),
    attachment: { mediaId: media.id, prices: price === null ? [] : [chf(price)] },
    timing: TIMING,
  });
  const attachmentId = answer.message.attachment?.id;
  if (attachmentId === undefined) throw new Error('no attachment');
  return {
    conversationId: written.conversationId,
    fanMessageId: written.id,
    answerId: answer.message.id,
    attachmentId,
    mediaId: media.id,
  };
}

interface MessageView {
  id: string;
  author: string;
  body: string | null;
  locked: boolean;
  senderDeleted: boolean;
  paid: { amount: number; currency: string; state: string } | null;
  attachment: { id: string; paid: boolean; open: boolean; mediaId: string | null } | null;
}

interface ConversationView {
  conversation: { id: string; lastMessageAt: string } | null;
  messages: MessageView[];
  before: string | null;
  unpaid: { orderId: string; body: string | null; amount: number; currency: string }[];
}

async function conversationOf(who: Identity, p: Page, before?: string) {
  const url = `${p.inbox}/conversation${before === undefined ? '' : `?before=${before}`}`;
  const response = await send(who, 'GET', url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ConversationView>();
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

function checkout(who: Identity, p: Page, payload: Record<string, unknown>) {
  return test.app.inject(
    as(who, {
      method: 'POST',
      url: `/v1/creators/${p.creatorId}/checkout`,
      payload: {
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: `${test.config.webOrigin}/${p.slug}`,
        ...payload,
      },
      remoteAddress: nextAddress(),
    }),
  );
}

describe('what writing to a page costs (D-1)', () => {
  const terms = async (who: Identity, p: Page) => {
    const response = await send(who, 'GET', `${p.inbox}/terms`);
    return { status: response.statusCode, body: response.json<Record<string, unknown>>() };
  };

  it('asks the starting price of the platform until the page saves its own, and saves nothing', async () => {
    const p = await page();
    const paid = test.config.paidMessage;
    expect(await terms(await fan(p), p)).toEqual({
      status: 200,
      body: {
        terms: 'paid',
        prices: [{ currency: 'CHF', amount: paid.defaultPriceMinor }],
        deadlineHours: paid.defaultDeadlineHours,
      },
    });
    expect(await terms(ANONYMOUS, p)).toMatchObject({ status: 200, body: { terms: 'paid' } });
    expect(await client.inboxSettings.count({ where: { creatorId: p.creatorId } })).toBe(0);
  });

  it('is free for members where the page says so, and paid for anyone else', async () => {
    const p = await page({ writers: 'members_free' });
    expect(await terms(await fan(p), p)).toEqual({
      status: 200,
      body: { terms: 'free', prices: [], deadlineHours: null },
    });
    expect(await terms(await fan(), p)).toEqual({
      status: 200,
      body: { terms: 'paid', prices: [{ currency: 'CHF', amount: 650 }], deadlineHours: 48 },
    });
  });

  it('is closed to those who may not write: non-members, the blocked, the team, an inbox turned off', async () => {
    const only = await page({ writers: 'members_only' });
    expect((await terms(await fan(), only)).body).toMatchObject({ terms: 'closed', prices: [] });
    expect((await terms(await fan(only), only)).body).toMatchObject({ terms: 'free' });

    const p = await page({ writers: 'paid_all' });
    const blocked = await fan();
    await blockFan(p.tenant, { userId: blocked.userId, blockedBy: p.ownerId, at: at(-MINUTE) });
    expect((await terms(blocked, p)).body).toMatchObject({ terms: 'closed' });
    expect((await terms(await team(p), p)).body).toMatchObject({ terms: 'closed' });

    const off = await page({ inbox: false });
    expect((await terms(await fan(off), off)).body).toMatchObject({ terms: 'closed' });
  });

  it('sells no message on a page that runs out; members still write for free (F-13)', async () => {
    const free = await page({ writers: 'members_free' });
    const member = await fan(free);
    await runOut(free);
    expect((await terms(member, free)).body).toMatchObject({ terms: 'free' });
    // Anyone else no longer finds the page.
    expect((await terms(await fan(), free)).status).toBe(404);

    const paid = await page({ writers: 'paid_all' });
    const buyer = await fan(paid);
    await runOut(paid);
    expect((await terms(buyer, paid)).body).toMatchObject({ terms: 'closed', prices: [] });
  });

  it('knows no page that is not live, and no creator that does not exist', async () => {
    const draft = await page({ live: false });
    expect((await terms(await fan(), draft)).status).toBe(404);
    const response = await send(ANONYMOUS, 'GET', '/v1/creators/keine-id/inbox/terms');
    expect(response.statusCode).toBe(404);
  });
});

describe('the fan’s conversation with a page', () => {
  it('is empty before the first message, and asks to sign in', async () => {
    const p = await page({ writers: 'members_free' });
    expect(await conversationOf(await fan(p), p)).toEqual({
      conversation: null,
      messages: [],
      before: null,
      unpaid: [],
    });
    expect((await send(ANONYMOUS, 'GET', `${p.inbox}/conversation`)).statusCode).toBe(401);
    const draft = await page({ live: false });
    expect((await send(await fan(), 'GET', `${draft.inbox}/conversation`)).statusCode).toBe(404);
  });

  it('shows the answer with its picture closed until it is bought, then open', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const scene = await answered(p, f);
    const before = await conversationOf(f, p);
    expect(before.conversation?.id).toBe(scene.conversationId);
    expect(before.messages.map((message) => [message.author, message.body])).toEqual([
      ['fan', 'Hallo Mara'],
      ['creator', 'Hier ist das Bild'],
    ]);
    expect(before.messages[1]?.attachment).toMatchObject({
      id: scene.attachmentId,
      paid: true,
      open: false,
      mediaId: null,
    });
    expect(JSON.stringify(before)).not.toContain(scene.mediaId);

    const opened = await checkout(f, p, { kind: 'attachment', attachmentId: scene.attachmentId });
    expect(opened.statusCode, opened.body).toBe(201);
    const { orderId, amount } = opened.json<{ orderId: string; amount: number }>();
    expect(amount).toBe(1_200);
    const order = await findOrder(p.tenant, orderId);
    if (order === null) throw new Error('no order');
    await payOpenTestOrder(p.tenant, order, at(-MINUTE));
    const after = await conversationOf(f, p);
    expect(after.messages[1]?.attachment).toMatchObject({
      id: scene.attachmentId,
      open: true,
      mediaId: scene.mediaId,
    });
  });

  it('opens a free picture to the fan of the conversation at once', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const scene = await answered(p, f, { price: null });
    const shown = await conversationOf(f, p);
    expect(shown.messages[1]?.attachment).toMatchObject({
      paid: false,
      open: true,
      mediaId: scene.mediaId,
    });
  });

  it('keeps the text and picture of a locked message back', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const scene = await answered(p, f, { price: null });
    await lockMessage(p, scene.answerId);
    const shown = await conversationOf(f, p);
    expect(shown.messages[1]).toMatchObject({
      id: scene.answerId,
      locked: true,
      body: null,
      attachment: null,
    });
    expect(JSON.stringify(shown)).not.toContain('Hier ist das Bild');
    expect(JSON.stringify(shown)).not.toContain(scene.mediaId);
  });

  it('pages back through older messages', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const total = MESSAGES_PAGE + 2;
    for (let i = 0; i < total; i += 1) {
      await writeAsFan(p.tenant, { fanId: f.userId, body: `Nachricht ${i}`, at: at(i * 1000) });
    }
    const first = await conversationOf(f, p);
    expect(first.messages).toHaveLength(MESSAGES_PAGE);
    expect(first.messages.at(-1)?.body).toBe(`Nachricht ${total - 1}`);
    expect(first.before).not.toBeNull();
    const second = await conversationOf(f, p, first.before ?? '');
    expect(second.messages.map((message) => message.body)).toEqual(['Nachricht 0', 'Nachricht 1']);
    expect(second.before).toBeNull();
    const bad = await send(f, 'GET', `${p.inbox}/conversation?before=kaputt`);
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);
    expect(bad.statusCode).toBeLessThan(500);
  });

  it('is the fan’s own: another fan sees none of it', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    await answered(p, f);
    const other = await conversationOf(await fan(p), p);
    expect(other).toEqual({ conversation: null, messages: [], before: null, unpaid: [] });
  });
});

describe('a free message (F-73 point 2)', () => {
  it('reaches the page, tells its open pages and queues the team’s e-mail', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const ears = await hearing();
    const response = await send(f, 'POST', `${p.inbox}/messages`, { text: '  Hallo\r\nMara  ' });
    expect(response.statusCode, response.body).toBe(201);
    const view = response.json<MessageView>();
    expect(view).toMatchObject({ author: 'fan', body: 'Hallo\nMara', locked: false, paid: null });
    const row = await client.message.findUniqueOrThrow({ where: { id: view.id } });
    await expect
      .poll(() => ears.heard.filter((event) => event.conversationId === row.conversationId))
      .toEqual([{ creatorId: p.creatorId, conversationId: row.conversationId, fanId: f.userId }]);
    await ears.stop();
    expect(test.inboxJobs.notified).toContain(`${p.creatorId}/${row.conversationId}/creator`);
  });

  it('keeps the message when the e-mail cannot be queued', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    test.inboxJobs.failing = true;
    try {
      const response = await send(f, 'POST', `${p.inbox}/messages`, { text: 'Trotzdem da' });
      expect(response.statusCode, response.body).toBe(201);
    } finally {
      test.inboxJobs.failing = false;
    }
    expect((await conversationOf(f, p)).messages.map((message) => message.body)).toEqual([
      'Trotzdem da',
    ]);
  });

  it('refuses a text too short or too long', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const short = await send(f, 'POST', `${p.inbox}/messages`, { text: ' a ' });
    expect(short.statusCode).toBe(422);
    expect(short.json()).toMatchObject({ error: { code: 'text_too_short' } });
    const long = await send(f, 'POST', `${p.inbox}/messages`, { text: 'x'.repeat(1201) });
    expect(long.statusCode).toBe(422);
    expect(long.json()).toMatchObject({ error: { code: 'text_too_long' } });
  });

  it('sends a paying fan to the checkout and turns the others away', async () => {
    const p = await page({ writers: 'members_free' });
    const paying = await send(await fan(), 'POST', `${p.inbox}/messages`, { text: 'Hallo' });
    expect(paying.statusCode).toBe(409);
    expect(paying.json()).toMatchObject({ error: { code: 'payment_required' } });

    const only = await page({ writers: 'members_only' });
    const closed = await send(await fan(), 'POST', `${only.inbox}/messages`, { text: 'Hallo' });
    expect(closed.statusCode).toBe(403);
    expect(closed.json()).toMatchObject({ error: { code: 'inbox_closed' } });

    const draft = await page({ live: false, writers: 'members_free' });
    const hidden = await send(await fan(draft), 'POST', `${draft.inbox}/messages`, {
      text: 'Hallo',
    });
    expect(hidden.statusCode).toBe(404);
    expect(
      (await send(ANONYMOUS, 'POST', `${p.inbox}/messages`, { text: 'Hallo' })).statusCode,
    ).toBe(401);
    expect(await client.message.count({ where: { creatorId: only.creatorId } })).toBe(0);
  });
});

describe('the read mark and the fan’s conversations', () => {
  interface Mine {
    conversations: {
      id: string;
      creatorId: string;
      pageName: string;
      pageHost: string;
      unread: boolean;
      lastAuthor: string;
      preview: { author: string; body: string | null; locked: boolean } | null;
      openDeadlines: string[];
    }[];
    next: string | null;
  }
  const mine = async (who: Identity, cursor?: string) => {
    const response = await send(
      who,
      'GET',
      `/v1/me/inbox${cursor === undefined ? '' : `?cursor=${cursor}`}`,
    );
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Mine>();
  };

  it('lists the fan’s conversations at every page, newest first, unread until read', async () => {
    const first = await page({ writers: 'members_free', name: 'Erste Seite' });
    const second = await page({ writers: 'members_free', name: 'Zweite Seite' });
    const f = await fan(first, second);
    const one = await answered(first, f);
    const two = await writeAsFan(second.tenant, { fanId: f.userId, body: 'Grüezi', at: at(HOUR) });
    const listed = await mine(f);
    expect(listed.next).toBeNull();
    expect(listed.conversations).toMatchObject([
      {
        id: two.conversationId,
        creatorId: second.creatorId,
        pageName: 'Zweite Seite',
        pageHost: `${second.slug}.${test.config.domain}`,
        unread: false,
        lastAuthor: 'fan',
        preview: { author: 'fan', body: 'Grüezi', locked: false },
      },
      {
        id: one.conversationId,
        pageName: 'Erste Seite',
        unread: true,
        lastAuthor: 'creator',
        preview: { author: 'creator', body: 'Hier ist das Bild' },
      },
    ]);

    const ears = await hearing();
    expect((await send(f, 'POST', `${first.inbox}/read`)).statusCode).toBe(204);
    expect((await mine(f)).conversations[1]).toMatchObject({
      id: one.conversationId,
      unread: false,
    });
    await expect
      .poll(() => ears.heard.filter((event) => event.conversationId === one.conversationId))
      .toHaveLength(1);
    // Read again: nothing changed, nothing said.
    expect((await send(f, 'POST', `${first.inbox}/read`)).statusCode).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ears.heard.filter((event) => event.conversationId === one.conversationId)).toHaveLength(
      1,
    );
    await ears.stop();
    expect(test.inboxJobs.notified).not.toContain(`${first.creatorId}/${one.conversationId}/fan`);
  });

  it('marks nothing read where there is no conversation', async () => {
    const p = await page({ writers: 'members_free' });
    expect((await send(await fan(p), 'POST', `${p.inbox}/read`)).statusCode).toBe(404);
    expect((await send(ANONYMOUS, 'POST', `${p.inbox}/read`)).statusCode).toBe(401);
  });

  it('pages through many conversations', async () => {
    const f = await fan();
    const pages: Page[] = [];
    for (let i = 0; i <= CONVERSATIONS_PAGE; i += 1) {
      const p = await page({ writers: 'paid_all', name: `Seite ${i}` });
      await writeAsFan(p.tenant, { fanId: f.userId, body: `An Seite ${i}`, at: at(i * 1000) });
      pages.push(p);
    }
    const first = await mine(f);
    expect(first.conversations).toHaveLength(CONVERSATIONS_PAGE);
    expect(first.conversations[0]?.pageName).toBe(`Seite ${CONVERSATIONS_PAGE}`);
    expect(first.next).not.toBeNull();
    const second = await mine(f, first.next ?? '');
    expect(second.conversations.map((row) => row.pageName)).toEqual(['Seite 0']);
    expect(second.next).toBeNull();
  });

  it('keeps the conversation of a page taken offline, and drops that of a locked page (A-4)', async () => {
    const offline = await page({ writers: 'members_free' });
    const f = await fan(offline);
    const kept = await answered(offline, f);
    await offline.tenant.page.update({
      where: { creatorId: offline.creatorId },
      data: { publishedAt: null },
    });
    // What the fan wrote and bought stays theirs to read; writing is over.
    expect((await mine(f)).conversations.map((row) => row.id)).toEqual([kept.conversationId]);
    expect((await conversationOf(f, offline)).conversation?.id).toBe(kept.conversationId);
    expect((await send(f, 'POST', `${offline.inbox}/messages`, { text: 'Hallo' })).statusCode).toBe(
      404,
    );

    const locked = await page({ writers: 'members_free' });
    const g = await fan(locked);
    await answered(locked, g);
    const moderator = await client.user.create({
      data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
    });
    await db.moderation.lock({
      target: { type: 'page', creatorId: locked.creatorId, id: locked.creatorId },
      reason: 'Verstoss gegen die Regeln',
      actorUserId: moderator.id,
      now: at(-1),
    });
    expect((await mine(g)).conversations).toEqual([]);
    expect((await send(g, 'GET', `${locked.inbox}/conversation`)).statusCode).toBe(404);
    expect((await send(g, 'POST', `${locked.inbox}/read`)).statusCode).toBe(404);
  });
});

describe('the inbox at once (F-73 point 10)', () => {
  const listening = new Map<TestApp, string>();
  async function addressOf(app: TestApp): Promise<string> {
    let address = listening.get(app);
    if (address === undefined) {
      address = (await app.app.listen({ host: '127.0.0.1', port: 0 })).replace(/^http/, 'ws');
      listening.set(app, address);
    }
    return address;
  }

  async function follow(
    who: Identity,
    url: string,
    options: { origin?: string | null; app?: TestApp } = {},
  ) {
    const origin = options.origin === undefined ? test.config.webOrigin : options.origin;
    const cookie = Object.entries(who.cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    const socket = new WebSocket(`${await addressOf(options.app ?? test)}${url}`, {
      ...(origin === null ? {} : { origin }),
      headers: cookie === '' ? {} : { cookie },
    });
    const messages: unknown[] = [];
    socket.on('message', (data: Buffer) => void messages.push(JSON.parse(String(data))));
    const closed = new Promise<number>((resolve) => socket.on('close', resolve));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    return { socket, messages, closed: () => closed };
  }

  const say = (event: InboxChanged) =>
    test.redis.publish(INBOX_EVENTS_CHANNEL, encodeInboxChanged(event));
  const ready = { type: 'ready' };

  it('tells the fan which own conversation changed, and nothing of others', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const scene = await answered(p, f);
    const someone = await fan(p);
    const theirs = await answered(p, someone);
    const live = await follow(f, '/v1/me/inbox/live');
    await expect.poll(() => live.messages).toEqual([ready]);
    // Word naming this fan, but of another fan's conversation, is not passed on.
    await say({ creatorId: p.creatorId, conversationId: theirs.conversationId, fanId: f.userId });
    await say({ creatorId: p.creatorId, conversationId: scene.conversationId, fanId: f.userId });
    await expect
      .poll(() => live.messages)
      .toEqual([
        ready,
        { type: 'conversation', creatorId: p.creatorId, conversationId: scene.conversationId },
      ]);
    live.socket.close();
  });

  it('tells the page’s team of a fan’s new message', async () => {
    const p = await page({ writers: 'members_free' });
    const live = await follow(await team(p), `${p.inbox}/live`);
    await expect.poll(() => live.messages).toEqual([ready]);
    const f = await fan(p);
    const written = await send(f, 'POST', `${p.inbox}/messages`, { text: 'Hallo Team' });
    expect(written.statusCode, written.body).toBe(201);
    const row = await client.message.findUniqueOrThrow({
      where: { id: written.json<MessageView>().id },
    });
    await expect
      .poll(() => live.messages)
      .toEqual([
        ready,
        { type: 'conversation', creatorId: p.creatorId, conversationId: row.conversationId },
      ]);
    live.socket.close();
  });

  it('opens the team’s socket for the team only, and only from pages of the platform', async () => {
    const p = await page({ writers: 'members_free' });
    for (const [who, url] of [
      [await fan(p), `${p.inbox}/live`],
      [await team(await page()), `${p.inbox}/live`],
      [await team(p), '/v1/creators/keine-id/inbox/live'],
    ] as const) {
      await expect(follow(who, url), url).rejects.toThrow('Unexpected server response: 404');
    }
    await expect(follow(ANONYMOUS, '/v1/me/inbox/live')).rejects.toThrow(
      'Unexpected server response: 401',
    );
    for (const origin of ['https://boese.example', null]) {
      await expect(
        follow(await fan(), '/v1/me/inbox/live', { origin }),
        String(origin),
      ).rejects.toThrow('Unexpected server response: 403');
      await expect(follow(await team(p), `${p.inbox}/live`, { origin })).rejects.toThrow(
        'Unexpected server response: 403',
      );
    }
    const plain = await send(await fan(), 'GET', '/v1/me/inbox/live');
    expect(plain.statusCode).toBe(426);
    expect(plain.headers.upgrade).toBe('websocket');
    expect(plain.json()).toMatchObject({ error: { code: 'upgrade_required' } });
  });

  it('closes when the session ends, and after its lifetime', async () => {
    const f = await fan();
    const live = await follow(f, '/v1/me/inbox/live', { app: quick });
    await expect.poll(() => live.messages).toEqual([ready]);
    const out = await send(f, 'POST', '/v1/auth/sign-out', {}, quick);
    expect(out.statusCode, out.body).toBeLessThan(300);
    expect(await live.closed()).toBe(4404);

    const started = Date.now();
    const lasting = await follow(await fan(), '/v1/me/inbox/live', { app: quick });
    expect(await lasting.closed()).toBe(1000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_000);
  });

  it('lets one person listen in a few tabs at most', async () => {
    const f = await fan();
    const tabs = [];
    for (let i = 0; i < MAX_INBOX_SOCKETS; i += 1) {
      const tab = await follow(f, '/v1/me/inbox/live');
      await expect.poll(() => tab.messages).toEqual([ready]);
      tabs.push(tab);
    }
    const one = await follow(f, '/v1/me/inbox/live');
    expect(await one.closed()).toBe(CLOSE_TOO_MANY);
    const first = tabs[0];
    if (first === undefined) throw new Error('no tab');
    first.socket.close();
    await first.closed();
    const again = await follow(f, '/v1/me/inbox/live');
    await expect.poll(() => again.messages).toEqual([ready]);
    for (const tab of [...tabs.slice(1), again]) tab.socket.close();
  });
});

describe('the checkout of a paid message (D-2) and attachment (D-3)', () => {
  const refusedWith = async (
    response: Awaited<ReturnType<typeof checkout>>,
    status: number,
    code?: string,
  ) => {
    expect(response.statusCode, response.body).toBe(status);
    if (code !== undefined) expect(response.json()).toMatchObject({ error: { code } });
  };

  it('opens the checkout of a message at the page’s price; the text waits in the order', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan();
    const response = await checkout(f, p, { kind: 'message', text: '  Eine Frage\r\n an dich ' });
    expect(response.statusCode, response.body).toBe(201);
    const { orderId, amount, currency } = response.json<{
      orderId: string;
      amount: number;
      currency: string;
    }>();
    expect({ amount, currency }).toEqual({ amount: 650, currency: 'CHF' });
    const order = await client.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order).toMatchObject({ kind: 'message', messageBody: 'Eine Frage\n an dich' });

    const waiting = await conversationOf(f, p);
    expect(waiting.unpaid).toEqual([
      expect.objectContaining({ orderId, body: 'Eine Frage\n an dich', amount: 650 }),
    ]);
    expect(waiting.messages).toEqual([]);

    const row = await findOrder(p.tenant, orderId);
    if (row === null) throw new Error('no order');
    await payOpenTestOrder(p.tenant, row, at(-MINUTE));
    const paid = await conversationOf(f, p);
    expect(paid.unpaid).toEqual([]);
    expect(paid.messages).toMatchObject([
      { author: 'fan', body: 'Eine Frage\n an dich', paid: { amount: 650, currency: 'CHF' } },
    ]);
  });

  it('saves the platform’s starting values with the page’s first paid message', async () => {
    const p = await page();
    const response = await checkout(await fan(), p, { kind: 'message', text: 'Hallo du' });
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json<{ amount: number }>().amount).toBe(
      test.config.paidMessage.defaultPriceMinor,
    );
    const saved = await client.inboxSettings.findUniqueOrThrow({
      where: { creatorId: p.creatorId },
    });
    expect(saved).toMatchObject({
      writers: 'paid_all',
      deadlineHours: test.config.paidMessage.defaultDeadlineHours,
    });
    expect(await client.price.count({ where: { inboxCreatorId: p.creatorId } })).toBe(1);
  });

  it('sells no message where writing is free, closed, or the currency has no price', async () => {
    const p = await page({ writers: 'members_free' });
    await refusedWith(
      await checkout(await fan(p), p, { kind: 'message', text: 'Hallo' }),
      409,
      'message_free',
    );
    const only = await page({ writers: 'members_only' });
    await refusedWith(
      await checkout(await fan(), only, { kind: 'message', text: 'Hallo' }),
      403,
      'inbox_closed',
    );
    await refusedWith(
      await checkout(await fan(), p, { kind: 'message', text: 'x' }),
      422,
      'text_too_short',
    );
    await refusedWith(
      await checkout(await fan(), p, { kind: 'message', text: 'Hallo', currency: 'EUR' }),
      422,
      'currency_unavailable',
    );
    await refusedWith(
      await checkout(ANONYMOUS, p, {
        kind: 'message',
        text: 'Hallo',
        email: 'gast@example.test',
        ageConfirmed: true,
      }),
      401,
      'unauthenticated',
    );
    const paying = await page({ writers: 'paid_all' });
    const member = await fan(paying);
    await runOut(paying);
    await refusedWith(
      await checkout(member, paying, { kind: 'message', text: 'Hallo' }),
      409,
      'page_closing',
    );
    await refusedWith(await checkout(await fan(), paying, { kind: 'message', text: 'Hallo' }), 404);
    expect(await client.order.count({ where: { creatorId: paying.creatorId } })).toBe(0);
    expect(await client.order.count({ where: { creatorId: only.creatorId } })).toBe(0);
  });

  it('sells an attachment to the fan of its conversation only, once', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const scene = await answered(p, f);
    await refusedWith(
      await checkout(await fan(p), p, { kind: 'attachment', attachmentId: scene.attachmentId }),
      404,
    );
    await refusedWith(
      await checkout(await team(p), p, { kind: 'attachment', attachmentId: scene.attachmentId }),
      409,
      'own_page',
    );
    await refusedWith(
      await checkout(f, p, {
        kind: 'attachment',
        attachmentId: scene.attachmentId,
        currency: 'EUR',
      }),
      422,
      'currency_unavailable',
    );
    const opened = await checkout(f, p, { kind: 'attachment', attachmentId: scene.attachmentId });
    expect(opened.statusCode, opened.body).toBe(201);
    const row = await findOrder(p.tenant, opened.json<{ orderId: string }>().orderId);
    if (row === null) throw new Error('no order');
    expect(row).toMatchObject({ kind: 'attachment', amount: 1_200 });
    await payOpenTestOrder(p.tenant, row, at(-MINUTE));
    await refusedWith(
      await checkout(f, p, { kind: 'attachment', attachmentId: scene.attachmentId }),
      409,
      'already_open',
    );
  });

  it('sells no free attachment, none of a locked message, and none of another page', async () => {
    const p = await page({ writers: 'members_free' });
    const f = await fan(p);
    const free = await answered(p, f, { price: null });
    await refusedWith(
      await checkout(f, p, { kind: 'attachment', attachmentId: free.attachmentId }),
      409,
      'not_for_sale',
    );
    const other = await page({ writers: 'members_free' });
    const g = await fan(other);
    const locked = await answered(other, g);
    await refusedWith(
      await checkout(g, p, { kind: 'attachment', attachmentId: locked.attachmentId }),
      404,
    );
    await lockMessage(other, locked.answerId);
    await refusedWith(
      await checkout(g, other, { kind: 'attachment', attachmentId: locked.attachmentId }),
      404,
    );
  });
});
