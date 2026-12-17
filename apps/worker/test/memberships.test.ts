import type { RecoverySettings } from '../src/membership-mail.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  attachMembershipCheckout,
  attachProviderSubscription,
  createPrismaClient,
  createPromoCode,
  databaseFromClient,
  findMembership,
  findRecovery,
  loadJournal,
  membershipPayments,
  openMembership,
  openRecoveryOf,
  renewStreamAlertLink,
  reserveChange,
  reservePending,
  saveProviderPrice,
  saveStreamAlertSettings,
  seatsTaken,
  setPostRules,
  type Database,
  type MembershipRow,
  type OrderBuyer,
  type PrismaClient,
  type ProviderEventRow,
  type RecoveryRef,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { addMonths, defaultStreamAlertSettings, formatMoney, money } from '@aera/domain';
import {
  EMAIL_QUEUE,
  membershipNoticeMail,
  PAYMENTS_QUEUE,
  paymentRecoveryMail,
  verifyRecoveryLink,
  type EmailJob,
  type PaymentsJob,
} from '@aera/email';
import {
  decodeMembershipChanged,
  payWithNewMethod,
  ProviderError,
  recoveryCheckoutKey,
  type MembershipChanged,
  type ProviderSubscription,
  type StreamAlertRaised,
} from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { memoryLocks } from './locks.js';
import { yearInZurich, type CheckoutPlatform } from '../src/checkout.js';
import type { QueuedJob } from '../src/data-export.js';
import {
  failedInvoiceOf,
  InvoiceNotBookedYet,
  isFailedRenewal,
  isMembershipEvent,
  joinedMailJobId,
  membershipJournal,
  membershipStateOf,
  membershipsUrl,
  seenChange,
  SETTLE_ROUNDS,
} from '../src/memberships.js';
import { creatorPageUrl, recoveryMailJobId } from '../src/membership-mail.js';
import { processEvent, startPaymentsWorker, type PaymentsDeps } from '../src/payments.js';
import { sendTrialReminder, sweepTrials, trialMailJobId } from '../src/trials.js';
import {
  endExpiredRecovery,
  FAIL_MAIL_LATE_MS,
  payRecovery,
  RECOVERY_PAY_DELAY_MS,
  recoveryCheckoutEvent,
  recoveryPayJobId,
  sweepRecoveries,
} from '../src/recoveries.js';

/**
 * Memberships (section 20) against a database, a provider in memory and,
 * for the queue, Redis from docker-compose.yml: from the provider's events
 * to the member's access, the booking, the planned transfer, the receipt
 * number, the e-mail about joining and the move to a new TWINT mandate.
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

/** Who bears the provider's fees on refunds and disputes, as configured by default (F-67). */
const FEE_BEARERS = { refund: 'platform', dispute: 'platform' } as const;

/** Payment recovery as configured by default (F-66); the link key is a test value. */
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
// The access check runs at the real time: entitlements start when the payment was made.
let clock = new Date();
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });
let mails: QueuedJob<EmailJob>[] = [];
let announced: MembershipChanged[] = [];
let alertsHeard: StreamAlertRaised[] = [];

function deps(overrides: Partial<PaymentsDeps> = {}): PaymentsDeps {
  return {
    db,
    provider,
    orderEvents: {
      async changed() {
        throw new Error('A membership changes no order');
      },
    },
    membershipEvents: {
      async changed(event) {
        announced.push(event);
      },
    },
    jobs: {
      async queue() {
        throw new Error('A membership queues no payments job');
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
    streamAlertEvents: {
      async changed(event) {
        alertsHeard.push(event);
      },
    },
    inbox: { linkKey: RECOVERY.linkKey, events: { async changed() {} } },
    feeBearers: FEE_BEARERS,
    access: createPlatformAccess({ db }),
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
  announced = [];
  alertsHeard = [];
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const logged = () => logLines.join('');

/**
 * A creator's page with two paid tiers, Basis (monthly 5.00, yearly 50.00)
 * and Premium (monthly 15.00), their prices at the provider, a post for all
 * members and one for Premium, and a fan.
 */
async function club(seats: { premium?: number } = {}) {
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
  const basic = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const premium = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Premium', position: 1, seatLimit: seats.premium ?? null },
  });
  const plans = {
    monthly: { tierId: basic.id, amount: 500, interval: 'month' as const },
    yearly: { tierId: basic.id, amount: 5000, interval: 'year' as const },
    premiumMonthly: { tierId: premium.id, amount: 1500, interval: 'month' as const },
  };
  const prices: Record<keyof typeof plans, { id: string; providerId: string }> = {
    monthly: { id: '', providerId: '' },
    yearly: { id: '', providerId: '' },
    premiumMonthly: { id: '', providerId: '' },
  };
  for (const [key, plan] of Object.entries(plans) as [keyof typeof plans, typeof plans.monthly][]) {
    const price = await tenant.price.create({
      data: { creatorId: creator.id, currency: 'CHF', ...plan },
    });
    const providerId = await provider.createPlanPrice({
      priceId: price.id,
      tierId: plan.tierId,
      creatorId: creator.id,
      name: 'Mara Nord',
      amount: plan.amount,
      currency: 'CHF',
      interval: plan.interval,
      idempotencyKey: `price/${price.id}`,
    });
    await saveProviderPrice(tenant, { priceId: price.id, providerPriceId: providerId });
    prices[key] = { id: price.id, providerId };
  }
  const post = async (title: string, rule: 'members' | 'tiers') => {
    const row = await tenant.post.create({
      data: {
        creatorId: creator.id,
        title,
        status: 'published',
        publishedAt: new Date(clock.getTime() - DAY),
      },
    });
    await setPostRules(
      tenant,
      creator.id,
      row.id,
      [{ kind: rule, tierIds: rule === 'tiers' ? [premium.id] : [], availableFrom: null }],
      clock,
    );
    return row;
  };
  const membersPost = await post('Für alle Mitglieder', 'members');
  const premiumPost = await post('Nur Premium', 'tiers');
  const fan = await client.user.create({
    data: { email: `fan-${unique()}@example.test`, locale: 'de-CH' },
  });
  return { creatorId: creator.id, tenant, basic, premium, prices, membersPost, premiumPost, fan };
}

type Club = Awaited<ReturnType<typeof club>>;

const signedIn = (userId: string): OrderBuyer => ({ kind: 'user', userId });
const guest = (email: string): OrderBuyer => ({
  kind: 'guest',
  email,
  claimHash: new Uint8Array(32).fill(counter++ % 256),
});

/** The fan's customer in CHF at the provider. */
function customerOf(userId: string): Promise<string> {
  return provider.createCustomer({
    userId,
    currency: 'CHF',
    email: 'fan@example.test',
    locale: 'de-CH',
    idempotencyKey: `customer/${userId}/CHF`,
  });
}

/** Opens a membership and its checkout as the API does; `note: false` stops before noting it. */
async function join(
  s: Club,
  options: {
    buyer?: OrderBuyer;
    plan?: 'monthly' | 'premiumMonthly';
    customerId?: string;
    note?: boolean;
    promo?: { id: string; percent: number; months: number | null };
    /** A trial code's free days (F-92, point 3). */
    trial?: { id: string; days: number };
  } = {},
): Promise<{ membership: MembershipRow; checkoutId: string; customerId: string }> {
  const buyer = options.buyer ?? signedIn(s.fan.id);
  const plan = options.plan ?? 'monthly';
  const customerId =
    options.customerId ?? (await customerOf(buyer.kind === 'user' ? buyer.userId : randomUUID()));
  const membership = await openMembership(s.tenant, {
    tierId: plan === 'monthly' ? s.basic.id : s.premium.id,
    priceId: s.prices[plan].id,
    buyer,
    locale: 'de-CH',
    providerCustomerId: customerId,
    promoCodeId: options.promo?.id ?? options.trial?.id ?? null,
  });
  const checkout = await provider.createMembershipCheckout({
    subscriptionId: membership.id,
    creatorId: s.creatorId,
    customerId,
    providerPriceId: s.prices[plan].providerId,
    locale: 'de-CH',
    returnUrl: 'http://aera.localhost:3000/mitglied/{CHECKOUT_SESSION_ID}',
    expiresAt: new Date(clock.getTime() + HOUR),
    automaticTax: false,
    excludeTwint: false,
    discount:
      options.promo === undefined
        ? null
        : { percent: options.promo.percent, months: options.promo.months },
    ...(options.trial === undefined ? {} : { trialDays: options.trial.days }),
    idempotencyKey: `membership-checkout/${membership.id}`,
  });
  if (options.note !== false) await attachMembershipCheckout(s.tenant, membership.id, checkout.id);
  return { membership, checkoutId: checkout.id, customerId };
}

async function record(type: string, objectId: string, accountId: string | null = null) {
  const id = `evt_${unique()}`;
  await db.payments.recordEvent({
    id,
    type,
    livemode: false,
    accountId,
    relatedObject: { id: objectId, type: type.split('.').slice(1, -1).join('.') },
    occurredAt: clock,
  });
  return id;
}

/** Records the event and handles it; returns the outcome and the note kept with it. */
async function deliver(type: string, objectId: string, accountId: string | null = null) {
  const id = await record(type, objectId, accountId);
  const outcome = await processEvent(deps(), id);
  const row = await client.stripeEvent.findUniqueOrThrow({ where: { id } });
  return { outcome, note: row.note };
}

/** A fan who joined with the checkout and whose first payment is booked. */
async function member(
  s: Club,
  options: Parameters<typeof join>[1] & { method?: string; fee?: number } = {},
) {
  const joined = await join(s, options);
  const paid = provider.completeMembershipCheckout(joined.checkoutId, {
    kind: 'paid',
    method: options.method ?? 'card',
    fee: options.fee ?? 45,
    at: clock,
  });
  if (paid.subscription === null || paid.invoice === null) throw new Error('not paid');
  expect(await deliver('v1.checkout.session.completed', joined.checkoutId)).toEqual({
    outcome: 'processed',
    note: 'Paid',
  });
  return { ...joined, subscription: paid.subscription, invoice: paid.invoice };
}

async function rowOf(s: Club, id: string): Promise<MembershipRow> {
  const row = await findMembership(s.tenant, id);
  if (row === null) throw new Error('membership gone');
  return row;
}

const canSee = (s: Club, userId: string, postId: string) =>
  createPlatformAccess({ db })
    .canAccess({ kind: 'user', userId }, { creatorId: s.creatorId, type: 'post', id: postId })
    .then((result) => result.allowed);

const subscriptionOf = (id: string): ProviderSubscription => {
  const found = provider.subscriptions.get(id);
  if (found === undefined) throw new Error(`no subscription ${id}`);
  return found;
};

/** What a membership checkout was opened with, for another checkout like it. */
function inputOf(checkoutId: string) {
  const input = provider.membershipCheckoutInputs.get(checkoutId);
  if (input === undefined) throw new Error(`no checkout ${checkoutId}`);
  return input;
}

const setPaymentMethodCalls = () =>
  provider.calls.filter((call) => call.method === 'setPaymentMethod');

describe('membership rules', () => {
  it('knows its events, its links and its e-mail ids', () => {
    for (const type of [
      'v1.invoice.paid',
      'v1.invoice.payment_failed',
      'v1.customer.subscription.updated',
      'v1.customer.subscription.deleted',
      'v1.customer.subscription.paused',
      'v1.customer.subscription.resumed',
      'v1.mandate.updated',
    ]) {
      expect(isMembershipEvent(type), type).toBe(true);
    }
    for (const type of ['v1.checkout.session.completed', 'v1.mandate.created', 'v1.payout.paid']) {
      expect(isMembershipEvent(type), type).toBe(false);
    }
    expect(membershipsUrl('https://aera.example.test')).toBe(
      'https://aera.example.test/konto/mitgliedschaften',
    );
    expect(joinedMailJobId('abc')).toBe('membership_joined_abc');
  });

  it('books an invoice at the standard fee, never at the fee of tips', () => {
    const journal = membershipJournal(
      PLATFORM,
      { creatorId: randomUUID(), providerInvoiceId: 'in_1', amount: 1000, currency: 'CHF' },
      { tax: 81, fee: 59, paidAt: clock },
    );
    expect(journal.idempotencyKey).toBe('invoice:in_1:payment');
    // (1000 − 81) × 5 % = 45.95 → 46.
    expect(
      Object.fromEntries(journal.lines.map((line) => [line.account, line.amount.amount])),
    ).toEqual({
      processor_balance: 1000n,
      payment_fee: -59n,
      tax_payable: -81n,
      platform_fee: -46n,
      creator_payable: -814n,
    });
  });

  it('reads the provider’s subscription in Aera’s terms', async () => {
    const s = await club();
    const start = new Date('2026-12-12T09:00:00.000Z');
    const base: ProviderSubscription = {
      id: 'sub_rules',
      subscriptionId: randomUUID(),
      creatorId: s.creatorId,
      customerId: 'cus_rules',
      status: 'active',
      itemId: 'si_rules',
      priceId: s.prices.monthly.providerId,
      periodStart: start,
      periodEnd: addMonths(start, 1),
      cancelAt: null,
      endedAt: null,
      paymentMethodId: 'pm_rules',
      pendingChange: null,
      couponIds: [],
      trialEnd: null,
      giftUntil: null,
      latestInvoiceId: null,
      schedule: null,
    };
    const statuses = {
      incomplete: 'incomplete',
      incomplete_expired: 'expired',
      trialing: 'active',
      active: 'active',
      past_due: 'past_due',
      unpaid: 'past_due',
      paused: 'paused',
      canceled: 'canceled',
    } as const;
    for (const [status, mapped] of Object.entries(statuses)) {
      const state = await membershipStateOf(
        s.tenant,
        { ...base, status: status as keyof typeof statuses },
        clock,
      );
      expect(state.status, status).toBe(mapped);
    }
    const plain = await membershipStateOf(s.tenant, base, clock);
    expect(plain).toEqual({
      status: 'active',
      priceId: s.prices.monthly.id,
      periodStart: start,
      periodEnd: addMonths(start, 1),
      cancelAt: null,
      endedAt: null,
      providerPaymentMethodId: 'pm_rules',
      pause: null,
      change: null,
      pending: null,
      trialEnd: null,
      giftUntil: null,
      at: clock,
    });

    // A planned pause and change count while the plan runs; a pause that ended does not.
    const pause = {
      key: 'pause_1',
      pausesAt: addMonths(start, 1),
      pauseStatus: 'scheduled' as const,
      resumesAt: addMonths(start, 2),
      resumeStatus: 'scheduled' as const,
    };
    const planned = await membershipStateOf(
      s.tenant,
      {
        ...base,
        schedule: {
          id: 'sched_1',
          status: 'active',
          pause,
          change: { priceId: s.prices.yearly.providerId, startsAt: addMonths(start, 1) },
        },
        pendingChange: {
          priceId: s.prices.premiumMonthly.providerId,
          expiresAt: addMonths(start, 0),
        },
      },
      clock,
    );
    expect(planned).toMatchObject({
      pause: { at: addMonths(start, 1), resumeAt: addMonths(start, 2) },
      change: { priceId: s.prices.yearly.id, at: addMonths(start, 1) },
      pending: { priceId: s.prices.premiumMonthly.id, until: start },
    });
    const resumed = await membershipStateOf(
      s.tenant,
      {
        ...base,
        schedule: {
          id: 'sched_1',
          status: 'active',
          pause: { ...pause, resumeStatus: 'succeeded' },
          change: null,
        },
        pendingChange: { priceId: null, expiresAt: start },
      },
      clock,
    );
    expect(resumed).toMatchObject({ pause: null, change: null, pending: null });
    const released = await membershipStateOf(
      s.tenant,
      {
        ...base,
        schedule: {
          id: 'sched_1',
          status: 'released',
          pause,
          change: { priceId: s.prices.yearly.providerId, startsAt: addMonths(start, 1) },
        },
      },
      clock,
    );
    expect(released).toMatchObject({ pause: null, change: null });

    // A price that is not one of the creator's tier prices cannot be read.
    await expect(
      membershipStateOf(s.tenant, { ...base, priceId: 'price_foreign' }, clock),
    ).rejects.toThrow(/no tier price/);
    await expect(membershipStateOf(s.tenant, { ...base, priceId: null }, clock)).rejects.toThrow(
      /no tier price/,
    );
  });

  it('sees a change that shows on the page, and not one that does not', () => {
    const row = { status: 'active', cancelAt: null, syncedAt: clock } as unknown as MembershipRow;
    expect(seenChange(row, { ...row, syncedAt: new Date(0) })).toBe(false);
    expect(seenChange(row, { ...row, status: 'paused' })).toBe(true);
    expect(seenChange(row, { ...row, cancelAt: clock })).toBe(true);
  });
});

describe('joining', () => {
  it('pays the first invoice: access, booking, transfer, receipt number, e-mail, once', async () => {
    const s = await club();
    expect(await canSee(s, s.fan.id, s.membersPost.id)).toBe(false);
    const { membership, subscription, invoice, checkoutId } = await member(s);
    const row = await rowOf(s, membership.id);
    expect(row).toMatchObject({
      status: 'active',
      providerSubscriptionId: subscription.id,
      paymentMethod: 'card',
      providerPaymentMethodId: subscription.paymentMethodId,
      startedAt: clock,
      tierSince: clock,
      periodEnd: subscription.periodEnd,
      paidThrough: subscription.periodEnd,
      joinedMailedAt: clock,
    });
    expect(await canSee(s, s.fan.id, s.membersPost.id)).toBe(true);
    expect(await canSee(s, s.fan.id, s.premiumPost.id)).toBe(false);

    const [payment, ...more] = await membershipPayments(s.tenant, membership.id);
    expect(more).toEqual([]);
    expect(payment).toMatchObject({
      providerInvoiceId: invoice.id,
      amount: 500,
      priceId: s.prices.monthly.id,
      billingReason: 'subscription_create',
      receiptNumber: expect.stringMatching(new RegExp(`^${yearInZurich(clock)}-\\d{6}$`)),
    });
    if (payment === undefined) throw new Error('no payment');
    const journal = await loadJournal(s.tenant, payment.paymentId);
    expect(
      Object.fromEntries((journal?.lines ?? []).map((line) => [line.account, line.amount.amount])),
    ).toEqual({
      processor_balance: 500n,
      payment_fee: -45n,
      platform_fee: -25n,
      creator_payable: -430n,
    });
    // A new creator's first share waits a week (section 18).
    const transfers = await client.transfer.findMany({ where: { creatorId: s.creatorId } });
    expect(transfers).toEqual([
      expect.objectContaining({
        paymentId: payment.paymentId,
        amount: 430n,
        sourceChargeId: invoice.payment?.chargeId,
        dueAt: new Date(clock.getTime() + 7 * DAY),
      }),
    ]);

    expect(mails).toHaveLength(1);
    const mail = mails[0];
    expect(mail?.id).toBe(joinedMailJobId(membership.id));
    expect(membershipNoticeMail.parse(mail?.data)).toEqual({
      kind: 'membership_notice',
      to: s.fan.email,
      locale: 'de-CH',
      event: 'joined',
      pageName: 'Mara Nord',
      tierName: 'Basis',
      amount: formatMoney(money(500, 'CHF'), 'de-CH'),
      interval: 'month',
      date: subscription.periodEnd?.toISOString(),
      from: null,
      timeZone: 'Europe/Zurich',
      url: 'http://aera.localhost:3000/konto/mitgliedschaften',
      alsoMember: false,
      trial: false,
    });
    expect(announced).toEqual([{ creatorId: s.creatorId, subscriptionId: membership.id }]);

    // The same event again, and the invoice's own: nothing twice.
    expect(await deliver('v1.checkout.session.completed', checkoutId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await deliver('v1.invoice.paid', invoice.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await s.tenant.ledgerTransaction.count()).toBe(1);
    expect(await membershipPayments(s.tenant, membership.id)).toHaveLength(1);
    expect(await client.transfer.count({ where: { creatorId: s.creatorId } })).toBe(1);
    expect(mails).toHaveLength(1);
    expect(announced).toHaveLength(1);
  });

  it('takes the invoice first when it comes before the checkout, and the checkout after it', async () => {
    const s = await club();
    const { membership, checkoutId } = await join(s, { note: false });
    const paid = provider.completeMembershipCheckout(checkoutId, { kind: 'paid', at: clock });
    if (paid.invoice === null || paid.subscription === null) throw new Error('not paid');
    expect(await deliver('v1.invoice.paid', paid.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      providerSubscriptionId: paid.subscription.id,
      providerSessionId: null,
    });
    expect(await deliver('v1.checkout.session.completed', checkoutId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await s.tenant.ledgerTransaction.count()).toBe(1);
    expect(mails).toHaveLength(1);
  });

  it('makes a guest the member with the account of the address they typed (F-64)', async () => {
    const s = await club();
    const email = `gast-${unique()}@example.test`;
    const { membership } = await member(s, { buyer: guest(email) });
    const account = await client.user.findUniqueOrThrow({ where: { email } });
    expect(await rowOf(s, membership.id)).toMatchObject({
      userId: account.id,
      guest: true,
      guestEmail: null,
      status: 'active',
    });
    expect(await canSee(s, account.id, s.membersPost.id)).toBe(true);
    expect(mails.map((mail) => mail.data)).toEqual([
      expect.objectContaining({ kind: 'membership_notice', to: email, event: 'joined' }),
    ]);
  });

  it('warns a member who joins again as a guest that both are billed (F-65)', async () => {
    const s = await club();
    const first = await member(s);
    // As a guest with the member's own address: nothing is checked before the payment.
    const second = await member(s, { buyer: guest(s.fan.email), plan: 'premiumMonthly' });
    expect(await rowOf(s, second.membership.id)).toMatchObject({
      userId: s.fan.id,
      status: 'active',
    });
    expect(await rowOf(s, first.membership.id)).toMatchObject({ status: 'active' });
    expect(mails.map((mail) => membershipNoticeMail.parse(mail.data).alsoMember)).toEqual([
      false,
      true,
    ]);
  });

  it('does not warn when the other membership is cancelled or ended (F-65)', async () => {
    const s = await club();
    const first = await member(s);
    await s.tenant.subscription.update({
      where: { id: first.membership.id },
      data: { cancelAt: new Date(clock.getTime() + 20 * DAY) },
    });
    await member(s, { buyer: guest(s.fan.email) });
    const t = await club();
    const ended = await member(t);
    await t.tenant.subscription.update({
      where: { id: ended.membership.id },
      data: { status: 'canceled', endedAt: clock },
    });
    await member(t, { buyer: guest(t.fan.email) });
    expect(mails.map((mail) => membershipNoticeMail.parse(mail.data).alsoMember)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('leaves a guest’s payment for a person when no account can hold it', async () => {
    const s = await club();
    const { membership, checkoutId } = await join(s, {
      buyer: guest(`gast-${unique()}@example.test`),
    });
    provider.completeMembershipCheckout(checkoutId, { kind: 'paid', at: clock });
    const id = await record('v1.checkout.session.completed', checkoutId);
    const noAccount = { ...db.accounts, accountForPurchase: async () => null };
    expect(await processEvent(deps({ db: { ...db, accounts: noAccount } }), id)).toBe('ignored');
    expect(await client.stripeEvent.findUniqueOrThrow({ where: { id } })).toMatchObject({
      note: 'Needs a look by hand: A guest membership needs the member account',
    });
    expect((await rowOf(s, membership.id)).status).toBe('incomplete');
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
  });

  it('expires a membership whose checkout ran out, and waits while it is open', async () => {
    const s = await club();
    const { membership, checkoutId } = await join(s, { note: false });
    expect(await deliver('v1.checkout.session.expired', checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'The checkout is still open',
    });
    provider.completeMembershipCheckout(checkoutId, { kind: 'expired' });
    expect(await deliver('v1.checkout.session.expired', checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Membership expired',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'expired',
      providerSessionId: checkoutId,
    });
    expect(await deliver('v1.checkout.session.expired', checkoutId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(announced).toEqual([{ creatorId: s.creatorId, subscriptionId: membership.id }]);

    // Another checkout of the membership does not end it.
    const second = await join(s);
    const other = await provider.createMembershipCheckout({
      ...inputOf(second.checkoutId),
      idempotencyKey: `other/${second.membership.id}`,
    });
    provider.completeMembershipCheckout(other.id, { kind: 'expired' });
    expect(await deliver('v1.checkout.session.expired', other.id)).toEqual({
      outcome: 'ignored',
      note: 'The membership does not belong to this checkout',
    });
    expect((await rowOf(s, second.membership.id)).status).toBe('incomplete');
  });

  it('expires a membership whose subscription never got its first payment', async () => {
    const s = await club();
    const customerId = await customerOf(s.fan.id);
    const opened = await openMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.prices.monthly.id,
      buyer: signedIn(s.fan.id),
      locale: 'de-CH',
      providerCustomerId: customerId,
    });
    provider.declineNextPayment();
    const created = await provider.createSubscription({
      subscriptionId: opened.id,
      creatorId: s.creatorId,
      customerId,
      providerPriceId: s.prices.monthly.providerId,
      paymentMethodId: 'pm_saved',
      automaticTax: false,
      idempotencyKey: `subscription/${opened.id}`,
    });
    await attachProviderSubscription(s.tenant, opened.id, created.id);
    expect(await deliver('v1.customer.subscription.updated', created.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect((await rowOf(s, opened.id)).status).toBe('incomplete');
    provider.updateSubscription(created.id, { status: 'incomplete_expired' });
    expect(await deliver('v1.customer.subscription.updated', created.id)).toEqual({
      outcome: 'processed',
      note: 'Membership expired',
    });
    expect(await rowOf(s, opened.id)).toMatchObject({ status: 'expired', startedAt: null });
    expect(await deliver('v1.customer.subscription.deleted', created.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(mails).toEqual([]);
  });
});

describe('joining with a promo code (F-92)', () => {
  async function promo(s: Club, percent: number, months: number | null) {
    const row = await createPromoCode(s.tenant, {
      code: `CODE${unique().toUpperCase()}`.slice(0, 20),
      kind: 'percent',
      percent,
      months,
      trialDays: null,
      tierId: null,
      endsAt: null,
      maxRedemptions: null,
      at: new Date(clock.getTime() - HOUR),
    });
    return { id: row.id, percent, months };
  }

  it('begins a membership at 100 % without a booking and carries it on with each period of nothing', async () => {
    const s = await club();
    const joined = await join(s, { promo: await promo(s, 100, null) });
    const paid = provider.completeMembershipCheckout(joined.checkoutId, {
      kind: 'paid',
      at: clock,
    });
    if (paid.subscription === null || paid.invoice === null) throw new Error('not closed');
    expect(paid.invoice).toMatchObject({ status: 'paid', total: 0, amountPaid: 0, payment: null });
    expect(await deliver('v1.checkout.session.completed', joined.checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, joined.membership.id)).toMatchObject({
      status: 'active',
      startedAt: clock,
      paidThrough: paid.subscription.periodEnd,
      joinedMailedAt: clock,
    });
    expect(await canSee(s, s.fan.id, s.membersPost.id)).toBe(true);
    expect(await membershipPayments(s.tenant, joined.membership.id)).toEqual([]);
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    expect(membershipNoticeMail.parse(mails[0]?.data)).toMatchObject({
      event: 'joined',
      amount: formatMoney(money(0, 'CHF'), 'de-CH'),
    });

    // The invoice's own event, and the same again: nothing twice.
    expect(await deliver('v1.invoice.paid', paid.invoice.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(mails).toHaveLength(1);

    const renewed = provider.renew(paid.subscription.id);
    expect(renewed.invoice.total).toBe(0);
    expect(await deliver('v1.invoice.paid', renewed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect((await rowOf(s, joined.membership.id)).paidThrough).toEqual(
      renewed.subscription.periodEnd,
    );
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    expect(mails).toHaveLength(1);
  });

  it('books a discounted first payment and tells the next amount: discounted while the code runs', async () => {
    const s = await club();
    const { membership, invoice } = await member(s, { promo: await promo(s, 50, 3) });
    expect(invoice.amountPaid).toBe(250);
    const [payment] = await membershipPayments(s.tenant, membership.id);
    expect(payment?.amount).toBe(250);
    expect(membershipNoticeMail.parse(mails[0]?.data).amount).toBe(
      formatMoney(money(250, 'CHF'), 'de-CH'),
    );

    // One month only: the next payment is the full price.
    const other = await club();
    await member(other, { promo: await promo(other, 50, 1) });
    expect(membershipNoticeMail.parse(mails[1]?.data).amount).toBe(
      formatMoney(money(500, 'CHF'), 'de-CH'),
    );
  });

  it('leaves a free invoice that differs from its membership for a person', async () => {
    const s = await club();
    const joined = await join(s, { promo: await promo(s, 100, 1) });
    const paid = provider.completeMembershipCheckout(joined.checkoutId, {
      kind: 'paid',
      at: clock,
    });
    if (paid.invoice === null) throw new Error('not closed');
    provider.invoices.set(paid.invoice.id, { ...paid.invoice, currency: 'EUR' });
    const { note } = await deliver('v1.invoice.paid', paid.invoice.id);
    expect(note).toBe('Needs a look by hand: the invoice differs from its membership');
    expect((await rowOf(s, joined.membership.id)).startedAt).toBeNull();
    expect(logged()).toContain('free invoice differs from its membership');
  });
});

describe('joining with a trial code (F-92, point 3)', () => {
  async function trialCode(s: Club, days: number) {
    const row = await createPromoCode(s.tenant, {
      code: `TRIAL${unique().toUpperCase()}`.slice(0, 20),
      kind: 'trial',
      percent: null,
      months: null,
      trialDays: days,
      tierId: null,
      endsAt: null,
      maxRedemptions: null,
      at: new Date(clock.getTime() - HOUR),
    });
    return { id: row.id, days };
  }

  it('opens everything at once, reminds before the end once and charges the full price then', async () => {
    const s = await club();
    const joined = await join(s, { trial: await trialCode(s, 7) });
    const paid = provider.completeMembershipCheckout(joined.checkoutId, {
      kind: 'paid',
      at: clock,
    });
    if (paid.subscription === null || paid.invoice === null) throw new Error('not closed');
    const trialEnd = new Date(clock.getTime() + 7 * DAY);
    expect(paid.subscription).toMatchObject({ status: 'trialing', trialEnd, periodEnd: trialEnd });
    expect(paid.invoice).toMatchObject({ status: 'paid', total: 0, payment: null });
    expect(await deliver('v1.checkout.session.completed', joined.checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, joined.membership.id)).toMatchObject({
      status: 'active',
      startedAt: clock,
      paidThrough: trialEnd,
      trialEndsAt: trialEnd,
      trialMailedAt: null,
      joinedMailedAt: clock,
    });
    expect(await canSee(s, s.fan.id, s.membersPost.id)).toBe(true);
    expect(await membershipPayments(s.tenant, joined.membership.id)).toEqual([]);
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    // The e-mail about joining tells of the trial and the first payment: the full price.
    expect(membershipNoticeMail.parse(mails[0]?.data)).toMatchObject({
      event: 'joined',
      trial: true,
      date: trialEnd.toISOString(),
      amount: formatMoney(money(500, 'CHF'), 'de-CH'),
    });

    // Not yet: four days before the end.
    clock = new Date(trialEnd.getTime() - 4 * DAY);
    expect(await sweepTrials(deps())).toEqual({ reminders: 0, errors: 0 });
    // Three days before the end, once.
    clock = new Date(trialEnd.getTime() - 3 * DAY + 60_000);
    expect(await sweepTrials(deps())).toEqual({ reminders: 1, errors: 0 });
    expect(mails[1]?.id).toBe(trialMailJobId(joined.membership.id));
    expect(membershipNoticeMail.parse(mails[1]?.data)).toMatchObject({
      event: 'trial_ending',
      date: trialEnd.toISOString(),
      amount: formatMoney(money(500, 'CHF'), 'de-CH'),
      url: membershipsUrl(PLATFORM.webOrigin),
    });
    expect((await rowOf(s, joined.membership.id)).trialMailedAt).toEqual(clock);
    expect(await sweepTrials(deps())).toEqual({ reminders: 0, errors: 0 });
    expect(
      await sendTrialReminder(deps(), { id: joined.membership.id, creatorId: s.creatorId }),
    ).toBe('not_due');
    expect(mails).toHaveLength(2);

    // The end of the trial: the full price is charged and booked.
    clock = trialEnd;
    const renewed = provider.renew(paid.subscription.id, { at: trialEnd });
    expect(renewed.invoice.amountPaid).toBe(500);
    expect(renewed.subscription.status).toBe('active');
    expect(await deliver('v1.invoice.paid', renewed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    const [payment] = await membershipPayments(s.tenant, joined.membership.id);
    expect(payment?.amount).toBe(500);
    expect(await rowOf(s, joined.membership.id)).toMatchObject({
      status: 'active',
      trialEndsAt: trialEnd,
      paidThrough: renewed.subscription.periodEnd,
    });
    expect(mails).toHaveLength(2);
  });

  it('reminds nobody who cancelled, and notes a member without an address as done', async () => {
    const s = await club();
    const canceled = await member(s, { trial: await trialCode(s, 2) });
    await client.subscription.update({
      where: { id: canceled.membership.id },
      data: { cancelAt: new Date(clock.getTime() + 2 * DAY) },
    });
    mails = [];
    expect(await sweepTrials(deps())).toEqual({ reminders: 0, errors: 0 });

    // A trial shorter than the reminder's days is reminded of at once.
    const other = await club();
    const joined = await member(other, { trial: await trialCode(other, 2) });
    // The account was deleted meanwhile (F-15): it receives nothing.
    const nobody = deps({ db: { ...db, mail: { addressesOf: async () => [] } } });
    mails = [];
    expect(
      await sendTrialReminder(nobody, { id: joined.membership.id, creatorId: other.creatorId }),
    ).toBe('nobody');
    expect(mails).toEqual([]);
    expect((await rowOf(other, joined.membership.id)).trialMailedAt).toEqual(clock);
    expect(logged()).toContain('trial reminder not sent');
    expect(await sendTrialReminder(deps(), { id: randomUUID(), creatorId: other.creatorId })).toBe(
      'not_due',
    );
  });

  it('leaves a reminder that fails for the next run', async () => {
    const s = await club();
    const joined = await member(s, { trial: await trialCode(s, 1) });
    const failing = (reason: unknown) =>
      deps({
        emails: {
          async queue() {
            throw reason;
          },
        },
      });
    expect(await sweepTrials(failing(new Error('queue down')))).toMatchObject({ errors: 1 });
    expect(await sweepTrials(failing('queue down'))).toMatchObject({ errors: 1 });
    expect(logged()).toContain('trial reminder failed');
    expect((await rowOf(s, joined.membership.id)).trialMailedAt).toBeNull();
    expect(await sweepTrials(deps())).toMatchObject({ reminders: 1, errors: 0 });
  });
});

describe('a month as a gift (F-92, point 4)', () => {
  it('moves the next payment without a booking, keeps access, reminds of no trial, and charges then', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    const due = subscription.periodEnd ?? clock;
    const until = addMonths(due, 1);
    mails = [];
    const given = await provider.moveNextPayment({
      id: subscription.id,
      idempotencyKey: `membership/${membership.id}/gift/${due.toISOString()}`,
      until,
    });
    expect(given).toMatchObject({ status: 'trialing', periodEnd: until, giftUntil: until });
    expect(await deliver('v1.customer.subscription.updated', subscription.id)).toMatchObject({
      outcome: 'processed',
    });
    // A gift is no trial: Aera's trial stays as it was.
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      periodEnd: until,
      giftUntil: until,
      trialEndsAt: null,
    });

    // The invoice over 0 that comes with it carries the access on to the moved payment.
    const invoiceId = given.latestInvoiceId ?? '';
    expect(provider.invoices.get(invoiceId)).toMatchObject({ status: 'paid', total: 0 });
    expect(await deliver('v1.invoice.paid', invoiceId)).toMatchObject({ outcome: 'processed' });
    expect((await rowOf(s, membership.id)).paidThrough).toEqual(until);
    expect(await membershipPayments(s.tenant, membership.id)).toHaveLength(1);
    expect(await canSee(s, s.fan.id, s.membersPost.id)).toBe(true);
    clock = new Date(until.getTime() - 2 * DAY);
    expect(await sweepTrials(deps())).toEqual({ reminders: 0, errors: 0 });
    expect(mails).toEqual([]);

    // At the moved day the full price is charged and booked.
    clock = until;
    const renewed = provider.renew(subscription.id, { at: until });
    expect(renewed.invoice.amountPaid).toBe(500);
    expect(await deliver('v1.invoice.paid', renewed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await membershipPayments(s.tenant, membership.id)).toHaveLength(2);
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      paidThrough: renewed.subscription.periodEnd,
    });
  });
});

describe('a first payment that fails', () => {
  /** Joins Premium with a stored payment method, as the API does with a TWINT mandate. */
  async function joinWithMandate(s: Club, subscriptionId?: string) {
    const customerId = await customerOf(s.fan.id);
    const opened =
      subscriptionId === undefined
        ? await openMembership(s.tenant, {
            tierId: s.premium.id,
            priceId: s.prices.premiumMonthly.id,
            buyer: signedIn(s.fan.id),
            locale: 'de-CH',
            providerCustomerId: customerId,
          })
        : null;
    provider.declineNextPayment();
    const created = await provider.createSubscription({
      subscriptionId: opened?.id ?? subscriptionId ?? '',
      creatorId: s.creatorId,
      customerId,
      providerPriceId: s.prices.premiumMonthly.providerId,
      paymentMethodId: 'pm_twint_saved',
      automaticTax: false,
      idempotencyKey: `subscription/${opened?.id ?? subscriptionId ?? ''}`,
    });
    if (opened !== null) await attachProviderSubscription(s.tenant, opened.id, created.id);
    const invoiceId = created.latestInvoiceId ?? '';
    return { opened, created, invoiceId };
  }

  it('ends the membership at once and frees its seat; the invoice cannot be paid later', async () => {
    const s = await club({ premium: 1 });
    const { opened, created, invoiceId } = await joinWithMandate(s);
    expect(created.status).toBe('incomplete');
    expect(await seatsTaken(s.tenant, [s.premium.id])).toEqual(new Map([[s.premium.id, 1]]));

    expect(await deliver('v1.invoice.payment_failed', invoiceId)).toEqual({
      outcome: 'processed',
      note: 'Membership expired',
    });
    expect(provider.calls.filter((call) => call.method === 'voidInvoice')).toEqual([
      {
        method: 'voidInvoice',
        input: { id: invoiceId, idempotencyKey: `invoice/${invoiceId}/void-failed-start` },
      },
    ]);
    expect(provider.invoices.get(invoiceId)?.status).toBe('void');
    expect(subscriptionOf(created.id).status).toBe('incomplete_expired');
    expect(await rowOf(s, opened?.id ?? '')).toMatchObject({ status: 'expired', startedAt: null });
    expect((await seatsTaken(s.tenant, [s.premium.id])).get(s.premium.id) ?? 0).toBe(0);
    expect(announced.at(-1)).toEqual({ creatorId: s.creatorId, subscriptionId: opened?.id });
    expect(mails).toEqual([]);

    // Stripe sends the event again, and the subscription's own: nothing more happens.
    const before = provider.calls.length;
    expect(await deliver('v1.invoice.payment_failed', invoiceId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await deliver('v1.customer.subscription.updated', created.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(provider.calls.slice(before).map((call) => call.method)).not.toContain('voidInvoice');
  });

  it('keeps waiting when the provider will not void the invoice', async () => {
    const s = await club();
    const { opened, invoiceId } = await joinWithMandate(s);
    provider.failNext(
      'voidInvoice',
      new ProviderError('rejected', 'The invoice is paid', { code: 'invoice_not_editable' }),
    );
    expect(await deliver('v1.invoice.payment_failed', invoiceId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect((await rowOf(s, opened?.id ?? '')).status).toBe('incomplete');
    expect(provider.invoices.get(invoiceId)?.status).toBe('open');

    provider.failNext('voidInvoice', new ProviderError('unavailable', 'Stripe is away'));
    await expect(deliver('v1.invoice.payment_failed', invoiceId)).rejects.toThrow('Stripe is away');
  });

  it('voids nothing of a subscription that names no membership of Aera', async () => {
    const s = await club();
    const { invoiceId } = await joinWithMandate(s, randomUUID());
    expect(await deliver('v1.invoice.payment_failed', invoiceId)).toEqual({
      outcome: 'ignored',
      note: 'The subscription names a membership Aera does not have',
    });
    expect(provider.invoices.get(invoiceId)?.status).toBe('open');
  });
});

describe('a running membership', () => {
  it('books renewals without e-mail and notes a failed payment for payment recovery', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    const renewed = provider.renew(subscription.id);
    expect(await deliver('v1.invoice.paid', renewed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      paidThrough: renewed.subscription.periodEnd,
      startedAt: clock,
    });
    const payments = await membershipPayments(s.tenant, membership.id);
    expect(payments.map((payment) => payment.billingReason)).toEqual([
      'subscription_cycle',
      'subscription_create',
    ]);
    expect(new Set(payments.map((payment) => payment.receiptNumber)).size).toBe(2);
    expect(mails).toHaveLength(1);

    provider.declineNextPayment();
    const failed = provider.renew(subscription.id);
    expect(await deliver('v1.invoice.payment_failed', failed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Payment failed; payment recovery opened',
    });
    expect((await rowOf(s, membership.id)).status).toBe('past_due');
    expect(await membershipPayments(s.tenant, membership.id)).toHaveLength(2);
    expect(mails.map((job) => job.data.kind)).toEqual(['membership_notice', 'payment_recovery']);
    expect(announced).toHaveLength(3);
  });

  it('settles again when the subscription it was given is older than the provider’s', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    const before = subscriptionOf(subscription.id);
    const renewed = provider.renew(subscription.id);
    // The job read the subscription before the renewal: the first round
    // books nothing new; read again, the second books the renewal.
    const read = provider.retrieveSubscription.bind(provider);
    let reads = 0;
    provider.retrieveSubscription = async (id) => {
      reads += 1;
      return reads === 1 ? before : read(id);
    };
    expect(await deliver('v1.customer.subscription.updated', subscription.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(reads).toBe(3);
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      paidThrough: renewed.subscription.periodEnd,
    });
    const payments = await membershipPayments(s.tenant, membership.id);
    expect(payments.map((payment) => payment.billingReason)).toEqual([
      'subscription_cycle',
      'subscription_create',
    ]);
  });

  it('books an invoice without its own price, period or reason by its subscription', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    const renewed = provider.renew(subscription.id);
    provider.invoices.set(renewed.invoice.id, {
      ...renewed.invoice,
      priceId: null,
      periodStart: null,
      periodEnd: null,
      billingReason: null,
    });
    expect(await deliver('v1.invoice.paid', renewed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect((await membershipPayments(s.tenant, membership.id))[0]).toMatchObject({
      priceId: s.prices.monthly.id,
      billingReason: 'unknown',
      periodStart: renewed.subscription.periodStart,
      periodEnd: renewed.subscription.periodEnd,
    });
  });

  it('pauses as planned and runs on once the payment after the pause is made (F-60)', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    const periodEnd = subscription.periodEnd as Date;
    await provider.schedulePause({ id: subscription.id, months: 1, idempotencyKey: 'pause' });
    expect(await deliver('v1.customer.subscription.updated', subscription.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      pauseAt: periodEnd,
      resumeAt: addMonths(periodEnd, 1),
    });
    provider.startPause(subscription.id);
    await deliver('v1.customer.subscription.paused', subscription.id);
    expect((await rowOf(s, membership.id)).status).toBe('paused');
    const resumed = provider.finishPause(subscription.id);
    expect(await deliver('v1.invoice.paid', resumed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      pauseAt: null,
      resumeAt: null,
      paidThrough: resumed.subscription.periodEnd,
    });
    const seen = announced.length;
    expect(await deliver('v1.customer.subscription.resumed', subscription.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(announced).toHaveLength(seen);
    expect(mails).toHaveLength(1);
  });

  it('moves to a cheaper tier at the end of the period it was planned for (F-61)', async () => {
    const s = await club();
    const { membership, subscription } = await member(s, { plan: 'premiumMonthly' });
    const periodEnd = subscription.periodEnd as Date;
    await reserveChange(s.tenant, membership.id, { priceId: s.prices.monthly.id, at: periodEnd });
    await provider.scheduleSubscriptionChange({
      id: subscription.id,
      priceId: s.prices.monthly.providerId,
      interval: 'month',
      idempotencyKey: 'change',
    });
    await deliver('v1.customer.subscription.updated', subscription.id);
    expect(await rowOf(s, membership.id)).toMatchObject({
      tierId: s.premium.id,
      changePriceId: s.prices.monthly.id,
      changeAt: periodEnd,
    });
    const changed = provider.applyScheduledChange(subscription.id);
    expect(await deliver('v1.invoice.paid', changed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      tierId: s.basic.id,
      priceId: s.prices.monthly.id,
      amount: 500,
      tierSince: periodEnd,
      changePriceId: null,
    });
    expect((await membershipPayments(s.tenant, membership.id))[0]).toMatchObject({
      tierId: s.basic.id,
      amount: 500,
    });
  });

  it('moves to a dearer tier once the difference is paid (F-61)', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    expect(await canSee(s, s.fan.id, s.premiumPost.id)).toBe(false);
    await reservePending(s.tenant, membership.id, {
      priceId: s.prices.premiumMonthly.id,
      until: new Date(clock.getTime() + 23 * HOUR),
    });
    provider.declineNextPayment();
    await provider.changeSubscriptionNow({
      id: subscription.id,
      priceId: s.prices.premiumMonthly.providerId,
      idempotencyKey: 'upgrade',
    });
    await deliver('v1.customer.subscription.updated', subscription.id);
    expect(await rowOf(s, membership.id)).toMatchObject({
      tierId: s.basic.id,
      pendingPriceId: s.prices.premiumMonthly.id,
    });
    const settled = provider.settlePendingChange(subscription.id, true);
    expect(await deliver('v1.invoice.paid', settled.latestInvoiceId ?? '')).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      tierId: s.premium.id,
      priceId: s.prices.premiumMonthly.id,
      pendingPriceId: null,
    });
    expect((await membershipPayments(s.tenant, membership.id))[0]).toMatchObject({
      tierId: s.premium.id,
      amount: 1000,
      billingReason: 'subscription_update',
    });
    expect(await canSee(s, s.fan.id, s.premiumPost.id)).toBe(true);
  });

  it('keeps Aera’s plans when the provider names a change into a full tier', async () => {
    const s = await club({ premium: 1 });
    const other = await client.user.create({ data: { email: `other-${unique()}@example.test` } });
    await member(s, { buyer: signedIn(other.id), plan: 'premiumMonthly' });
    const { membership, subscription } = await member(s);
    await provider.scheduleSubscriptionChange({
      id: subscription.id,
      priceId: s.prices.premiumMonthly.providerId,
      interval: 'month',
      idempotencyKey: 'unplanned',
    });
    expect(await deliver('v1.customer.subscription.updated', subscription.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect((await rowOf(s, membership.id)).changePriceId).toBeNull();
    // The renewal is booked all the same.
    const renewed = provider.renew(subscription.id);
    expect(await deliver('v1.invoice.paid', renewed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      changePriceId: null,
      paidThrough: renewed.subscription.periodEnd,
    });
    expect(logged()).toContain('provider names a change into a full tier');
  });

  it('ends with the period when cancelled', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    await provider.cancelSubscription({
      id: subscription.id,
      at: 'period_end',
      idempotencyKey: 'cancel',
    });
    await deliver('v1.customer.subscription.updated', subscription.id);
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      cancelAt: subscription.periodEnd,
    });
    provider.endCancelled(subscription.id);
    await deliver('v1.customer.subscription.deleted', subscription.id);
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'canceled',
      endedAt: subscription.periodEnd,
    });
    expect(announced).toHaveLength(3);
  });
});

describe('stream alerts (section 25)', () => {
  const streaming = (s: Club) =>
    renewStreamAlertLink(s.tenant, { tokenHash: randomBytes(32), at: clock, mainCurrency: 'CHF' });

  const alertsOf = (s: Club) =>
    s.tenant.streamAlert.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, kind: true, paymentId: true },
    });

  it('raises the alert of a new member at the first payment only, once', async () => {
    const s = await club();
    await streaming(s);
    const { membership, subscription, invoice, checkoutId } = await member(s);
    const [first] = await membershipPayments(s.tenant, membership.id);
    const alerts = await alertsOf(s);
    expect(alerts).toEqual([
      { id: expect.any(String), kind: 'member', paymentId: first?.paymentId },
    ]);
    expect(alertsHeard).toEqual([{ creatorId: s.creatorId, alertId: alerts[0]?.id }]);

    // The first payment's events again: nothing more.
    await deliver('v1.invoice.paid', invoice.id);
    await deliver('v1.checkout.session.completed', checkoutId);
    expect(await alertsOf(s)).toHaveLength(1);

    // A renewal is no new member.
    const renewed = provider.renew(subscription.id);
    expect((await deliver('v1.invoice.paid', renewed.invoice.id)).outcome).toBe('processed');
    expect(await membershipPayments(s.tenant, membership.id)).toHaveLength(2);
    expect(await alertsOf(s)).toHaveLength(1);
    expect(alertsHeard).toHaveLength(1);
  });

  it('raises none with «Neues Mitglied» off, or without a link for a browser source', async () => {
    const s = await club();
    await member(s);
    expect(await alertsOf(s)).toEqual([]);

    await streaming(s);
    await saveStreamAlertSettings(
      s.tenant,
      { ...defaultStreamAlertSettings('CHF'), member: false },
      { imageMaxBytes: 2_097_152, soundMaxBytes: 1_048_576, soundMaxSeconds: 10 },
    );
    const other = await client.user.create({ data: { email: `fan-${unique()}@example.test` } });
    await member(s, { buyer: signedIn(other.id) });
    expect(await alertsOf(s)).toEqual([]);
    expect(alertsHeard).toEqual([]);
  });
});

describe('payment recovery (section 21)', () => {
  /** A member whose renewal at the end of the paid month is refused; the worker hears of it. */
  async function failRenewal(s: Club) {
    const joined = await member(s);
    clock = renewalOf(joined.subscription);
    provider.declineNextPayment();
    const failed = provider.renew(joined.subscription.id, { at: clock });
    const handled = await deliver('v1.invoice.payment_failed', failed.invoice.id);
    return { ...joined, failed, handled };
  }

  function renewalOf(subscription: ProviderSubscription): Date {
    if (subscription.periodEnd === null) throw new Error('no period');
    return subscription.periodEnd;
  }

  /** The one access check, at a given moment. */
  const canSeeAt = (s: Club, postId: string, at: Date) =>
    createPlatformAccess({ db, now: () => at })
      .canAccess(
        { kind: 'user', userId: s.fan.id },
        { creatorId: s.creatorId, type: 'post', id: postId },
      )
      .then((result) => result.allowed);

  async function openOf(s: Club, subscriptionId: string) {
    const recovery = await openRecoveryOf(s.tenant, subscriptionId);
    if (recovery === null) throw new Error('no open recovery');
    return recovery;
  }

  const mailsOf = (recoveryId: string) =>
    mails.filter((job) => job.data.kind === 'payment_recovery' && job.id.endsWith(recoveryId));

  it('opens with the failure, keeps access to the deadline and sends the link once', async () => {
    const s = await club();
    const { membership, failed, handled } = await failRenewal(s);
    expect(handled).toEqual({
      outcome: 'processed',
      note: 'Payment failed; payment recovery opened',
    });
    const recovery = await openOf(s, membership.id);
    expect(recovery).toMatchObject({
      providerInvoiceId: failed.invoice.id,
      amount: 500,
      currency: 'CHF',
      attemptCount: 1,
      failureCode: 'card_declined',
      continuesPaidTime: true,
      firstFailedAt: clock,
      deadline: new Date(clock.getTime() + 7 * DAY),
      failMailedAt: clock,
    });
    expect((await rowOf(s, membership.id)).status).toBe('past_due');
    // Access runs to the deadline, not further.
    expect(await canSeeAt(s, s.membersPost.id, new Date(recovery.deadline.getTime() - HOUR))).toBe(
      true,
    );
    expect(
      await canSeeAt(s, s.membersPost.id, new Date(recovery.deadline.getTime() + 60_000)),
    ).toBe(false);
    const [mail] = mailsOf(recovery.id);
    expect(mail?.id).toBe(recoveryMailJobId(recovery.id, 'failed'));
    const data = paymentRecoveryMail.parse(mail?.data);
    expect(data).toMatchObject({
      to: s.fan.email,
      locale: 'de-CH',
      event: 'failed',
      pageName: 'Mara Nord',
      tierName: 'Basis',
      amount: formatMoney(money(500, 'CHF'), 'de-CH'),
      deadline: recovery.deadline.toISOString(),
      daysLeft: 7,
      keepsAccess: true,
      timeZone: 'Europe/Zurich',
    });
    const url = new URL(data.url);
    expect(url.origin + url.pathname).toBe('http://aera.localhost:3000/zahlung');
    expect(verifyRecoveryLink(RECOVERY.linkKey, url.hash.replace('#token=', ''))).toEqual({
      recoveryId: recovery.id,
      creatorId: s.creatorId,
    });

    // The provider's next attempt fails too: the facts move on; deadline and e-mail stay.
    clock = new Date(clock.getTime() + 3 * DAY);
    provider.retryInvoice(failed.invoice.id, { fails: true, failureCode: 'insufficient_funds' });
    expect(await deliver('v1.invoice.payment_failed', failed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Payment failed again; payment recovery updated',
    });
    expect(await openOf(s, membership.id)).toMatchObject({
      id: recovery.id,
      attemptCount: 2,
      failureCode: 'insufficient_funds',
      lastFailedAt: clock,
      deadline: recovery.deadline,
    });
    expect(mailsOf(recovery.id)).toHaveLength(1);
  });

  it('opens from the subscription’s event too, which may come first', async () => {
    const s = await club();
    const joined = await member(s);
    clock = renewalOf(joined.subscription);
    provider.declineNextPayment();
    const failed = provider.renew(joined.subscription.id, { at: clock });
    expect(await deliver('v1.customer.subscription.updated', joined.subscription.id)).toEqual({
      outcome: 'processed',
      note: 'Payment failed; payment recovery opened',
    });
    const recovery = await openOf(s, joined.membership.id);
    expect(recovery.providerInvoiceId).toBe(failed.invoice.id);
    expect(await deliver('v1.invoice.payment_failed', failed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Payment failed again; payment recovery updated',
    });
    expect(await openOf(s, joined.membership.id)).toMatchObject({
      id: recovery.id,
      attemptCount: 1,
      deadline: recovery.deadline,
    });
    expect(mailsOf(recovery.id)).toHaveLength(1);
    // A further event about the subscription changes nothing.
    expect(await deliver('v1.customer.subscription.updated', joined.subscription.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
  });

  it('is recovered when a later attempt pays, and access runs on', async () => {
    const s = await club();
    const { membership, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    clock = new Date(clock.getTime() + 3 * DAY);
    const retried = provider.retryInvoice(failed.invoice.id, { at: clock });
    expect(await deliver('v1.invoice.paid', failed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await openRecoveryOf(s.tenant, membership.id)).toBeNull();
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({
      status: 'recovered',
      lossReason: null,
    });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      paidThrough: retried.subscription.periodEnd,
    });
    expect(await canSeeAt(s, s.membersPost.id, new Date(clock.getTime() + 20 * DAY))).toBe(true);
  });

  it('takes the new payment method from its checkout and pays with it if the page did not', async () => {
    const s = await club();
    const { membership, subscription, customerId } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    const checkout = await provider.createRecoveryCheckout({
      recoveryId: recovery.id,
      creatorId: s.creatorId,
      customerId,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: 'http://aera.localhost:3000/zahlung',
      expiresAt: new Date(clock.getTime() + HOUR),
      excludeTwint: false,
      idempotencyKey: `recovery/${recovery.id}/checkout`,
    });
    clock = new Date(clock.getTime() + HOUR);
    const done = provider.completeRecoveryCheckout(checkout.id, { kind: 'set_up' });
    const queued: QueuedJob<PaymentsJob>[] = [];
    const withJobs = deps({
      jobs: {
        async queue(jobs) {
          queued.push(...jobs);
        },
      },
    });
    const eventId = await record('v1.checkout.session.completed', checkout.id);
    expect(await processEvent(withJobs, eventId)).toBe('processed');
    expect(subscriptionOf(subscription.id).paymentMethodId).toBe(done.setup?.paymentMethodId);
    expect(queued).toEqual([
      {
        id: recoveryPayJobId(checkout.id),
        data: {
          kind: 'recovery_pay',
          creatorId: s.creatorId,
          recoveryId: recovery.id,
          checkoutId: checkout.id,
          since: clock.toISOString(),
        },
        delay: RECOVERY_PAY_DELAY_MS,
      },
    ]);
    const job = queued[0]?.data;
    if (job?.kind !== 'recovery_pay') throw new Error('no payment job');

    clock = new Date(clock.getTime() + RECOVERY_PAY_DELAY_MS);
    expect(await payRecovery(withJobs, job)).toBe('paid');
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({ status: 'recovered' });
    expect((await rowOf(s, membership.id)).status).toBe('active');
    const pays = provider.calls.filter((call) => call.method === 'payInvoice');
    expect(pays.map((call) => (call.input as { idempotencyKey: string }).idempotencyKey)).toEqual([
      `${recoveryCheckoutKey(recovery.id, checkout.id)}/pay/off`,
    ]);
    // Nothing left to pay a second time.
    expect(await payRecovery(withJobs, job)).toBe('closed');
  });

  it('keeps the newer state when a job that read the subscription earlier stores last', async () => {
    const s = await club();
    const { membership, subscription, customerId, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    const checkout = await provider.createRecoveryCheckout({
      recoveryId: recovery.id,
      creatorId: s.creatorId,
      customerId,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: 'http://aera.localhost:3000/zahlung',
      expiresAt: new Date(clock.getTime() + HOUR),
      excludeTwint: false,
      idempotencyKey: `recovery/${recovery.id}/checkout`,
    });
    clock = new Date(clock.getTime() + HOUR);
    provider.completeRecoveryCheckout(checkout.id, { kind: 'set_up' });
    // The worker moves the subscription to the new method and holds what the
    // provider answered: still past due. Before it stores that, the page pays
    // with the new method, and the job of that payment's event stores first.
    const moveTo = provider.setPaymentMethod.bind(provider);
    let held: ProviderSubscription | null = null;
    provider.setPaymentMethod = async (input) => {
      const moved = await moveTo(input);
      held = moved;
      const paid = await provider.payInvoice({
        id: failed.invoice.id,
        paymentMethodId: input.paymentMethodId,
        mandateId: null,
        onSession: true,
        idempotencyKey: `${recoveryCheckoutKey(recovery.id, checkout.id)}/pay/on`,
      });
      expect(paid.outcome).toBe('paid');
      expect(await deliver('v1.invoice.paid', failed.invoice.id)).toEqual({
        outcome: 'processed',
        note: 'Paid',
      });
      expect((await rowOf(s, membership.id)).status).toBe('active');
      return moved;
    };
    const eventId = await record('v1.checkout.session.completed', checkout.id);
    expect(await processEvent(deps({ jobs: { async queue() {} } }), eventId)).toBe('processed');
    expect(held).toMatchObject({ status: 'past_due' });
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({ status: 'recovered' });
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      paidThrough: subscriptionOf(subscription.id).periodEnd,
    });
    expect(await canSeeAt(s, s.membersPost.id, new Date(clock.getTime() + 20 * DAY))).toBe(true);
  });

  it('fails the job, for BullMQ to try again, while the subscription keeps changing', async () => {
    const s = await club();
    const { membership, subscription } = await member(s);
    const read = provider.retrieveSubscription.bind(provider);
    let reads = 0;
    provider.retrieveSubscription = async (id) => {
      reads += 1;
      return { ...(await read(id)), paymentMethodId: `pm_mem_moving${reads}` };
    };
    const id = await record('v1.customer.subscription.updated', subscription.id);
    await expect(processEvent(deps(), id)).rejects.toThrow(
      `Subscription ${subscription.id} kept changing while it was settled`,
    );
    // The event's own read, then one after each round.
    expect(reads).toBe(1 + SETTLE_ROUNDS);
    expect(await db.payments.event(id)).toMatchObject({ status: 'failed', attempts: 1 });
    provider.retrieveSubscription = read;
    expect(await processEvent(deps(), id)).toBe('processed');
    expect(await rowOf(s, membership.id)).toMatchObject({
      status: 'active',
      providerPaymentMethodId: subscriptionOf(subscription.id).paymentMethodId,
    });
  });

  it('leaves it to the page when a payment with the new method failed since', async () => {
    const s = await club();
    const { membership, subscription, customerId, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    const checkout = await provider.createRecoveryCheckout({
      recoveryId: recovery.id,
      creatorId: s.creatorId,
      customerId,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: 'http://aera.localhost:3000/zahlung',
      expiresAt: new Date(clock.getTime() + HOUR),
      excludeTwint: false,
      idempotencyKey: `recovery/${recovery.id}/checkout`,
    });
    clock = new Date(clock.getTime() + HOUR);
    const done = provider.completeRecoveryCheckout(checkout.id, {
      kind: 'set_up',
      behaviour: 'declines',
    });
    const since = clock.toISOString();
    // The page pays with the fan present and the new card is refused as well.
    const paid = await payWithNewMethod(provider, {
      providerSubscriptionId: subscription.id,
      providerInvoiceId: failed.invoice.id,
      paymentMethodId: done.setup?.paymentMethodId ?? '',
      mandateId: null,
      onSession: true,
      key: recoveryCheckoutKey(recovery.id, checkout.id),
    });
    expect(paid.outcome).toBe('declined');
    expect((await deliver('v1.invoice.payment_failed', failed.invoice.id)).note).toBe(
      'Payment failed again; payment recovery updated',
    );
    expect(
      await payRecovery(deps(), {
        kind: 'recovery_pay',
        creatorId: s.creatorId,
        recoveryId: recovery.id,
        checkoutId: checkout.id,
        since,
      }),
    ).toBe('tried');
    expect(provider.calls.filter((call) => call.method === 'payInvoice')).toHaveLength(1);
  });

  it('reminds before the deadline and ends the membership at it, with the e-mail about the end', async () => {
    const s = await club();
    const { membership, subscription, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);

    clock = new Date(recovery.deadline.getTime() - 2 * DAY - HOUR);
    await sweepRecoveries(deps());
    expect(mailsOf(recovery.id).map((job) => job.id)).toEqual([
      recoveryMailJobId(recovery.id, 'failed'),
    ]);
    clock = new Date(recovery.deadline.getTime() - 2 * DAY + HOUR);
    await sweepRecoveries(deps());
    await sweepRecoveries(deps());
    const sent = mailsOf(recovery.id);
    expect(sent.map((job) => job.id)).toEqual([
      recoveryMailJobId(recovery.id, 'failed'),
      recoveryMailJobId(recovery.id, 'reminder'),
    ]);
    expect(paymentRecoveryMail.parse(sent[1]?.data)).toMatchObject({
      event: 'reminder',
      daysLeft: 2,
    });

    clock = recovery.deadline;
    await sweepRecoveries(deps());
    expect(provider.invoices.get(failed.invoice.id)?.status).toBe('void');
    expect(subscriptionOf(subscription.id).status).toBe('canceled');
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({
      status: 'lost',
      lossReason: 'deadline',
      closedAt: clock,
      endMailedAt: clock,
    });
    expect((await rowOf(s, membership.id)).status).toBe('canceled');
    expect(await canSeeAt(s, s.membersPost.id, clock)).toBe(false);
    const ended = mailsOf(recovery.id).at(-1);
    expect(ended?.id).toBe(recoveryMailJobId(recovery.id, 'ended'));
    const slug = (await client.creator.findUniqueOrThrow({ where: { id: s.creatorId } })).slug;
    expect(paymentRecoveryMail.parse(ended?.data)).toMatchObject({
      event: 'ended',
      url: `http://${slug}.aera.localhost:3000/`,
    });
    // The keys keep a repeat from doing anything twice.
    const voids = provider.calls.filter((call) => call.method === 'voidInvoice');
    expect(voids.map((call) => (call.input as { idempotencyKey: string }).idempotencyKey)).toEqual([
      `recovery/${recovery.id}/void`,
    ]);
    await sweepRecoveries(deps());
    expect(mailsOf(recovery.id)).toHaveLength(3);
  });

  it('is lost when the provider gives the invoice up first, with the e-mail about the end', async () => {
    const s = await club();
    const { membership, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    clock = new Date(clock.getTime() + 2 * DAY);
    await provider.voidInvoice({ id: failed.invoice.id, idempotencyKey: 'provider-gives-up' });
    expect(await deliver('v1.invoice.voided', failed.invoice.id)).toEqual({
      outcome: 'processed',
      note: 'Payment recovery lost',
    });
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({
      status: 'lost',
      lossReason: 'provider',
    });
    // Nothing paid beyond the month before: access ended with it.
    expect(await canSeeAt(s, s.membersPost.id, clock)).toBe(false);
    expect(mailsOf(recovery.id).map((job) => job.id)).toEqual([
      recoveryMailJobId(recovery.id, 'failed'),
      recoveryMailJobId(recovery.id, 'ended'),
    ]);
  });

  it('sends a first e-mail its event left unsent', async () => {
    const s = await club();
    const joined = await member(s);
    clock = renewalOf(joined.subscription);
    provider.declineNextPayment();
    const failed = provider.renew(joined.subscription.id, { at: clock });
    const eventId = await record('v1.invoice.payment_failed', failed.invoice.id);
    const queueDown = deps({
      emails: {
        async queue() {
          throw new Error('e-mail queue down');
        },
      },
    });
    await expect(processEvent(queueDown, eventId)).rejects.toThrow('e-mail queue down');
    const recovery = await openOf(s, joined.membership.id);
    expect(recovery.failMailedAt).toBeNull();

    clock = new Date(recovery.createdAt.getTime() + FAIL_MAIL_LATE_MS - 1);
    await sweepRecoveries(deps());
    expect(mailsOf(recovery.id)).toEqual([]);
    clock = new Date(recovery.createdAt.getTime() + FAIL_MAIL_LATE_MS);
    await sweepRecoveries(deps());
    expect(mailsOf(recovery.id).map((job) => job.id)).toEqual([
      recoveryMailJobId(recovery.id, 'failed'),
    ]);
    expect((await findRecovery(s.tenant, recovery.id))?.failMailedAt).toEqual(clock);
  });

  // ── What goes otherwise ──────────────────────────────────────────────

  /** Deps whose payments queue keeps what it is given. */
  function withQueue(queued: QueuedJob<PaymentsJob>[], overrides: Partial<PaymentsDeps> = {}) {
    return deps({
      jobs: {
        async queue(jobs) {
          queued.push(...jobs);
        },
      },
      ...overrides,
    });
  }

  async function deliverWith(d: PaymentsDeps, type: string, objectId: string) {
    const id = await record(type, objectId);
    const outcome = await processEvent(d, id);
    const row = await client.stripeEvent.findUniqueOrThrow({ where: { id } });
    return { outcome, note: row.note };
  }

  function recoveryCheckout(s: Club, recoveryId: string, customerId: string) {
    return provider.createRecoveryCheckout({
      recoveryId,
      creatorId: s.creatorId,
      customerId,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: 'http://aera.localhost:3000/zahlung',
      expiresAt: new Date(clock.getTime() + HOUR),
      excludeTwint: false,
      idempotencyKey: `recovery/${recoveryId}/checkout/${unique()}`,
    });
  }

  const payJob = (s: Club, recoveryId: string, checkoutId: string, since: Date) =>
    ({
      kind: 'recovery_pay',
      creatorId: s.creatorId,
      recoveryId,
      checkoutId,
      since: since.toISOString(),
    }) as const;

  const callsOf = (method: string) => provider.calls.filter((call) => call.method === method);

  /** The sweep over the given recoveries only: the database holds those of other tests too. */
  function sweepOf(lists: {
    readonly expired?: readonly RecoveryRef[];
    readonly ended?: readonly RecoveryRef[];
  }) {
    return sweepRecoveries(
      deps({
        db: {
          ...db,
          recoveries: {
            ...db.recoveries,
            unmailedFailures: async () => [],
            dueReminders: async () => [],
            expired: async () => [...(lists.expired ?? [])],
            unmailedEnds: async () => [...(lists.ended ?? [])],
          },
        },
      }),
    );
  }

  it('takes no checkout that is open, expired, set nothing up or names no recovery of Aera', async () => {
    const s = await club();
    const { membership, customerId, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    const checkout = await recoveryCheckout(s, recovery.id, customerId);
    const queued: QueuedJob<PaymentsJob>[] = [];
    const d = withQueue(queued);
    expect(await deliverWith(d, 'v1.checkout.session.completed', checkout.id)).toEqual({
      outcome: 'ignored',
      note: 'The checkout is still open',
    });
    const event: ProviderEventRow = {
      id: `evt_${unique()}`,
      type: 'v1.checkout.session.completed',
      livemode: false,
      accountId: null,
      relatedObjectId: checkout.id,
      relatedObjectType: 'checkout.session',
      occurredAt: clock,
      receivedAt: clock,
      status: 'received',
      attempts: 0,
      note: null,
    };
    const complete = { ...checkout, status: 'complete' as const };
    expect(await recoveryCheckoutEvent(d, event, { ...complete, recoveryId: null })).toEqual({
      outcome: 'ignored',
      note: 'The checkout belongs to no payment recovery',
    });
    for (const odd of [{ recoveryId: randomUUID() }, { creatorId: randomUUID() }]) {
      expect(await recoveryCheckoutEvent(d, event, { ...complete, ...odd })).toEqual({
        outcome: 'ignored',
        note: 'The checkout names a payment recovery Aera does not have',
      });
    }
    expect(await recoveryCheckoutEvent(d, event, complete)).toEqual({
      outcome: 'ignored',
      note: 'The checkout set up no payment method',
    });
    expect(logged()).toContain('checkout for a new payment method set none up');
    provider.completeRecoveryCheckout(checkout.id, { kind: 'expired' });
    expect(await deliverWith(d, 'v1.checkout.session.completed', checkout.id)).toEqual({
      outcome: 'processed',
      note: 'Checkout for a new payment method expired',
    });

    // Recovered meanwhile: a later checkout moves nothing.
    const later = await recoveryCheckout(s, recovery.id, customerId);
    provider.retryInvoice(failed.invoice.id, { at: clock });
    await deliver('v1.invoice.paid', failed.invoice.id);
    provider.completeRecoveryCheckout(later.id, { kind: 'set_up' });
    expect(await deliverWith(d, 'v1.checkout.session.completed', later.id)).toEqual({
      outcome: 'processed',
      note: 'The payment recovery is closed',
    });
    expect(queued).toEqual([]);
    expect(setPaymentMethodCalls()).toEqual([]);
  });

  it('pays without the fan only what nothing else paid, tried or keeps waiting for', async () => {
    const s = await club();
    const { membership, customerId, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    const since = new Date(clock.getTime() + HOUR);
    clock = since;

    // A checkout that set nothing up, or that belongs to another recovery, gives no method.
    const open = await recoveryCheckout(s, recovery.id, customerId);
    expect(await payRecovery(deps(), payJob(s, recovery.id, open.id, since))).toBe('no_method');
    expect(logged()).toContain('checkout of a recovery payment has no payment method for it');

    // The fan confirms with their bank on the page: the worker leaves it waiting.
    const checkout = await recoveryCheckout(s, recovery.id, customerId);
    const done = provider.completeRecoveryCheckout(checkout.id, {
      kind: 'set_up',
      behaviour: 'needs_action',
    });
    const methodId = done.setup?.paymentMethodId ?? '';
    const onPage = await payWithNewMethod(provider, {
      providerSubscriptionId: failed.subscription.id,
      providerInvoiceId: failed.invoice.id,
      paymentMethodId: methodId,
      mandateId: null,
      onSession: true,
      key: recoveryCheckoutKey(recovery.id, checkout.id),
    });
    expect(onPage.outcome).toBe('requires_action');
    const job = payJob(s, recovery.id, checkout.id, since);
    expect(await payRecovery(deps(), job)).toBe('tried');
    expect(callsOf('payInvoice')).toHaveLength(1);

    // The confirmation fails; paid without the fan, the method is refused too.
    provider.confirmInvoicePayment(failed.invoice.id, false);
    clock = new Date(clock.getTime() + RECOVERY_PAY_DELAY_MS);
    expect(await payRecovery(deps(), job)).toBe('declined');
    expect(await openOf(s, membership.id)).toMatchObject({
      id: recovery.id,
      lastFailedAt: clock,
      failureCode: 'authentication_required',
    });
    // That failure is a try since the checkout: the job does nothing more.
    expect(await payRecovery(deps(), job)).toBe('tried');

    // A refusal of the request itself is left to the page and the provider's retry.
    const second = await recoveryCheckout(s, recovery.id, customerId);
    provider.completeRecoveryCheckout(second.id, { kind: 'set_up' });
    clock = new Date(clock.getTime() + HOUR);
    const secondJob = payJob(s, recovery.id, second.id, clock);
    clock = new Date(clock.getTime() + RECOVERY_PAY_DELAY_MS);
    provider.failNext(
      'payInvoice',
      new ProviderError('rejected', 'The payment method cannot be used', {
        code: 'payment_method_unactivated',
      }),
    );
    expect(await payRecovery(deps(), secondJob)).toBe('tried');
    expect(logged()).toContain('recovery invoice could not be paid');
    provider.failNext('payInvoice', new ProviderError('unavailable', 'Stripe is down'));
    await expect(payRecovery(deps(), secondJob)).rejects.toThrow('Stripe is down');
    expect((await openOf(s, membership.id)).status).toBe('open');

    // The provider's own retry paid it before the job came: booked, nothing paid twice.
    provider.setMethodBehaviour(
      subscriptionOf(failed.subscription.id).paymentMethodId ?? '',
      'pays',
    );
    provider.retryInvoice(failed.invoice.id, { at: clock });
    const pays = callsOf('payInvoice').length;
    expect(await payRecovery(deps(), secondJob)).toBe('paid');
    expect(callsOf('payInvoice')).toHaveLength(pays);
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({ status: 'recovered' });
    expect((await rowOf(s, membership.id)).status).toBe('active');
  });

  it('books what the page paid when only the subscription’s event comes', async () => {
    const s = await club();
    const { membership, customerId, failed } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    const checkout = await recoveryCheckout(s, recovery.id, customerId);
    const done = provider.completeRecoveryCheckout(checkout.id, { kind: 'set_up' });
    await payWithNewMethod(provider, {
      providerSubscriptionId: failed.subscription.id,
      providerInvoiceId: failed.invoice.id,
      paymentMethodId: done.setup?.paymentMethodId ?? '',
      mandateId: null,
      onSession: true,
      key: recoveryCheckoutKey(recovery.id, checkout.id),
    });
    // The subscription names a later invoice now; the recovery's is fetched and booked.
    provider.subscriptions.set(failed.subscription.id, {
      ...subscriptionOf(failed.subscription.id),
      latestInvoiceId: null,
    });
    expect(await deliver('v1.customer.subscription.updated', failed.subscription.id)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({ status: 'recovered' });
  });

  it('ends at the deadline whatever the provider says, and books an invoice paid by then', async () => {
    // Paid by the provider's retry without its event: booked at the deadline.
    const a = await club();
    const paidLate = await failRenewal(a);
    const paidRecovery = await openOf(a, paidLate.membership.id);
    provider.retryInvoice(paidLate.failed.invoice.id, { at: clock });
    clock = paidRecovery.deadline;
    expect(await sweepOf({ expired: [paidRecovery] })).toMatchObject({
      paid: 1,
      ended: 0,
      errors: 0,
    });
    expect(await findRecovery(a.tenant, paidRecovery.id)).toMatchObject({ status: 'recovered' });
    expect(callsOf('voidInvoice')).toEqual([]);
    expect(callsOf('cancelSubscription')).toEqual([]);
    expect(await endExpiredRecovery(deps(), paidRecovery)).toBe('skipped');
    expect(await endExpiredRecovery(deps(), { ...paidRecovery, id: randomUUID() })).toBe('skipped');

    // Not yet due; then the void fails once and is tried again by the next run.
    const b = await club();
    const late = await failRenewal(b);
    const lateRecovery = await openOf(b, late.membership.id);
    expect(await endExpiredRecovery(deps(), lateRecovery)).toBe('skipped');
    clock = lateRecovery.deadline;
    provider.failNext('voidInvoice', new ProviderError('unavailable', 'Stripe is down'));
    expect(await sweepOf({ expired: [lateRecovery] })).toMatchObject({ ended: 0, errors: 1 });
    expect(logged()).toContain(`"recoveryId":"${lateRecovery.id}"`);
    expect(logged()).toContain('payment recovery step failed');
    expect((await openOf(b, late.membership.id)).status).toBe('open');
    // The provider refuses the void: the invoice is read again and the membership ends.
    provider.failNext(
      'voidInvoice',
      new ProviderError('rejected', 'The invoice is open', { code: 'invoice_unexpected_state' }),
    );
    expect(await sweepOf({ expired: [lateRecovery] })).toMatchObject({ ended: 1, errors: 0 });
    expect(logged()).toContain('invoice of an expired recovery not voided');
    expect(subscriptionOf(late.subscription.id).status).toBe('canceled');
    expect(await findRecovery(b.tenant, lateRecovery.id)).toMatchObject({
      status: 'lost',
      lossReason: 'deadline',
    });

    // Already ended at the provider: nothing to cancel there.
    const c = await club();
    const gone = await failRenewal(c);
    const goneRecovery = await openOf(c, gone.membership.id);
    await provider.cancelSubscription({
      id: gone.subscription.id,
      at: 'now',
      idempotencyKey: unique(),
    });
    const cancels = callsOf('cancelSubscription').length;
    clock = goneRecovery.deadline;
    expect(await endExpiredRecovery(deps(), goneRecovery)).toBe('ended');
    expect(callsOf('cancelSubscription')).toHaveLength(cancels);
  });

  it('sends the e-mail about the end a run left unsent, and notes what nobody can receive', async () => {
    const s = await club();
    const { membership } = await failRenewal(s);
    const recovery = await openOf(s, membership.id);
    clock = recovery.deadline;
    const queueDown = deps({
      emails: {
        async queue() {
          throw new Error('e-mail queue down');
        },
      },
    });
    await expect(endExpiredRecovery(queueDown, recovery)).rejects.toThrow('e-mail queue down');
    expect(await findRecovery(s.tenant, recovery.id)).toMatchObject({
      status: 'lost',
      lossReason: 'deadline',
      endMailedAt: null,
    });
    // The membership ended: its tier may go to the trash, and the e-mail still names it.
    await client.tier.update({ where: { id: membership.tierId }, data: { deletedAt: clock } });
    const unmailed = await db.recoveries.unmailedEnds(10_000);
    expect(unmailed.map((ref) => ref.id)).toContain(recovery.id);
    expect(
      await sweepOf({ ended: unmailed.filter((ref) => ref.id === recovery.id) }),
    ).toMatchObject({ endMails: 1, errors: 0 });
    const ended = mailsOf(recovery.id).at(-1);
    expect(ended?.id).toBe(recoveryMailJobId(recovery.id, 'ended'));
    expect(paymentRecoveryMail.parse(ended?.data).tierName).toBe('Basis');

    // A deleted account: noted as sent, so that no run tries again.
    const t = await club();
    const joined = await member(t);
    clock = renewalOf(joined.subscription);
    provider.declineNextPayment();
    provider.renew(joined.subscription.id, { at: clock });
    const nobody = deps({ db: { ...db, mail: { ...db.mail, addressesOf: async () => [] } } });
    const failedAgain = provider.invoices.get(
      subscriptionOf(joined.subscription.id).latestInvoiceId ?? '',
    );
    expect(
      await processEvent(nobody, await record('v1.invoice.payment_failed', failedAgain?.id ?? '')),
    ).toBe('processed');
    const unsent = await openOf(t, joined.membership.id);
    expect(unsent.failMailedAt).toEqual(clock);
    expect(mailsOf(unsent.id)).toEqual([]);
    expect(logged()).toContain('payment recovery e-mail not sent');
  });

  it('opens no recovery for a failed invoice it cannot hold, and says why', async () => {
    for (const [change, logLine] of [
      [{ currency: 'EUR' }, 'failed invoice lacks its period or differs from its membership'],
      [{ amountPaid: 500 }, 'failed invoice not taken into payment recovery'],
    ] as const) {
      const s = await club();
      const joined = await member(s);
      clock = renewalOf(joined.subscription);
      provider.declineNextPayment();
      const failed = provider.renew(joined.subscription.id, { at: clock });
      provider.invoices.set(failed.invoice.id, { ...failed.invoice, ...change });
      const handled = await deliver('v1.invoice.payment_failed', failed.invoice.id);
      expect(handled.outcome).toBe('processed');
      expect(await openRecoveryOf(s.tenant, joined.membership.id)).toBeNull();
      expect((await rowOf(s, joined.membership.id)).status).toBe('past_due');
      expect(logged()).toContain(logLine);
    }
  });

  it('knows a failed renewal, the facts a recovery keeps of it and the creator’s page', async () => {
    expect(creatorPageUrl('https://aera.localhost', 'aera.localhost', 'mara')).toBe(
      'https://mara.aera.localhost/',
    );
    const s = await club();
    const { membership, failed } = await failRenewal(s);
    const invoice = failed.invoice;
    const subscription = subscriptionOf(failed.subscription.id);
    expect(isFailedRenewal(invoice, subscription)).toBe(true);
    const waiting = {
      ...invoice,
      attempt: { state: 'requires_action' as const, failureCode: null },
    };
    expect(isFailedRenewal(waiting, { ...subscription, status: 'unpaid' })).toBe(true);
    expect(isFailedRenewal(invoice, { ...subscription, status: 'paused' })).toBe(true);
    expect(isFailedRenewal({ ...invoice, status: 'paid' }, subscription)).toBe(false);
    expect(isFailedRenewal(invoice, { ...subscription, latestInvoiceId: 'in_other' })).toBe(false);
    expect(isFailedRenewal({ ...invoice, providerSubscriptionId: 'sub_other' }, subscription)).toBe(
      false,
    );
    expect(isFailedRenewal({ ...invoice, attempt: null }, subscription)).toBe(false);
    expect(isFailedRenewal(invoice, { ...subscription, status: 'active' })).toBe(false);

    expect(
      failedInvoiceOf(membership, subscription, { ...invoice, attemptCount: 0 }, clock),
    ).toMatchObject({
      attemptCount: 1,
      failureCode: 'card_declined',
    });
    expect(
      failedInvoiceOf(membership, subscription, { ...invoice, attempt: null }, clock)?.failureCode,
    ).toBeNull();
    expect(
      failedInvoiceOf(
        membership,
        { ...subscription, periodStart: null },
        { ...invoice, periodStart: null },
        clock,
      ),
    ).toBeNull();
    expect(
      failedInvoiceOf(
        membership,
        { ...subscription, periodEnd: null },
        { ...invoice, periodEnd: null },
        clock,
      ),
    ).toBeNull();
    expect(
      failedInvoiceOf(membership, subscription, { ...invoice, currency: 'EUR' }, clock),
    ).toBeNull();
  });
});

describe('TWINT (F-64)', () => {
  it('keeps one mandate per fan and moves their TWINT memberships to the new one', async () => {
    const [a, b, c] = [await club(), await club(), await club()];
    const fan = a.fan;
    const customerId = await customerOf(fan.id);
    // C was joined on another customer (a guest's checkout makes its own).
    const atC = await member(c, {
      buyer: signedIn(fan.id),
      customerId: await customerOf(randomUUID()),
      method: 'twint',
    });
    const mandateC = await db.memberships.mandateOf(fan.id, 'twint');
    expect(mandateC?.providerCustomerId).toBe(atC.customerId);

    const atA = await member(a, { customerId, method: 'twint' });
    const mandateA = await db.memberships.mandateOf(fan.id, 'twint');
    expect(mandateA).toMatchObject({
      providerCustomerId: customerId,
      providerPaymentMethodId: atA.subscription.paymentMethodId,
    });
    // The provider keeps a payment method with one customer: C cannot move.
    expect(setPaymentMethodCalls()).toEqual([]);
    expect(logged()).toContain('membership on another customer cannot move to the new mandate');

    const atB = await member(b, { buyer: signedIn(fan.id), customerId, method: 'twint' });
    const mandateB = await db.memberships.mandateOf(fan.id, 'twint');
    const newMethod = atB.subscription.paymentMethodId;
    expect(mandateB?.providerPaymentMethodId).toBe(newMethod);
    expect(setPaymentMethodCalls()).toHaveLength(1);
    expect(subscriptionOf(atA.subscription.id).paymentMethodId).toBe(newMethod);
    expect(await rowOf(a, atA.membership.id)).toMatchObject({
      paymentMethod: 'twint',
      providerPaymentMethodId: newMethod,
    });
    expect((await rowOf(c, atC.membership.id)).providerPaymentMethodId).toBe(
      atC.subscription.paymentMethodId,
    );

    // A's first invoice again, late: its mandate is no longer active and is not taken up.
    expect(await deliver('v1.invoice.paid', atA.invoice.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect((await db.memberships.mandateOf(fan.id, 'twint'))?.providerMandateId).toBe(
      mandateB?.providerMandateId,
    );
    expect(logged()).toContain('mandate of a payment no longer active');
    // B's own again: nothing moves twice.
    await deliver('v1.invoice.paid', atB.invoice.id);
    expect(setPaymentMethodCalls()).toHaveLength(1);
  });

  it('notes a mandate the provider no longer holds active', async () => {
    const s = await club();
    const { invoice } = await member(s, { method: 'twint' });
    const mandate = await db.memberships.mandateOf(s.fan.id, 'twint');
    if (mandate === null) throw new Error('no mandate');
    expect(await deliver('v1.mandate.updated', mandate.providerMandateId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    // Ended at Aera, though the provider still holds it: no membership moves onto it again.
    await db.memberships.endMandate({ providerMandateId: mandate.providerMandateId, at: clock });
    await deliver('v1.invoice.paid', invoice.id);
    expect(await db.memberships.mandateOf(s.fan.id, 'twint')).toBeNull();
    expect(setPaymentMethodCalls()).toEqual([]);
    const held = provider.mandates.get(mandate.providerMandateId);
    if (held === undefined) throw new Error('no mandate at the provider');
    provider.mandates.set(held.id, { ...held, status: 'inactive' });
    expect(await deliver('v1.mandate.updated', mandate.providerMandateId)).toEqual({
      outcome: 'processed',
      note: 'Mandate ended',
    });
    expect(await db.memberships.mandateOf(s.fan.id, 'twint')).toBeNull();
    provider.mandates.set('mandate_foreign', {
      ...held,
      id: 'mandate_foreign',
      status: 'inactive',
    });
    expect(await deliver('v1.mandate.updated', 'mandate_foreign')).toEqual({
      outcome: 'ignored',
      note: 'Not a mandate Aera knows',
    });
  });

  it('moves no membership whose provider refuses the new payment method', async () => {
    const [a, b] = [await club(), await club()];
    const customerId = await customerOf(a.fan.id);
    const atA = await member(a, { customerId, method: 'twint' });
    provider.failNext('setPaymentMethod', new ProviderError('rejected', 'No such payment method'));
    await member(b, { buyer: signedIn(a.fan.id), customerId, method: 'twint' });
    expect(logged()).toContain('membership not moved to the new mandate');
    expect((await rowOf(a, atA.membership.id)).providerPaymentMethodId).toBe(
      atA.subscription.paymentMethodId,
    );
  });
});

describe('what the worker does not take', () => {
  it('ignores what is not a membership of the platform, and leaves the odd one for a person', async () => {
    const s = await club();
    const { membership, subscription, invoice } = await member(s);

    expect(await deliver('v1.invoice.paid', invoice.id, 'acct_connected')).toEqual({
      outcome: 'ignored',
      note: 'The event names nothing of the platform’s memberships',
    });
    provider.invoices.set('in_alone', { ...invoice, id: 'in_alone', providerSubscriptionId: null });
    expect(await deliver('v1.invoice.paid', 'in_alone')).toEqual({
      outcome: 'ignored',
      note: 'The invoice belongs to no subscription',
    });
    const foreign = { ...subscription, subscriptionId: null, creatorId: null };
    provider.subscriptions.set('sub_foreign', { ...foreign, id: 'sub_foreign' });
    expect(await deliver('v1.customer.subscription.updated', 'sub_foreign')).toEqual({
      outcome: 'ignored',
      note: 'The subscription belongs to no membership',
    });
    provider.subscriptions.set('sub_unknown', {
      ...subscription,
      id: 'sub_unknown',
      subscriptionId: randomUUID(),
    });
    expect(await deliver('v1.customer.subscription.updated', 'sub_unknown')).toEqual({
      outcome: 'ignored',
      note: 'The subscription names a membership Aera does not have',
    });
    provider.subscriptions.set('sub_second', { ...subscription, id: 'sub_second' });
    expect(await deliver('v1.customer.subscription.updated', 'sub_second')).toEqual({
      outcome: 'ignored',
      note: 'The membership does not belong to this subscription',
    });

    // A price that is none of the creator's, an invoice in another currency.
    provider.updateSubscription(subscription.id, { priceId: 'price_foreign' });
    expect(await deliver('v1.customer.subscription.updated', subscription.id)).toMatchObject({
      outcome: 'ignored',
      note: expect.stringMatching(/^Needs a look by hand: .*no tier price/),
    });
    provider.updateSubscription(subscription.id, { priceId: s.prices.monthly.providerId });
    provider.invoices.set('in_euro', { ...invoice, id: 'in_euro', currency: 'EUR' });
    expect(await deliver('v1.invoice.paid', 'in_euro')).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: the invoice differs from its membership',
    });
    provider.invoices.set('in_price', { ...invoice, id: 'in_price', priceId: 'price_foreign' });
    expect(await deliver('v1.invoice.paid', 'in_price')).toMatchObject({
      outcome: 'ignored',
      note: expect.stringMatching(/^Needs a look by hand: .*no tier price/),
    });
    provider.invoices.set('in_fee', {
      ...invoice,
      id: 'in_fee',
      payment: invoice.payment === null ? null : { ...invoice.payment, fee: 600 },
    });
    expect(await deliver('v1.invoice.paid', 'in_fee')).toMatchObject({
      outcome: 'ignored',
      note: expect.stringMatching(/^Needs a look by hand: /),
    });
    expect(await membershipPayments(s.tenant, membership.id)).toHaveLength(1);

    // Paid, but the provider has not booked the payment yet: tried again later.
    provider.invoices.set('in_later', { ...invoice, id: 'in_later', payment: null });
    const later = await record('v1.invoice.paid', 'in_later');
    await expect(processEvent(deps(), later)).rejects.toBeInstanceOf(InvoiceNotBookedYet);
    expect(await client.stripeEvent.findUniqueOrThrow({ where: { id: later } })).toMatchObject({
      status: 'failed',
    });
  });

  it('books no invoice for a second membership', async () => {
    const s = await club();
    const first = await member(s);
    const other = await client.user.create({ data: { email: `other-${unique()}@example.test` } });
    const second = await member(s, { buyer: signedIn(other.id) });
    provider.invoices.set(first.invoice.id, {
      ...first.invoice,
      providerSubscriptionId: second.subscription.id,
      customerId: second.customerId,
    });
    provider.updateSubscription(second.subscription.id, { latestInvoiceId: first.invoice.id });
    expect(await deliver('v1.customer.subscription.updated', second.subscription.id)).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: The invoice belongs to another membership',
    });
    expect(await membershipPayments(s.tenant, second.membership.id)).toHaveLength(1);
  });

  it('leaves a payment for a membership that expired for a person', async () => {
    const s = await club();
    const { membership, checkoutId } = await join(s);
    provider.completeMembershipCheckout(checkoutId, { kind: 'expired' });
    await deliver('v1.checkout.session.expired', checkoutId);
    // A second checkout of the same membership was paid after all.
    const late = await provider.createMembershipCheckout({
      ...inputOf(checkoutId),
      idempotencyKey: `late/${membership.id}`,
    });
    const paid = provider.completeMembershipCheckout(late.id, { kind: 'paid', at: clock });
    if (paid.invoice === null) throw new Error('not paid');
    expect(await deliver('v1.invoice.paid', paid.invoice.id)).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: The membership expired before it was paid',
    });
    expect(await rowOf(s, membership.id)).toMatchObject({ status: 'expired' });
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    expect(logged()).toContain('invoice paid, but its membership cannot be paid');
  });

  it('ignores checkouts that name no membership, or another one than their subscription', async () => {
    const s = await club();
    const first = await member(s);
    const second = await join(s);
    const complete = provider.completeMembershipCheckout(second.checkoutId, {
      kind: 'paid',
      at: clock,
    });
    // The checkout names the second membership, its subscription the first.
    provider.checkouts.set(second.checkoutId, {
      ...complete.checkout,
      providerSubscriptionId: first.subscription.id,
    });
    expect(await deliver('v1.checkout.session.completed', second.checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'The checkout and its subscription name different memberships',
    });
    provider.subscriptions.set('sub_nobody', {
      ...first.subscription,
      id: 'sub_nobody',
      subscriptionId: null,
      creatorId: null,
    });
    provider.checkouts.set(second.checkoutId, {
      ...complete.checkout,
      providerSubscriptionId: 'sub_nobody',
    });
    expect(await deliver('v1.checkout.session.completed', second.checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'The subscription belongs to no membership',
    });
    provider.checkouts.set(second.checkoutId, {
      ...complete.checkout,
      providerSubscriptionId: null,
    });
    const broken = await record('v1.checkout.session.completed', second.checkoutId);
    await expect(processEvent(deps(), broken)).rejects.toThrow(/without a subscription/);

    provider.checkouts.set('cs_test_nobody', {
      ...complete.checkout,
      id: 'cs_test_nobody',
      subscriptionId: 'nope',
    });
    expect(await deliver('v1.checkout.session.completed', 'cs_test_nobody')).toEqual({
      outcome: 'ignored',
      note: 'The checkout belongs to no membership',
    });
    provider.checkouts.set('cs_test_gone', {
      ...complete.checkout,
      id: 'cs_test_gone',
      subscriptionId: randomUUID(),
    });
    expect(await deliver('v1.checkout.session.completed', 'cs_test_gone')).toEqual({
      outcome: 'ignored',
      note: 'The checkout names a membership Aera does not have',
    });
  });

  it('keeps the booking when the page cannot be told', async () => {
    const s = await club();
    const { membership, checkoutId } = await join(s);
    provider.completeMembershipCheckout(checkoutId, { kind: 'paid', at: clock });
    const id = await record('v1.checkout.session.completed', checkoutId);
    const outcome = await processEvent(
      deps({
        membershipEvents: {
          async changed() {
            throw new Error('Redis is away');
          },
        },
      }),
      id,
    );
    expect(outcome).toBe('processed');
    expect((await rowOf(s, membership.id)).status).toBe('active');
    expect(logged()).toContain('membership change not announced');
  });

  it('sends no e-mail about joining to a deleted account', async () => {
    const s = await club();
    const { checkoutId } = await join(s);
    provider.completeMembershipCheckout(checkoutId, { kind: 'paid', at: clock });
    const id = await record('v1.checkout.session.completed', checkoutId);
    const outcome = await processEvent(
      deps({ db: { ...db, mail: { ...db.mail, addressesOf: async () => [] } } }),
      id,
    );
    expect(outcome).toBe('processed');
    expect(mails).toEqual([]);
    expect(logged()).toContain('no e-mail about joining: the account is deleted');
  });
});

describe('queue', () => {
  it('pays from the queue, queues the e-mail and tells the API on its channel', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const queue = new Queue<PaymentsJob>(PAYMENTS_QUEUE, { connection, prefix });
    const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, { connection, prefix });
    const events = new QueueEvents(PAYMENTS_QUEUE, { connection: connection.duplicate(), prefix });
    await events.waitUntilReady();
    const membershipChannel = `${prefix}:memberships`;
    const listener = new Redis(redisUrl);
    const heard: string[] = [];
    listener.on('message', (_channel: string, message: string) => void heard.push(message));
    await listener.subscribe(membershipChannel);
    const running = await startPaymentsWorker({
      connection,
      db,
      provider,
      platform: PLATFORM,
      recovery: RECOVERY,
      trial: { reminderDays: 3 },
      feeBearers: FEE_BEARERS,
      access: createPlatformAccess({ db }),
      logger,
      now,
      prefix,
      orderChannel: `${prefix}:orders`,
      membershipChannel,
    });
    try {
      const s = await club();
      const { membership, checkoutId } = await join(s);
      provider.completeMembershipCheckout(checkoutId, { kind: 'paid', at: clock });
      const eventId = await record('v1.checkout.session.completed', checkoutId);
      const job = await queue.add('event', { kind: 'event', eventId });
      expect(await job.waitUntilFinished(events, 20_000)).toBe('processed');
      const mail = await emailQueue.getJob(joinedMailJobId(membership.id));
      expect(mail?.data).toMatchObject({ kind: 'membership_notice', event: 'joined' });
      await expect
        .poll(() => heard.map((message) => decodeMembershipChanged(message)))
        .toEqual([{ creatorId: s.creatorId, subscriptionId: membership.id }]);
    } finally {
      await listener.quit();
      await running.close();
      await events.close();
      await queue.obliterate({ force: true });
      await emailQueue.obliterate({ force: true });
      await queue.close();
      await emailQueue.close();
      await connection.quit();
    }
  });
});
