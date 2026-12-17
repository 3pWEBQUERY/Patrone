import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  attachMembershipCheckout,
  createPrismaClient,
  databaseFromClient,
  enlistTierHolders,
  findMembership,
  findTierClosure,
  noteTierMemberStep,
  openMembership,
  saveProviderPrice,
  setPostRules,
  tierClosureMembers,
  type Database,
  type MembershipRow,
  type PrismaClient,
  type TierClosureRow,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import {
  createRedisActionLocks,
  membershipLockKey,
  type ActionLocks,
  paymentsTierClosureJobId,
  tierClosingMail,
  type EmailJob,
  type PaymentsJob,
  type TierClosingMail,
} from '@aera/email';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import type { CheckoutPlatform } from '../src/checkout.js';
import type { ClosureDeps } from '../src/closures.js';
import {
  runTierClosure,
  sweepTierClosures,
  tierClosingMailJobId,
  tierWithdrawnMailJobId,
} from '../src/tier-closures.js';
import type { QueuedJob } from '../src/data-export.js';
import type { RecoverySettings } from '../src/membership-mail.js';
import { processEvent, type PaymentsDeps } from '../src/payments.js';
import { memoryLocks } from './locks.js';

/**
 * A paid tier deleted while memberships of it run (F-63), against a
 * database, a provider in memory and, for the locks shared with the API,
 * Redis from docker-compose.yml: the closure cancels the memberships of the
 * tier, lets go of changes to it, tells each member once, completes once
 * nobody holds the tier (posts nobody reads become drafts) and, withdrawn,
 * lets renew again only what it cancelled.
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
        throw new Error('A tier closure changes no order');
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

/** A published page with two paid tiers, Basis (5.00) and Plus (9.00), monthly. */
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
  const plan = async (name: string, position: number, amount: number) => {
    const tier = await tenant.tier.create({ data: { creatorId: creator.id, name, position } });
    const price = await tenant.price.create({
      data: { creatorId: creator.id, currency: 'CHF', tierId: tier.id, amount, interval: 'month' },
    });
    const providerPriceId = await provider.createPlanPrice({
      priceId: price.id,
      tierId: tier.id,
      creatorId: creator.id,
      name: 'Mara Nord',
      amount,
      currency: 'CHF',
      interval: 'month',
      idempotencyKey: `price/${price.id}`,
    });
    await saveProviderPrice(tenant, { priceId: price.id, providerPriceId });
    return { tier, price, providerPriceId };
  };
  const basis = await plan('Basis', 0, 500);
  const plus = await plan('Plus', 1, 900);
  return { creatorId: creator.id, owner, tenant, basis, plus };
}

type Club = Awaited<ReturnType<typeof club>>;
type Plan = Club['basis'];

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
async function join(s: Club, on: Plan = s.basis, locale: 'de-CH' | 'en' = 'de-CH') {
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
    tierId: on.tier.id,
    priceId: on.price.id,
    buyer: { kind: 'user', userId: fan.id },
    locale,
    providerCustomerId: customerId,
  });
  const checkout = await provider.createMembershipCheckout({
    subscriptionId: membership.id,
    creatorId: s.creatorId,
    customerId,
    providerPriceId: on.providerPriceId,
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

async function member(s: Club, on: Plan = s.basis, locale: 'de-CH' | 'en' = 'de-CH') {
  const joined = await join(s, on, locale);
  const subscriptionId = await pay(joined.checkoutId);
  return { ...joined, subscriptionId };
}

async function rowOf(s: Club, id: string): Promise<MembershipRow> {
  const row = await findMembership(s.tenant, id);
  if (row === null) throw new Error('membership gone');
  return row;
}

async function closureOf(s: Club, id: string): Promise<TierClosureRow> {
  const row = await findTierClosure(s.tenant, id);
  if (row === null) throw new Error('closure gone');
  return row;
}

const actor = (s: Club) => ({ kind: 'user' as const, userId: s.owner.id });

/** Deletes Basis while members hold it. */
async function start(s: Club): Promise<TierClosureRow> {
  const started = await db.tierClosures.start(s.creatorId, s.basis.tier.id, {
    at: clock,
    actor: actor(s),
  });
  if (started.kind !== 'started') throw new Error(`not started: ${started.kind}`);
  return started.closure;
}

const run = (s: Club, closure: TierClosureRow, overrides: Partial<PaymentsDeps> = {}) =>
  runTierClosure(deps(overrides), { creatorId: s.creatorId, closureId: closure.id });

/** The closure's e-mails queued: those about joining are not its own. */
const closing = (): QueuedJob<EmailJob>[] =>
  mails.filter((job) => job.data.kind === 'tier_closing');

const mailsTo = (email: string): TierClosingMail[] =>
  mails.flatMap((job) =>
    job.data.kind === 'tier_closing' && job.data.to === email ? [job.data] : [],
  );

/** A planned change of a Plus member to Basis at the end of the period. */
async function planChangeToBasis(s: Club, subscriptionId: string) {
  await provider.scheduleSubscriptionChange({
    id: subscriptionId,
    priceId: s.basis.providerPriceId,
    interval: 'month',
    idempotencyKey: `change/${subscriptionId}`,
  });
  await deliver('v1.customer.subscription.updated', subscriptionId);
}

/** Ends memberships cancelled at the end of their period, once it is over. */
async function endAll(
  s: Club,
  fans: readonly { membership: { id: string }; subscriptionId: string }[],
) {
  const ends = await Promise.all(
    fans.map(async (fan) => (await rowOf(s, fan.membership.id)).cancelAt),
  );
  clock = new Date(Math.max(...ends.map((end) => end?.getTime() ?? 0)) + 60_000);
  for (const fan of fans) {
    provider.endCancelled(fan.subscriptionId);
    await deliver('v1.customer.subscription.deleted', fan.subscriptionId);
  }
}

describe('a tier deleted with members (F-63)', () => {
  it('cancels its memberships, drops changes to it, tells each once, then completes', async () => {
    const s = await club();
    const active = await member(s);
    const self = await member(s, s.basis, 'en');
    const paused = await member(s);
    const changing = await member(s, s.plus);
    const stays = await member(s, s.plus);
    const pending = await join(s);
    await provider.cancelSubscription({
      id: self.subscriptionId,
      at: 'period_end',
      idempotencyKey: 'self-cancel',
    });
    await deliver('v1.customer.subscription.updated', self.subscriptionId);
    await provider.schedulePause({ id: paused.subscriptionId, months: 1, idempotencyKey: 'p' });
    provider.startPause(paused.subscriptionId);
    await deliver('v1.customer.subscription.paused', paused.subscriptionId);
    await planChangeToBasis(s, changing.subscriptionId);
    expect((await rowOf(s, changing.membership.id)).changePriceId).toBe(s.basis.price.id);
    // A post for Basis only: its members read it until their membership ends.
    const post = await s.tenant.post.create({
      data: {
        creatorId: s.creatorId,
        title: 'Nur für Basis',
        lockedBody: 'Text',
        status: 'published',
        publishedAt: new Date(clock.getTime() - HOUR),
      },
    });
    await setPostRules(
      s.tenant,
      s.creatorId,
      post.id,
      [{ kind: 'tiers', tierIds: [s.basis.tier.id], availableFrom: null }],
      clock,
    );
    mails = [];

    const closure = await start(s);
    expect(await run(s, closure)).toEqual({
      status: 'open',
      canceled: 2,
      released: 1,
      resumed: 0,
      mailed: 4,
      busy: 0,
      demoted: 0,
    });
    // Active: ends with its paid period. Paused: ends at once. Self-cancelled: as chosen.
    const activeRow = await rowOf(s, active.membership.id);
    expect(activeRow.cancelAt).toEqual(activeRow.periodEnd);
    expect((await rowOf(s, paused.membership.id)).status).toBe('canceled');
    const members = await tierClosureMembers(s.tenant, closure.id);
    const byId = new Map(members.map((row) => [row.subscriptionId, row]));
    expect(byId.get(self.membership.id)?.canceledAt).toBeNull();
    expect(byId.get(active.membership.id)?.canceledAt).toEqual(clock);
    expect(byId.has(pending.membership.id)).toBe(false);
    expect(byId.has(stays.membership.id)).toBe(false);
    // The change to Basis fell away: the member stays on Plus and renews.
    const changed = await rowOf(s, changing.membership.id);
    expect(changed).toMatchObject({ tierId: s.plus.tier.id, changePriceId: null, cancelAt: null });
    expect(byId.get(changing.membership.id)).toMatchObject({ role: 'changing', releasedAt: clock });

    expect(mailsTo(active.fan.email)).toEqual([
      {
        kind: 'tier_closing',
        to: active.fan.email,
        locale: 'de-CH',
        event: 'closing',
        pageName: 'Mara Nord',
        tierName: 'Basis',
        access: 'until',
        date: activeRow.periodEnd?.toISOString(),
        timeZone: 'Europe/Zurich',
        url: 'http://aera.localhost:3000/konto/mitgliedschaften',
      },
    ]);
    expect(mailsTo(self.fan.email)).toMatchObject([{ locale: 'en', access: 'until' }]);
    expect(mailsTo(paused.fan.email)).toMatchObject([{ access: 'ended' }]);
    expect(mailsTo(changing.fan.email)).toMatchObject([
      { event: 'change_dropped', access: 'renews', date: changed.periodEnd?.toISOString() },
    ]);
    expect(mailsTo(stays.fan.email)).toEqual([]);
    for (const job of closing()) expect(tierClosingMail.safeParse(job.data).success).toBe(true);
    expect(closing().map((job) => job.id)).toContain(
      tierClosingMailJobId(closure.id, active.membership.id),
    );

    // The checkout that began before is paid: the member joins the closure and is cancelled.
    const late = await pay(pending.checkoutId);
    expect(await run(s, closure)).toMatchObject({ status: 'open', canceled: 1, mailed: 1 });
    expect(await run(s, closure)).toMatchObject({ status: 'open', canceled: 0, mailed: 0 });
    expect(closing()).toHaveLength(5);
    // Still held: the post stays for its readers.
    expect((await s.tenant.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe(
      'published',
    );

    await endAll(s, [active, self, { membership: pending.membership, subscriptionId: late }]);
    expect(await run(s, closure)).toMatchObject({ status: 'completed', demoted: 1, mailed: 0 });
    expect(await closureOf(s, closure.id)).toMatchObject({ completedAt: clock, settledAt: clock });
    expect(await s.tenant.post.findUniqueOrThrow({ where: { id: post.id } })).toMatchObject({
      status: 'draft',
      demotedWithTierId: s.basis.tier.id,
    });
    expect(await run(s, closure)).toMatchObject({ status: 'settled' });
    expect(provider.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(4);
    expect(provider.calls.filter((call) => call.method === 'releaseSchedule')).toHaveLength(1);
    expect(logged()).toContain('nobody holds the tier; closure done');
  });

  it('cancels a change to the tier that took effect before it was let go of', async () => {
    const s = await club();
    const changing = await member(s, s.plus);
    await planChangeToBasis(s, changing.subscriptionId);
    const closure = await start(s);
    // The member is enlisted with the change planned; the change takes effect at once.
    await db.forCreator(s.creatorId).tierClosureMember.create({
      data: {
        closureId: closure.id,
        subscriptionId: changing.membership.id,
        creatorId: s.creatorId,
        role: 'changing',
        addedAt: clock,
      },
    });
    const applied = provider.applyScheduledChange(changing.subscriptionId);
    await deliver('v1.invoice.paid', applied.invoice.id);
    expect((await rowOf(s, changing.membership.id)).tierId).toBe(s.basis.tier.id);

    expect(await run(s, closure)).toMatchObject({ canceled: 1, released: 0, mailed: 1 });
    const row = await rowOf(s, changing.membership.id);
    expect(row.cancelAt).toEqual(row.periodEnd);
    expect(mailsTo(changing.fan.email)).toMatchObject([{ event: 'closing', access: 'until' }]);
  });

  it('withdrawn: renews what it cancelled, tells the members, and leaves dropped changes gone', async () => {
    const s = await club();
    const renewing = await member(s);
    const self = await member(s);
    const changing = await member(s, s.plus);
    await provider.cancelSubscription({
      id: self.subscriptionId,
      at: 'period_end',
      idempotencyKey: 'self-cancel',
    });
    await deliver('v1.customer.subscription.updated', self.subscriptionId);
    await planChangeToBasis(s, changing.subscriptionId);
    mails = [];

    const closure = await start(s);
    await run(s, closure);
    expect(closing()).toHaveLength(3);
    const withdrawn = await db.tierClosures.withdraw(s.creatorId, s.basis.tier.id, {
      at: clock,
      actor: actor(s),
    });
    expect(withdrawn.kind).toBe('withdrawn');
    expect(await run(s, closure)).toEqual({
      status: 'withdrawn',
      canceled: 0,
      released: 0,
      resumed: 1,
      mailed: 2,
      busy: 0,
      demoted: 0,
    });
    const renewed = await rowOf(s, renewing.membership.id);
    expect(renewed).toMatchObject({ status: 'active', cancelAt: null });
    expect((await rowOf(s, self.membership.id)).cancelAt).not.toBeNull();
    expect((await rowOf(s, changing.membership.id)).changePriceId).toBeNull();
    expect(mailsTo(renewing.fan.email)).toMatchObject([
      { event: 'closing' },
      { event: 'withdrawn', access: 'renews', date: renewed.periodEnd?.toISOString() },
    ]);
    expect(mailsTo(self.fan.email)[1]).toMatchObject({ event: 'withdrawn', access: 'until' });
    expect(mailsTo(changing.fan.email)).toHaveLength(1);
    expect(closing().map((job) => job.id)).toContain(
      tierWithdrawnMailJobId(closure.id, renewing.membership.id),
    );
    for (const job of closing()) expect(tierClosingMail.safeParse(job.data).success).toBe(true);
    expect(await closureOf(s, closure.id)).toMatchObject({ settledAt: clock });
    expect(await run(s, closure)).toMatchObject({ status: 'settled' });
  });

  it('leaves a membership a member acts on to the next run, holding the API’s lock', async () => {
    const connection = new Redis(redisUrl);
    const prefix = `aera-test-${randomUUID()}:action:`;
    const locks = createRedisActionLocks(connection, prefix);
    try {
      const s = await club();
      const fan = await member(s);
      const closure = await start(s);
      const during = await locks.hold(membershipLockKey(fan.membership.id), 60, () =>
        run(s, closure, { locks }),
      );
      expect(during).toMatchObject({ held: true, value: { status: 'open', canceled: 0, busy: 1 } });
      expect((await rowOf(s, fan.membership.id)).cancelAt).toBeNull();
      expect(closing()).toEqual([]);
      expect(await run(s, closure, { locks })).toMatchObject({ canceled: 1, mailed: 1 });
    } finally {
      await connection.quit();
    }
  });

  it('is found by the scheduled run until settled', async () => {
    const s = await club();
    await member(s);
    const closure = await start(s);
    await sweepTierClosures(deps());
    expect(queued).toContainEqual({
      id: paymentsTierClosureJobId(closure.id),
      data: { kind: 'tier_closure', creatorId: s.creatorId, closureId: closure.id },
    });
    expect(
      await runTierClosure(deps(), { creatorId: s.creatorId, closureId: randomUUID() }),
    ).toMatchObject({ status: 'unknown' });
  });

  it('withdrawn while a member acts: waits for the membership, then renews it and tells', async () => {
    const s = await club();
    const fan = await member(s);
    const closure = await start(s);
    expect(await run(s, closure)).toMatchObject({ canceled: 1, mailed: 1 });
    await db.tierClosures.withdraw(s.creatorId, s.basis.tier.id, { at: clock, actor: actor(s) });
    const locks = memoryLocks();
    locks.held.add(membershipLockKey(fan.membership.id));
    expect(await run(s, closure, { locks })).toMatchObject({
      status: 'withdrawn',
      resumed: 0,
      busy: 1,
      mailed: 0,
    });
    expect((await closureOf(s, closure.id)).settledAt).toBeNull();
    expect(logged()).toContain('membership busy; the next run lets it renew');
    locks.held.clear();
    expect(await run(s, closure, { locks })).toMatchObject({ resumed: 1, mailed: 1, busy: 0 });
    expect((await rowOf(s, fan.membership.id)).cancelAt).toBeNull();
    expect((await closureOf(s, closure.id)).settledAt).toEqual(clock);
  });

  it('withdrawn: an ended membership stays ended and hears nothing; a deleted account gets no e-mail', async () => {
    const s = await club();
    const renewing = await member(s);
    const gone = await member(s);
    const paused = await member(s);
    await provider.schedulePause({ id: paused.subscriptionId, months: 1, idempotencyKey: 'p2' });
    provider.startPause(paused.subscriptionId);
    await deliver('v1.customer.subscription.paused', paused.subscriptionId);
    // As a deleted account (F-15): blank, and nobody to write to.
    await client.user.update({
      where: { id: gone.fan.id },
      data: { anonymizedAt: clock, email: `${gone.fan.id}@deleted.invalid` },
    });
    mails = [];

    const closure = await start(s);
    // Three noted, two queued: the deleted account has nobody to write to.
    expect(await run(s, closure)).toMatchObject({ canceled: 3, mailed: 3 });
    expect(closing()).toHaveLength(2);
    expect(logged()).toContain('tier closure e-mail not sent: nobody to write to');
    expect((await rowOf(s, paused.membership.id)).status).toBe('canceled');

    await db.tierClosures.withdraw(s.creatorId, s.basis.tier.id, { at: clock, actor: actor(s) });
    // One noted as told by a run that stopped before it was queued: queued again.
    expect(
      await noteTierMemberStep(s.tenant, closure.id, renewing.membership.id, 'resumed', clock),
    ).toBe(true);
    await provider.undoCancel({ id: renewing.subscriptionId, idempotencyKey: 'undo-renewing' });
    await deliver('v1.customer.subscription.updated', renewing.subscriptionId);
    expect(
      await noteTierMemberStep(
        s.tenant,
        closure.id,
        renewing.membership.id,
        'withdrawn_mailed',
        clock,
      ),
    ).toBe(true);
    expect(await run(s, closure)).toMatchObject({ status: 'withdrawn', resumed: 1, mailed: 1 });
    expect(mailsTo(renewing.fan.email)).toMatchObject([
      { event: 'closing' },
      { event: 'withdrawn', access: 'renews' },
    ]);
    expect(mailsTo(paused.fan.email)).toMatchObject([{ access: 'ended' }]);
    expect((await rowOf(s, paused.membership.id)).status).toBe('canceled');
    expect((await closureOf(s, closure.id)).settledAt).toEqual(clock);
  });

  it('withdrawn before its first run: nothing to undo, settled', async () => {
    const s = await club();
    await member(s);
    const closure = await start(s);
    await db.tierClosures.withdraw(s.creatorId, s.basis.tier.id, { at: clock, actor: actor(s) });
    expect(await run(s, closure)).toEqual({
      status: 'withdrawn',
      canceled: 0,
      released: 0,
      resumed: 0,
      mailed: 0,
      busy: 0,
      demoted: 0,
    });
    expect(provider.calls.filter((call) => call.method === 'cancelSubscription')).toEqual([]);
    expect((await closureOf(s, closure.id)).settledAt).toEqual(clock);
  });

  it('stops where it was withdrawn during the run', async () => {
    const withdrawing = (s: Club): ActionLocks => {
      const inner = memoryLocks();
      return {
        ...inner,
        async hold(key, seconds, work) {
          await db.tierClosures.withdraw(s.creatorId, s.basis.tier.id, {
            at: clock,
            actor: actor(s),
          });
          return inner.hold(key, seconds, work);
        },
      };
    };
    const ofTier = await club();
    await member(ofTier);
    const first = await start(ofTier);
    expect(await run(ofTier, first, { locks: withdrawing(ofTier) })).toMatchObject({
      status: 'withdrawn',
      canceled: 0,
    });
    const ofChange = await club();
    const changing = await member(ofChange, ofChange.plus);
    await planChangeToBasis(ofChange, changing.subscriptionId);
    const second = await start(ofChange);
    expect(await run(ofChange, second, { locks: withdrawing(ofChange) })).toMatchObject({
      status: 'withdrawn',
      released: 0,
    });
    expect((await rowOf(ofChange, changing.membership.id)).changePriceId).toBe(
      ofChange.basis.price.id,
    );
  });

  it('takes up a run that stopped after noting a step, without asking the provider twice', async () => {
    const s = await club();
    const fan = await member(s);
    const changing = await member(s, s.plus);
    await planChangeToBasis(s, changing.subscriptionId);
    const closure = await start(s);
    await enlistTierHolders(s.tenant, closure, clock);
    // The stopped run noted both steps and had the provider cancel one.
    for (const [id, step] of [
      [fan.membership.id, 'canceled'],
      [changing.membership.id, 'released'],
    ] as const) {
      expect(await noteTierMemberStep(s.tenant, closure.id, id, step, clock)).toBe(true);
    }
    await provider.cancelSubscription({
      id: fan.subscriptionId,
      at: 'period_end',
      idempotencyKey: `tier-closure/${closure.id}/${fan.membership.id}/cancel`,
    });
    const calls = provider.calls.filter((call) => call.method === 'cancelSubscription').length;
    expect(await run(s, closure)).toMatchObject({ canceled: 1, released: 1, mailed: 2 });
    expect(provider.calls.filter((call) => call.method === 'cancelSubscription')).toHaveLength(
      calls,
    );
    const row = await rowOf(s, fan.membership.id);
    expect(row.cancelAt).toEqual(row.periodEnd);
    expect((await rowOf(s, changing.membership.id)).changePriceId).toBeNull();
  });
});
