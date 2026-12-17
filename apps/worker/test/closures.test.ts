import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  attachMembershipCheckout,
  closureMembers,
  createPrismaClient,
  databaseFromClient,
  enlistRunning,
  findClosure,
  findMembership,
  findRecovery,
  noteMemberStep,
  openMembership,
  openRecoveryOf,
  saveProviderPrice,
  type ClosureRow,
  type Database,
  type MembershipRow,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import type { ClosureMessage } from '@aera/domain';
import {
  createRedisActionLocks,
  membershipLockKey,
  pageClosingMail,
  paymentsClosureJobId,
  type EmailJob,
  type PageClosingMail,
  type PaymentsJob,
} from '@aera/email';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import type { CheckoutPlatform } from '../src/checkout.js';
import {
  closingMailJobId,
  MAIL_REQUEUE_MS,
  runClosure,
  sweepClosures,
  withdrawnMailJobId,
  type ClosureDeps,
} from '../src/closures.js';
import type { QueuedJob } from '../src/data-export.js';
import type { RecoverySettings } from '../src/membership-mail.js';
import { processEvent, type PaymentsDeps } from '../src/payments.js';
import { memoryLocks } from './locks.js';

/**
 * A page that runs out (section 20a; F-13, F-69), against a database, a
 * provider in memory and, for the locks shared with the API, Redis from
 * docker-compose.yml: the closure cancels the memberships, sends its
 * message once and from its time on, takes the page offline once nobody
 * pays, and, withdrawn, lets renew again only what it cancelled.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const redisUrl = process.env.REDIS_URL ?? '';

const PLATFORM: CheckoutPlatform = {
  webOrigin: 'http://aera.localhost:3000',
  fees: { standardBps: 500, tipsBps: 300 },
  newCreatorTransferDelayDays: 7,
  newCreatorPeriodDays: 90,
};

const RECOVERY: RecoverySettings = {
  graceDays: 7,
  reminderDays: 2,
  linkKey: Buffer.alloc(32, 7),
  domain: 'aera.localhost',
};

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let clock = new Date();
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });
let mails: QueuedJob<EmailJob>[] = [];
let queued: QueuedJob<PaymentsJob>[] = [];

function deps(overrides: Partial<PaymentsDeps> = {}): PaymentsDeps & ClosureDeps {
  return {
    db,
    provider,
    orderEvents: {
      async changed() {
        throw new Error('A closure changes no order');
      },
    },
    membershipEvents: { async changed() {} },
    jobs: {
      async queue(jobs) {
        queued.push(...jobs);
      },
    },
    emails: {
      // As the e-mail queue: a second job under an id it holds adds none.
      async queue(jobs) {
        for (const job of jobs) {
          if (!mails.some((held) => held.id === job.id)) mails.push(job);
        }
      },
    },
    platform: PLATFORM,
    recovery: RECOVERY,
    trial: { reminderDays: 3 },
    streamAlertEvents: { async changed() {} },
    inbox: { linkKey: RECOVERY.linkKey, events: { async changed() {} } },
    feeBearers: { refund: 'platform', dispute: 'platform' },
    access: createPlatformAccess({ db, now }),
    locks: memoryLocks(),
    logger,
    now,
    ...overrides,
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

beforeEach(() => {
  provider = createMemoryProvider();
  clock = new Date();
  mails = [];
  queued = [];
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const logged = () => logLines.join('');

/** A published page with one paid tier (monthly 5.00) and its price at the provider. */
async function club() {
  const owner = await client.user.create({ data: { email: `owner-${unique()}@example.test` } });
  const creator = await client.creator.create({
    data: { slug: `c-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(creator.id);
  await tenant.page.create({
    data: {
      creatorId: creator.id,
      name: 'Mara Nord',
      publishedAt: new Date(clock.getTime() - DAY),
    },
  });
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const price = await tenant.price.create({
    data: {
      creatorId: creator.id,
      currency: 'CHF',
      tierId: tier.id,
      amount: 500,
      interval: 'month',
    },
  });
  const providerPriceId = await provider.createPlanPrice({
    priceId: price.id,
    tierId: tier.id,
    creatorId: creator.id,
    name: 'Mara Nord',
    amount: 500,
    currency: 'CHF',
    interval: 'month',
    idempotencyKey: `price/${price.id}`,
  });
  await saveProviderPrice(tenant, { priceId: price.id, providerPriceId });
  return { creatorId: creator.id, owner, tenant, tier, price, providerPriceId };
}

type Club = Awaited<ReturnType<typeof club>>;

async function deliver(type: string, objectId: string) {
  const id = `evt_${unique()}`;
  await db.payments.recordEvent({
    id,
    type,
    livemode: false,
    accountId: null,
    relatedObject: { id: objectId, type: type.split('.').slice(1, -1).join('.') },
    occurredAt: clock,
  });
  return processEvent(deps(), id);
}

/** A fan who opened a checkout for the tier; `pay: false` leaves it open. */
async function join(s: Club, locale: 'de-CH' | 'en' = 'de-CH') {
  const fan = await client.user.create({
    data: { email: `fan-${unique()}@example.test`, locale },
  });
  const customerId = await provider.createCustomer({
    userId: fan.id,
    currency: 'CHF',
    email: fan.email,
    locale,
    idempotencyKey: `customer/${fan.id}/CHF`,
  });
  const membership = await openMembership(s.tenant, {
    tierId: s.tier.id,
    priceId: s.price.id,
    buyer: { kind: 'user', userId: fan.id },
    locale,
    providerCustomerId: customerId,
  });
  const checkout = await provider.createMembershipCheckout({
    subscriptionId: membership.id,
    creatorId: s.creatorId,
    customerId,
    providerPriceId: s.providerPriceId,
    locale,
    returnUrl: 'http://aera.localhost:3000/mitglied/{CHECKOUT_SESSION_ID}',
    expiresAt: new Date(clock.getTime() + HOUR),
    automaticTax: false,
    excludeTwint: false,
    idempotencyKey: `membership-checkout/${membership.id}`,
  });
  await attachMembershipCheckout(s.tenant, membership.id, checkout.id);
  return { fan, membership, checkoutId: checkout.id };
}

/** Pays an open checkout; returns the provider's subscription id. */
async function pay(checkoutId: string): Promise<string> {
  const paid = provider.completeMembershipCheckout(checkoutId, {
    kind: 'paid',
    method: 'card',
    fee: 45,
    at: clock,
  });
  if (paid.subscription === null) throw new Error('not paid');
  expect(await deliver('v1.checkout.session.completed', checkoutId)).toBe('processed');
  return paid.subscription.id;
}

async function member(s: Club, locale: 'de-CH' | 'en' = 'de-CH') {
  const joined = await join(s, locale);
  const subscriptionId = await pay(joined.checkoutId);
  return { ...joined, subscriptionId };
}

async function rowOf(s: Club, id: string): Promise<MembershipRow> {
  const row = await findMembership(s.tenant, id);
  if (row === null) throw new Error('membership gone');
  return row;
}

async function closureOf(s: Club, id: string): Promise<ClosureRow> {
  const row = await findClosure(s.tenant, id);
  if (row === null) throw new Error('closure gone');
  return row;
}

async function start(
  s: Club,
  options: { readonly message?: ClosureMessage; readonly sendAt?: Date } = {},
): Promise<ClosureRow> {
  const started = await db.closures.start(s.creatorId, {
    message: options.message ?? { kind: 'suggested' },
    sendAt: options.sendAt ?? clock,
    at: clock,
    actor: { kind: 'user', userId: s.owner.id },
  });
  if (started.kind !== 'started') throw new Error(`not started: ${started.kind}`);
  return started.closure;
}

const run = (s: Club, closure: ClosureRow, overrides: Partial<PaymentsDeps> = {}) =>
  runClosure(deps(overrides), { creatorId: s.creatorId, closureId: closure.id });

/** The closure's e-mails queued: those about joining are not its own. */
const closing = (): QueuedJob<EmailJob>[] =>
  mails.filter((job) => job.data.kind === 'page_closing');

const mailsTo = (email: string): PageClosingMail[] =>
  mails.flatMap((job) =>
    job.data.kind === 'page_closing' && job.data.to === email ? [job.data] : [],
  );

const published = async (s: Club) =>
  (await s.tenant.page.findUniqueOrThrow({ where: { creatorId: s.creatorId } })).publishedAt;

describe('a page that runs out (section 20a)', () => {
  it('cancels every running membership as F-69 says, tells each member once, then goes offline', async () => {
    const s = await club();
    const active = await member(s);
    const self = await member(s, 'en');
    const paused = await member(s);
    const unpaid = await member(s);
    const pending = await join(s);

    // Cancelled by the member before: stays as they chose.
    await provider.cancelSubscription({
      id: self.subscriptionId,
      at: 'period_end',
      idempotencyKey: 'self-cancel',
    });
    await deliver('v1.customer.subscription.updated', self.subscriptionId);
    // Paused, and with a planned pause dropped by the cancellation.
    await provider.schedulePause({ id: paused.subscriptionId, months: 1, idempotencyKey: 'p' });
    provider.startPause(paused.subscriptionId);
    await deliver('v1.customer.subscription.paused', paused.subscriptionId);
    // A renewal that failed: in payment recovery.
    provider.declineNextPayment();
    const failed = provider.renew(unpaid.subscriptionId);
    await deliver('v1.invoice.payment_failed', failed.invoice.id);
    const recovery = await openRecoveryOf(s.tenant, unpaid.membership.id);
    expect(recovery).not.toBeNull();
    mails = [];

    const closure = await start(s, { message: { kind: 'custom', text: 'Danke!\nEure Mara' } });
    const first = await run(s, closure);
    expect(first).toEqual({ status: 'open', canceled: 3, resumed: 0, mailed: 4, busy: 0 });

    // Active: ends with its paid period, without a further charge.
    const activeRow = await rowOf(s, active.membership.id);
    expect(activeRow).toMatchObject({ status: 'active' });
    expect(activeRow.cancelAt).toEqual(activeRow.periodEnd);
    // Paused and unpaid: end at once; the recovery is lost as cancelled.
    expect((await rowOf(s, paused.membership.id)).status).toBe('canceled');
    expect((await rowOf(s, unpaid.membership.id)).status).toBe('canceled');
    const lost = await findRecovery(s.tenant, recovery?.id ?? '');
    expect(lost).toMatchObject({ status: 'lost', lossReason: 'canceled' });
    expect(mails.some((job) => job.data.kind === 'payment_recovery')).toBe(false);
    // Cancelled by the member: not touched, so not let renew on withdrawal.
    const members = await closureMembers(s.tenant, closure.id);
    const byId = new Map(members.map((row) => [row.subscriptionId, row]));
    expect(byId.get(self.membership.id)?.canceledAt).toBeNull();
    expect(byId.get(active.membership.id)?.canceledAt).toEqual(clock);
    // The checkout still open is no member yet.
    expect(byId.has(pending.membership.id)).toBe(false);

    // Each member once, in their language, with what becomes of their access.
    expect(mailsTo(active.fan.email)).toEqual([
      {
        kind: 'page_closing',
        to: active.fan.email,
        locale: 'de-CH',
        event: 'closing',
        pageName: 'Mara Nord',
        message: 'Danke!\nEure Mara',
        access: 'until',
        date: activeRow.periodEnd?.toISOString(),
        timeZone: 'Europe/Zurich',
        url: 'http://aera.localhost:3000/konto/mitgliedschaften',
      },
    ]);
    expect(mailsTo(self.fan.email)).toMatchObject([{ locale: 'en', access: 'until' }]);
    expect(mailsTo(paused.fan.email)).toMatchObject([{ access: 'ended' }]);
    expect(mailsTo(unpaid.fan.email)).toMatchObject([{ access: 'ended' }]);
    for (const job of closing()) expect(pageClosingMail.safeParse(job.data).success).toBe(true);
    expect(closing().map((job) => job.id)).toContain(
      closingMailJobId(closure.id, active.membership.id),
    );
    expect((await closureOf(s, closure.id)).sentAt).toEqual(clock);
    // Two members still pay: the page stays online.
    expect(await published(s)).not.toBeNull();

    // The checkout that began before is paid: the member joins the closure.
    const late = await pay(pending.checkoutId);
    const second = await run(s, closure);
    expect(second).toEqual({ status: 'open', canceled: 1, resumed: 0, mailed: 1, busy: 0 });
    expect((await rowOf(s, pending.membership.id)).cancelAt).not.toBeNull();
    expect(mailsTo(pending.fan.email)).toMatchObject([{ access: 'until' }]);
    // Nothing twice.
    expect(await run(s, closure)).toEqual({
      status: 'open',
      canceled: 0,
      resumed: 0,
      mailed: 0,
      busy: 0,
    });
    expect(closing()).toHaveLength(5);

    // The last paid periods end: the page goes offline and the closure is settled.
    const ends = await Promise.all(
      [active, self, pending].map(async (fan) => (await rowOf(s, fan.membership.id)).cancelAt),
    );
    clock = new Date(Math.max(...ends.map((end) => end?.getTime() ?? 0)) + 60_000);
    for (const id of [active.subscriptionId, self.subscriptionId, late]) {
      provider.endCancelled(id);
      await deliver('v1.customer.subscription.deleted', id);
    }
    expect(await run(s, closure)).toMatchObject({ status: 'completed' });
    expect(await published(s)).toBeNull();
    expect(await closureOf(s, closure.id)).toMatchObject({
      completedAt: clock,
      settledAt: clock,
    });
    expect(logged()).toContain('last membership ended; page offline');
    expect(await run(s, closure)).toMatchObject({ status: 'settled' });
    expect(provider.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(5);
  });

  it('sends a planned message only from its time on, also once the page is offline', async () => {
    const s = await club();
    const fan = await member(s);
    // Paused: the closure ends it at once, before the message is due.
    await provider.schedulePause({ id: fan.subscriptionId, months: 1, idempotencyKey: 'p' });
    provider.startPause(fan.subscriptionId);
    await deliver('v1.customer.subscription.paused', fan.subscriptionId);
    const sendAt = new Date(clock.getTime() + 3 * DAY);
    const closure = await start(s, { sendAt });
    expect(await run(s, closure)).toMatchObject({ canceled: 1, mailed: 0 });
    // The provider ended it at its own time: the next run finds nobody paying.
    clock = new Date(Date.now() + 1000);
    expect(await run(s, closure)).toMatchObject({ status: 'completed', canceled: 0, mailed: 0 });
    expect(closing()).toEqual([]);
    expect(await published(s)).toBeNull();
    expect(await closureOf(s, closure.id)).toMatchObject({ sentAt: null, settledAt: null });
    expect(await run(s, closure)).toMatchObject({ status: 'completed', mailed: 0 });

    clock = new Date(sendAt.getTime() + 60_000);
    expect(await run(s, closure)).toMatchObject({ status: 'completed', mailed: 1 });
    expect(mailsTo(fan.fan.email)).toMatchObject([{ event: 'closing', access: 'ended' }]);
    expect(await closureOf(s, closure.id)).toMatchObject({ sentAt: clock, settledAt: clock });
  });

  it('withdrawn after the message: renews what it cancelled and says the page stays', async () => {
    const s = await club();
    const renewing = await member(s);
    const self = await member(s);
    const paused = await member(s);
    await provider.cancelSubscription({
      id: self.subscriptionId,
      at: 'period_end',
      idempotencyKey: 'self-cancel',
    });
    await deliver('v1.customer.subscription.updated', self.subscriptionId);
    await provider.schedulePause({ id: paused.subscriptionId, months: 1, idempotencyKey: 'p' });
    provider.startPause(paused.subscriptionId);
    await deliver('v1.customer.subscription.paused', paused.subscriptionId);

    const closure = await start(s);
    await run(s, closure);
    expect(closing()).toHaveLength(3);
    const withdrawn = await db.closures.withdraw(s.creatorId, closure.id, {
      at: clock,
      actor: { kind: 'user', userId: s.owner.id },
    });
    expect(withdrawn.kind).toBe('withdrawn');

    expect(await run(s, closure)).toEqual({
      status: 'withdrawn',
      canceled: 0,
      resumed: 1,
      mailed: 2,
      busy: 0,
    });
    const renewed = await rowOf(s, renewing.membership.id);
    expect(renewed).toMatchObject({ status: 'active', cancelAt: null });
    // Cancelled by the member: stays so. Paused: ended at once, stays ended.
    expect((await rowOf(s, self.membership.id)).cancelAt).not.toBeNull();
    expect((await rowOf(s, paused.membership.id)).status).toBe('canceled');
    expect(mailsTo(renewing.fan.email)).toMatchObject([
      { event: 'closing' },
      { event: 'withdrawn', access: 'renews', date: renewed.periodEnd?.toISOString() },
    ]);
    expect(mailsTo(self.fan.email)[1]).toMatchObject({ event: 'withdrawn', access: 'until' });
    expect(mailsTo(paused.fan.email)).toHaveLength(1);
    expect(closing().map((job) => job.id)).toContain(
      withdrawnMailJobId(closure.id, renewing.membership.id),
    );
    for (const job of closing()) expect(pageClosingMail.safeParse(job.data).success).toBe(true);
    expect(await closureOf(s, closure.id)).toMatchObject({ settledAt: clock });
    expect(await published(s)).not.toBeNull();
    expect(provider.calls.filter((call) => call.method === 'undoCancel')).toHaveLength(1);
    expect(await run(s, closure)).toMatchObject({ status: 'settled' });
  });

  it('withdrawn before the message: renews again and sends nothing', async () => {
    const s = await club();
    const fan = await member(s);
    const closure = await start(s, { sendAt: new Date(clock.getTime() + DAY) });
    await run(s, closure);
    expect((await rowOf(s, fan.membership.id)).cancelAt).not.toBeNull();
    await db.closures.withdraw(s.creatorId, closure.id, {
      at: clock,
      actor: { kind: 'user', userId: s.owner.id },
    });
    clock = new Date(clock.getTime() + 2 * DAY);
    expect(await run(s, closure)).toMatchObject({ status: 'withdrawn', resumed: 1, mailed: 0 });
    expect((await rowOf(s, fan.membership.id)).cancelAt).toBeNull();
    expect(closing()).toEqual([]);
    expect((await closureOf(s, closure.id)).sentAt).toBeNull();
  });

  it('leaves a membership a member acts on to the next run, holding the API’s lock', async () => {
    const connection = new Redis(redisUrl);
    const prefix = `aera-test-${randomUUID()}:action:`;
    const locks = createRedisActionLocks(connection, prefix);
    try {
      const s = await club();
      const fan = await member(s);
      const closure = await start(s);
      // The API holds the membership for the member's action meanwhile.
      const during = await locks.hold(membershipLockKey(fan.membership.id), 60, () =>
        run(s, closure, { locks }),
      );
      expect(during).toEqual({
        held: true,
        value: { status: 'open', canceled: 0, resumed: 0, mailed: 0, busy: 1 },
      });
      expect((await rowOf(s, fan.membership.id)).cancelAt).toBeNull();
      // Its cancellation has not taken effect: no message, not sent, not offline.
      expect(await closureOf(s, closure.id)).toMatchObject({ sentAt: null, completedAt: null });
      expect(logged()).toContain('membership busy; the next run cancels it');

      expect(await run(s, closure, { locks })).toMatchObject({ canceled: 1, mailed: 1 });
      expect((await closureOf(s, closure.id)).sentAt).toEqual(clock);

      // Withdrawn while the member acts: renewed only by the next run, then told.
      await db.closures.withdraw(s.creatorId, closure.id, {
        at: clock,
        actor: { kind: 'user', userId: s.owner.id },
      });
      const busy = await locks.hold(membershipLockKey(fan.membership.id), 60, () =>
        run(s, closure, { locks }),
      );
      expect(busy).toMatchObject({ value: { status: 'withdrawn', busy: 1, mailed: 0 } });
      expect((await closureOf(s, closure.id)).settledAt).toBeNull();
      expect(await run(s, closure, { locks })).toMatchObject({ resumed: 1, mailed: 1 });
      expect(mailsTo(fan.fan.email).map((mail) => mail.access)).toEqual(['until', 'renews']);
    } finally {
      await connection.quit();
    }
  });

  it('queues the e-mails noted lately again, which the queue keeps only once', async () => {
    const s = await club();
    const fan = await member(s);
    const closure = await start(s);
    // A run that stopped between noting and queueing: the queue lost it.
    const lost: QueuedJob<EmailJob>[] = [];
    await run(s, closure, {
      emails: {
        async queue(jobs) {
          lost.push(...jobs);
          throw new Error('queue down');
        },
      },
    }).catch(() => undefined);
    expect(lost).toHaveLength(1);
    expect(closing()).toEqual([]);
    const noted = (await closureMembers(s.tenant, closure.id))[0]?.closingMailedAt;
    expect(noted).toEqual(clock);

    expect(await run(s, closure)).toMatchObject({ mailed: 0 });
    expect(mailsTo(fan.fan.email)).toHaveLength(1);
    await run(s, closure);
    expect(closing()).toHaveLength(1);
    // Past the window it is not queued again.
    clock = new Date(clock.getTime() + MAIL_REQUEUE_MS + 1);
    mails = [];
    await run(s, closure);
    expect(closing()).toEqual([]);
  });

  it('writes to nobody without an address, and notes the e-mail as done', async () => {
    const s = await club();
    const fan = await member(s);
    // A deleted account (F-15): nothing goes to it.
    await client.user.update({
      where: { id: fan.fan.id },
      data: { email: `${fan.fan.id}@deleted.invalid`, anonymizedAt: clock },
    });
    const closure = await start(s);
    expect(await run(s, closure)).toMatchObject({ mailed: 1 });
    expect(closing()).toEqual([]);
    expect((await closureOf(s, closure.id)).sentAt).toEqual(clock);
    expect(logged()).toContain('closure e-mail not sent: nobody to write to');
  });

  it('stops cancelling once the closure is withdrawn during the run', async () => {
    const s = await club();
    const first = await member(s);
    const second = await member(s);
    const closure = await start(s);
    let withdrawn = false;
    const result = await run(s, closure, {
      provider: {
        ...provider,
        async cancelSubscription(input) {
          const done = await provider.cancelSubscription(input);
          if (!withdrawn) {
            withdrawn = true;
            await db.closures.withdraw(s.creatorId, closure.id, {
              at: clock,
              actor: { kind: 'user', userId: s.owner.id },
            });
          }
          return done;
        },
      },
    });
    // One cancelled, then withdrawn: it lets that one renew at once.
    expect(result).toMatchObject({ status: 'withdrawn', canceled: 1, resumed: 1, mailed: 0 });
    for (const fan of [first, second]) {
      expect((await rowOf(s, fan.membership.id)).cancelAt).toBeNull();
    }
    expect(closing()).toEqual([]);
  });

  it('takes up a run that stopped while cancelling, without cancelling twice', async () => {
    const s = await club();
    const noted = await member(s);
    const atProvider = await member(s);
    const closure = await start(s);
    // A run noted the step and stopped before asking the provider.
    await enlistRunning(s.tenant, closure.id, clock);
    expect(await noteMemberStep(s.tenant, closure.id, noted.membership.id, 'canceled', clock)).toBe(
      true,
    );
    // Another reached the provider; its event has not come yet.
    await provider.cancelSubscription({
      id: atProvider.subscriptionId,
      at: 'period_end',
      idempotencyKey: `closure/${closure.id}/${atProvider.membership.id}/cancel`,
    });
    const before = provider.calls.filter((call) => call.method === 'cancelSubscription').length;

    expect(await run(s, closure)).toMatchObject({ status: 'open', canceled: 2, mailed: 2 });
    for (const fan of [noted, atProvider]) {
      const row = await rowOf(s, fan.membership.id);
      expect(row.cancelAt).toEqual(row.periodEnd);
    }
    // Only the one the provider had not cancelled is asked again.
    expect(provider.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(
      before + 1,
    );
    const members = await closureMembers(s.tenant, closure.id);
    expect(members.every((member) => member.canceledAt !== null)).toBe(true);
  });

  it('takes up a withdrawal that stopped, and queues its e-mails again', async () => {
    const s = await club();
    const fan = await member(s);
    const closure = await start(s);
    await run(s, closure);
    await db.closures.withdraw(s.creatorId, closure.id, {
      at: clock,
      actor: { kind: 'user', userId: s.owner.id },
    });
    // A run let it renew at the provider and stopped before noting it.
    await provider.undoCancel({ id: fan.subscriptionId, idempotencyKey: 'undo' });
    await deliver('v1.customer.subscription.updated', fan.subscriptionId);
    const undone = provider.calls.filter((call) => call.method === 'undoCancel').length;

    // This run notes it, then the e-mail queue fails.
    await expect(
      run(s, closure, {
        emails: {
          async queue() {
            throw new Error('queue down');
          },
        },
      }),
    ).rejects.toThrow('queue down');
    expect(provider.calls.filter((call) => call.method === 'undoCancel')).toHaveLength(undone);
    const [noted] = await closureMembers(s.tenant, closure.id);
    expect(noted).toMatchObject({ resumedAt: clock, withdrawnMailedAt: clock });
    expect((await closureOf(s, closure.id)).settledAt).toBeNull();

    // The next run queues it again and settles the closure.
    expect(await run(s, closure)).toEqual({
      status: 'withdrawn',
      canceled: 0,
      resumed: 0,
      mailed: 0,
      busy: 0,
    });
    expect(mailsTo(fan.fan.email).map((mail) => [mail.event, mail.access])).toEqual([
      ['closing', 'until'],
      ['withdrawn', 'renews'],
    ]);
    expect((await closureOf(s, closure.id)).settledAt).toEqual(clock);
  });

  it('keeps the page online when withdrawn just as the last membership ends', async () => {
    const s = await club();
    const fan = await member(s);
    await provider.schedulePause({ id: fan.subscriptionId, months: 1, idempotencyKey: 'p' });
    provider.startPause(fan.subscriptionId);
    await deliver('v1.customer.subscription.paused', fan.subscriptionId);
    const closure = await start(s);
    await run(s, closure);
    clock = new Date(Date.now() + 1000);
    // The creator withdraws while the worker asks whether anyone still pays.
    const result = await run(s, closure, {
      access: {
        async hasPayingMembers() {
          await db.closures.withdraw(s.creatorId, closure.id, {
            at: clock,
            actor: { kind: 'user', userId: s.owner.id },
          });
          return false;
        },
      },
    });
    expect(result).toMatchObject({ status: 'withdrawn' });
    expect(await published(s)).not.toBeNull();
    expect(await closureOf(s, closure.id)).toMatchObject({ completedAt: null, settledAt: null });
    // The next run settles it; the ended membership stays ended, without an e-mail.
    expect(await run(s, closure)).toMatchObject({ status: 'withdrawn', resumed: 0, mailed: 0 });
    expect((await rowOf(s, fan.membership.id)).status).toBe('canceled');
    expect(mailsTo(fan.fan.email).map((mail) => mail.event)).toEqual(['closing']);
    expect((await closureOf(s, closure.id)).settledAt).toEqual(clock);
  });

  it('finds the closures with work left, and knows none it cannot find', async () => {
    const s = await club();
    await member(s);
    const closure = await start(s);
    expect(await sweepClosures(deps())).toMatchObject({ queued: expect.any(Number) });
    expect(queued).toContainEqual({
      id: paymentsClosureJobId(closure.id),
      data: { kind: 'closure', creatorId: s.creatorId, closureId: closure.id },
    });
    expect(
      await runClosure(deps(), { creatorId: s.creatorId, closureId: randomUUID() }),
    ).toMatchObject({ status: 'unknown' });
    expect(logged()).toContain('closure not found');
  });
});
