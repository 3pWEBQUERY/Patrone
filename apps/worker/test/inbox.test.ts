import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Queue, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import {
  answerConversation,
  createPrismaClient,
  databaseFromClient,
  findMessage,
  markRead,
  requestRefund,
  saveInboxSettings,
  writeAsFan,
  type Database,
  type PrismaClient,
  type TenantDb,
} from '@aera/db';
import { createTestDatabase, payTestOrder, type TestDatabase } from '@aera/db/testing';
import { deletedEmail, formatMoney, money } from '@aera/domain';
import {
  decodeInboxChanged,
  INBOX_QUEUE,
  inboxAnswerMail,
  inboxExpireJobId,
  inboxFreeMail,
  inboxNoticeMailJobId,
  inboxPaidMail,
  inboxPaidMailJobId,
  PAYMENTS_QUEUE,
  paymentsRefundJobId,
  verifyUnsubscribe,
  type EmailJob,
  type InboxChanged,
  type InboxJob,
  type PaymentsJob,
} from '@aera/email';
import type { QueuedJob } from '../src/data-export.js';
import {
  expireMessage,
  inboxProcessor,
  notifyConversation,
  startInboxWorker,
  sweepInbox,
  type InboxDeps,
} from '../src/inbox.js';

/**
 * The inbox's background work (BAUPLAN section 24, F-73) against a
 * database and Redis: the sweep that queues the expiry of passed deadlines
 * and reminds the page's owner once before one, the expiry with its full
 * refund for the payments queue, and the e-mail about a conversation to
 * one side at most once in the interval.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const platform = { webOrigin: 'http://aera.localhost:3000' };
const linkKey = Buffer.alloc(32, 7);
const settings = { reminderHours: 12, emailIntervalMinutes: 60 };
const redisUrl = process.env.REDIS_URL ?? '';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });
const logged = () => logLines.map((line) => JSON.parse(line) as Record<string, unknown>);

interface Sent {
  readonly emails: QueuedJob<EmailJob>[];
  readonly jobs: QueuedJob<InboxJob>[];
  readonly refunds: QueuedJob<PaymentsJob>[];
  readonly events: InboxChanged[];
}

function deps(now: Date, overrides: Partial<InboxDeps> = {}): { deps: InboxDeps; sent: Sent } {
  const sent: Sent = { emails: [], jobs: [], refunds: [], events: [] };
  return {
    sent,
    deps: {
      db,
      linkKey,
      platform,
      logger,
      emails: { queue: async (jobs) => void sent.emails.push(...jobs) },
      jobs: { queue: async (jobs) => void sent.jobs.push(...jobs) },
      refunds: { queue: async (jobs) => void sent.refunds.push(...jobs) },
      events: { changed: async (event) => void sent.events.push(event) },
      settings,
      now: () => now,
      ...overrides,
    },
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * Each scene lives at its own time, 30 days after the one before, so the
 * sweeps of one test find no deadline of another near: the database is
 * shared by the whole file.
 */
let era = 0;

interface Scene {
  readonly creatorId: string;
  readonly tenant: TenantDb;
  readonly owner: { readonly id: string; readonly email: string };
  readonly fan: { readonly id: string; readonly email: string };
  readonly priceId: string;
  /** The time of the scene: its messages are paid then. */
  readonly base: Date;
}

/** A creator with its owner, the page «Mara Nord» and an inbox at CHF 5.00, answers due in 72 hours. */
async function scene(): Promise<Scene> {
  const base = new Date(Date.UTC(2027, 0, 1) + era * 30 * DAY);
  era += 1;
  const owner = await client.user.create({
    data: { email: `owner-${unique()}@example.test`, locale: 'de-CH' },
  });
  const fan = await client.user.create({
    data: { email: `fan-${unique()}@example.test`, locale: 'en' },
  });
  const creator = await client.creator.create({
    data: { slug: `mara-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(creator.id);
  await tenant.page.create({ data: { creatorId: creator.id, name: 'Mara Nord' } });
  const inbox = await saveInboxSettings(tenant, {
    writers: 'paid_all',
    deadlineHours: 72,
    prices: [
      {
        currency: 'CHF',
        interval: null,
        kind: 'fixed',
        amount: 500,
        suggestedAmount: null,
        converted: false,
      },
    ],
    at: new Date(base.getTime() - DAY),
  });
  const [price] = inbox.prices;
  if (price === undefined) throw new Error('the inbox has its price');
  return {
    creatorId: creator.id,
    tenant,
    owner: { id: owner.id, email: owner.email },
    fan: { id: fan.id, email: fan.email },
    priceId: price.id,
    base,
  };
}

const at = (s: Scene, ms: number) => new Date(s.base.getTime() + ms);

/** The fan pays a message of CHF 5.00 at the scene's time; its answer is due 72 hours later. */
async function paidMessage(s: Scene, paidAt: Date = s.base) {
  const order = await payTestOrder(
    s.tenant,
    {
      kind: 'message',
      priceId: s.priceId,
      messageBody: 'Hallo, hast du einen Tipp für mich?',
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: s.fan.id },
      locale: 'de-CH',
    },
    paidAt,
  );
  const message = await s.tenant.message.findFirstOrThrow({
    where: { orderId: order.id },
    select: { id: true, conversationId: true },
  });
  if (order.paymentId === null) throw new Error('a paid order has its payment');
  return { order, paymentId: order.paymentId, ...message };
}

async function stateOf(s: Scene, messageId: string) {
  const message = await findMessage(s.tenant, messageId);
  if (message?.paid == null) throw new Error('a paid message');
  return message.paid;
}

const unsubscribeOf = (url: string) =>
  verifyUnsubscribe(linkKey, new URL(url).searchParams.get('t') ?? '');

describe('sweepInbox', () => {
  it('reminds the page’s owner once before the deadline, then queues the expiry once it passed', async () => {
    const s = await scene();
    const message = await paidMessage(s);

    // 13 hours before the deadline: too early for the reminder of 12 hours.
    const early = deps(at(s, 59 * HOUR));
    await sweepInbox(early.deps);
    expect(early.sent.emails.map((mail) => mail.id)).not.toContain(
      inboxPaidMailJobId(message.id, true),
    );
    expect((await stateOf(s, message.id)).remindedAt).toBeNull();

    const near = at(s, 61 * HOUR);
    const first = deps(near);
    const swept = await sweepInbox(first.deps);
    expect(swept.reminded).toBeGreaterThanOrEqual(1);
    const reminder = first.sent.emails.find(
      (mail) => mail.id === inboxPaidMailJobId(message.id, true),
    );
    const mail = inboxPaidMail.parse(reminder?.data);
    expect(mail).toMatchObject({
      kind: 'inbox_paid',
      to: s.owner.email,
      locale: 'de-CH',
      pageName: 'Mara Nord',
      reminder: true,
      amount: formatMoney(money(500, 'CHF'), 'de-CH'),
      deadlineAt: at(s, 72 * HOUR).toISOString(),
      timeZone: 'Europe/Zurich',
      url: 'http://aera.localhost:3000/studio/community',
    });
    expect(unsubscribeOf(mail.unsubscribeUrl)).toEqual({
      userId: s.owner.id,
      creatorId: s.creatorId,
      kind: 'inbox_paid',
    });
    expect((await stateOf(s, message.id)).remindedAt).toEqual(near);
    // Nothing is due yet.
    expect(first.sent.jobs.map((job) => job.id)).not.toContain(inboxExpireJobId(message.id));

    // Once is enough.
    const again = deps(at(s, 62 * HOUR));
    await sweepInbox(again.deps);
    expect(again.sent.emails.map((mail) => mail.id)).not.toContain(
      inboxPaidMailJobId(message.id, true),
    );

    // The deadline passed: one expiry job, under the message's id.
    const due = deps(at(s, 72 * HOUR + MINUTE));
    const passed = await sweepInbox(due.deps);
    expect(passed.expiring).toBeGreaterThanOrEqual(1);
    expect(due.sent.jobs).toContainEqual({
      id: inboxExpireJobId(message.id),
      data: { kind: 'expire', creatorId: s.creatorId, messageId: message.id },
    });
    expect(logged()).toContainEqual(expect.objectContaining({ msg: 'inbox swept' }));
  });

  it('notes the reminder of an owner who ended these e-mails, and of a page with no owner left, without sending one', async () => {
    const s = await scene();
    await s.tenant.notificationPref.create({
      data: { userId: s.owner.id, creatorId: s.creatorId, kind: 'inbox_paid', email: false },
    });
    const ended = await paidMessage(s);
    const deleted = await scene();
    const gone = await paidMessage(deleted, s.base);
    await client.user.update({
      where: { id: deleted.owner.id },
      data: { anonymizedAt: s.base, email: deletedEmail(deleted.owner.id) },
    });

    const near = at(s, 61 * HOUR);
    const run = deps(near);
    const swept = await sweepInbox(run.deps);
    expect(swept.unreminded).toBeGreaterThanOrEqual(2);
    const ids = run.sent.emails.map((mail) => mail.id);
    expect(ids).not.toContain(inboxPaidMailJobId(ended.id, true));
    expect(ids).not.toContain(inboxPaidMailJobId(gone.id, true));
    expect((await stateOf(s, ended.id)).remindedAt).toEqual(near);
    expect((await stateOf(deleted, gone.id)).remindedAt).toEqual(near);
    const reasons = logged()
      .filter((line) => line.msg === 'no reminder of a paid message')
      .map((line) => [line.messageId, line.reason]);
    expect(reasons).toContainEqual([ended.id, 'switched_off']);
    expect(reasons).toContainEqual([gone.id, 'no_address']);
  });

  it('reminds of no message that was answered before', async () => {
    const s = await scene();
    const message = await paidMessage(s);
    await answerConversation(s.tenant, {
      conversationId: message.conversationId,
      senderId: s.owner.id,
      body: 'Danke für deine Nachricht!',
      at: at(s, HOUR),
      attachment: null,
      timing: { delayDays: 7, newCreatorDays: 30 },
    });
    const run = deps(at(s, 61 * HOUR));
    await sweepInbox(run.deps);
    expect(run.sent.emails.map((mail) => mail.id)).not.toContain(
      inboxPaidMailJobId(message.id, true),
    );
    expect(await stateOf(s, message.id)).toMatchObject({ state: 'answered', remindedAt: null });
  });
});

describe('expireMessage', () => {
  it('lets the message expire with its full refund, queues the refund and tells the open pages', async () => {
    const s = await scene();
    const message = await paidMessage(s);
    const input = { creatorId: s.creatorId, messageId: message.id };

    const early = deps(at(s, 71 * HOUR));
    expect(await expireMessage(early.deps, input)).toBe('not_due');
    expect(early.sent.refunds).toEqual([]);

    const due = deps(at(s, 72 * HOUR + MINUTE));
    expect(await expireMessage(due.deps, input)).toBe('expired');
    const paid = await stateOf(s, message.id);
    expect(paid.state).toBe('expired');
    if (paid.refundId === null) throw new Error('an expired message has its refund');
    const refund = await s.tenant.refund.findUniqueOrThrow({ where: { id: paid.refundId } });
    expect(refund).toMatchObject({
      paymentId: message.paymentId,
      amount: 500n,
      origin: 'automatic',
      status: 'pending',
    });
    expect(due.sent.refunds).toEqual([
      {
        id: paymentsRefundJobId(paid.refundId),
        data: { kind: 'refund', creatorId: s.creatorId, refundId: paid.refundId },
      },
    ]);
    expect(due.sent.events).toEqual([
      { creatorId: s.creatorId, conversationId: message.conversationId, fanId: s.fan.id },
    ]);

    // A second job finds it done.
    const twice = deps(at(s, 72 * HOUR + 2 * MINUTE));
    expect(await expireMessage(twice.deps, input)).toBe('not_due');
    expect(twice.sent.refunds).toEqual([]);
    expect(twice.sent.events).toEqual([]);
  });

  it('expires nothing when the payment is already being refunded in full, and says so', async () => {
    const s = await scene();
    const message = await paidMessage(s);
    await requestRefund(s.tenant, {
      paymentId: message.paymentId,
      amount: money(500, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: 'Doppelt bezahlt',
      requestKey: null,
    });
    const run = deps(at(s, 72 * HOUR + MINUTE));
    expect(await expireMessage(run.deps, { creatorId: s.creatorId, messageId: message.id })).toBe(
      'nothing_left',
    );
    expect(run.sent.refunds).toEqual([]);
    expect(run.sent.events).toEqual([]);
    expect(logged()).toContainEqual(
      expect.objectContaining({
        msg: 'paid message past its deadline with nothing left to refund',
        messageId: message.id,
      }),
    );
  });

  it('tells the open pages nothing when a page that is not its own names the message', async () => {
    const s = await scene();
    const other = await scene();
    const message = await paidMessage(s);
    const run = deps(at(s, 72 * HOUR + MINUTE));
    expect(
      await expireMessage(run.deps, { creatorId: other.creatorId, messageId: message.id }),
    ).toBe('not_due');
    expect((await stateOf(s, message.id)).state).toBe('open');
    expect(run.sent.refunds).toEqual([]);
  });
});

describe('notifyConversation', () => {
  it('tells the page’s owner of new free messages once in the interval, and the fan of the answer', async () => {
    const s = await scene();
    const written = await writeAsFan(s.tenant, {
      fanId: s.fan.id,
      body: 'Hallo Mara!',
      at: at(s, 0),
    });
    const conversationId = written.conversationId;
    const toCreator = { creatorId: s.creatorId, conversationId, to: 'creator' as const };
    const toFan = { creatorId: s.creatorId, conversationId, to: 'fan' as const };

    const now = at(s, MINUTE);
    const first = deps(now);
    expect(await notifyConversation(first.deps, toCreator)).toBe('queued');
    expect(first.sent.emails.map((mail) => mail.id)).toEqual([
      inboxNoticeMailJobId(conversationId, 'creator', now),
    ]);
    const free = inboxFreeMail.parse(first.sent.emails[0]?.data);
    expect(free).toMatchObject({
      kind: 'inbox_free',
      to: s.owner.email,
      locale: 'de-CH',
      pageName: 'Mara Nord',
      url: 'http://aera.localhost:3000/studio/community',
    });
    expect(unsubscribeOf(free.unsubscribeUrl)).toEqual({
      userId: s.owner.id,
      creatorId: s.creatorId,
      kind: 'inbox_free',
    });
    // No text of the message goes by e-mail.
    expect(JSON.stringify(free)).not.toContain('Hallo Mara');

    // The fan wrote last: nothing for the fan.
    expect(await notifyConversation(deps(now).deps, toFan)).toBe('read');

    // A second message within the hour: the first e-mail told of it.
    await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Bist du da?', at: at(s, 10 * MINUTE) });
    const soon = deps(at(s, 11 * MINUTE));
    expect(await notifyConversation(soon.deps, toCreator)).toBe('recent');
    expect(soon.sent.emails).toEqual([]);

    // The team read it: nothing to tell, even after the hour.
    await markRead(s.tenant, { conversationId, side: 'creator', at: at(s, 20 * MINUTE) });
    expect(await notifyConversation(deps(at(s, 2 * HOUR)).deps, toCreator)).toBe('read');

    // The team answers: the fan hears of it, in their language.
    await answerConversation(s.tenant, {
      conversationId,
      senderId: s.owner.id,
      body: 'Ja, ich bin da!',
      at: at(s, 3 * HOUR),
      attachment: null,
      timing: { delayDays: 7, newCreatorDays: 30 },
    });
    const answered = at(s, 3 * HOUR + MINUTE);
    const told = deps(answered);
    expect(await notifyConversation(told.deps, toFan)).toBe('queued');
    expect(told.sent.emails.map((mail) => mail.id)).toEqual([
      inboxNoticeMailJobId(conversationId, 'fan', answered),
    ]);
    const answer = inboxAnswerMail.parse(told.sent.emails[0]?.data);
    expect(answer).toMatchObject({
      kind: 'inbox_answer',
      to: s.fan.email,
      locale: 'en',
      pageName: 'Mara Nord',
      url: 'http://aera.localhost:3000/konto/postfach',
    });
    expect(unsubscribeOf(answer.unsubscribeUrl)).toEqual({
      userId: s.fan.id,
      creatorId: s.creatorId,
      kind: 'inbox_answer',
    });
    expect(await notifyConversation(deps(answered).deps, toCreator)).toBe('read');

    // After the interval, a new answer is told again.
    await answerConversation(s.tenant, {
      conversationId,
      senderId: s.owner.id,
      body: 'Noch etwas.',
      at: at(s, 5 * HOUR),
      attachment: null,
      timing: { delayDays: 7, newCreatorDays: 30 },
    });
    expect(await notifyConversation(deps(at(s, 5 * HOUR)).deps, toFan)).toBe('queued');
  });

  it('sends nothing to a side that ended these e-mails or whose account is deleted, nor about a conversation that is gone', async () => {
    const s = await scene();
    const written = await writeAsFan(s.tenant, {
      fanId: s.fan.id,
      body: 'Hallo Mara!',
      at: at(s, 0),
    });
    const conversationId = written.conversationId;
    await s.tenant.notificationPref.create({
      data: { userId: s.owner.id, creatorId: s.creatorId, kind: 'inbox_free', email: false },
    });
    const run = deps(at(s, MINUTE));
    expect(
      await notifyConversation(run.deps, { creatorId: s.creatorId, conversationId, to: 'creator' }),
    ).toBe('switched_off');

    await answerConversation(s.tenant, {
      conversationId,
      senderId: s.owner.id,
      body: 'Danke!',
      at: at(s, HOUR),
      attachment: null,
      timing: { delayDays: 7, newCreatorDays: 30 },
    });
    await client.user.update({
      where: { id: s.fan.id },
      data: { anonymizedAt: at(s, 2 * HOUR), email: deletedEmail(s.fan.id) },
    });
    expect(
      await notifyConversation(run.deps, { creatorId: s.creatorId, conversationId, to: 'fan' }),
    ).toBe('no_address');
    expect(
      await notifyConversation(run.deps, {
        creatorId: s.creatorId,
        conversationId: randomUUID(),
        to: 'fan',
      }),
    ).toBe('gone');
    // Another page cannot name this conversation.
    const other = await scene();
    expect(
      await notifyConversation(run.deps, {
        creatorId: other.creatorId,
        conversationId,
        to: 'creator',
      }),
    ).toBe('gone');
    expect(run.sent.emails).toEqual([]);
    // Nothing was claimed: the team hears of the next message once it wants these e-mails again.
    const conversation = await s.tenant.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { creatorMailedAt: true, fanMailedAt: true },
    });
    expect(conversation).toEqual({ creatorMailedAt: null, fanMailedAt: null });
  });
});

describe('inboxProcessor', () => {
  const job = (data: unknown) => ({ id: 'j1', name: 'x', data }) as unknown as Job;

  it('refuses a broken job and runs the three kinds', async () => {
    const s = await scene();
    const message = await paidMessage(s);
    const { deps: run } = deps(at(s, 72 * HOUR + MINUTE));
    const process = inboxProcessor(run);
    await expect(process(job({ kind: 'nope' }))).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      process(job({ kind: 'expire', creatorId: s.creatorId, messageId: 'x' })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await process(job({ kind: 'sweep' }))).toMatchObject({
      expiring: expect.any(Number),
    });
    expect(
      await process(job({ kind: 'expire', creatorId: s.creatorId, messageId: message.id })),
    ).toBe('expired');
    expect(
      await process(
        job({
          kind: 'notify',
          creatorId: s.creatorId,
          conversationId: message.conversationId,
          to: 'fan',
        }),
      ),
    ).toBe('read');
    expect(logged()).toContainEqual(expect.objectContaining({ msg: 'inbox job is invalid' }));
  });
});

describe('startInboxWorker', () => {
  it('runs on BullMQ: sweeps every few minutes, expires a message and queues its refund for the payments queue', async () => {
    const s = await scene();
    const message = await paidMessage(s);
    const prefix = `aera-test-${randomUUID()}`;
    const channel = `aera-test-inbox-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const listener = new Redis(redisUrl);
    const heard: InboxChanged[] = [];
    await listener.subscribe(channel);
    listener.on('message', (_channel: string, text: string) => {
      const event = decodeInboxChanged(text);
      if (event !== null) heard.push(event);
    });
    const started = await startInboxWorker({
      connection,
      prefix,
      channel,
      db,
      linkKey,
      platform,
      logger,
      settings,
      now: () => at(s, 72 * HOUR + MINUTE),
    });
    const inbox = new Queue<InboxJob>(INBOX_QUEUE, { connection, prefix });
    const payments = new Queue<PaymentsJob>(PAYMENTS_QUEUE, { connection, prefix });
    cleanups.push(async () => {
      await started.close();
      await inbox.obliterate({ force: true });
      await payments.obliterate({ force: true });
      await inbox.close();
      await payments.close();
      await listener.quit();
      await connection.quit();
    });

    expect((await inbox.getJobSchedulers()).map((scheduler) => scheduler.key)).toEqual([
      'inbox-sweep',
    ]);
    await inbox.add(
      'expire',
      { kind: 'expire', creatorId: s.creatorId, messageId: message.id },
      { jobId: inboxExpireJobId(message.id) },
    );
    await vi.waitFor(async () => expect((await stateOf(s, message.id)).state).toBe('expired'), {
      timeout: 20_000,
      interval: 100,
    });
    const { refundId } = await stateOf(s, message.id);
    if (refundId === null) throw new Error('an expired message has its refund');
    await vi.waitFor(
      async () => {
        const queued = await payments.getJob(paymentsRefundJobId(refundId));
        expect(queued?.data).toEqual({ kind: 'refund', creatorId: s.creatorId, refundId });
      },
      { timeout: 20_000, interval: 100 },
    );
    await vi.waitFor(
      () =>
        expect(heard).toContainEqual({
          creatorId: s.creatorId,
          conversationId: message.conversationId,
          fanId: s.fan.id,
        }),
      { timeout: 20_000, interval: 100 },
    );
  });
});
