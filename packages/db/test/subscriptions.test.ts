import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { addMonths, money, paymentJournal, splitPayment, type Journal } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { postJournalWith } from '../src/ledger.js';
import type { OrderBuyer } from '../src/orders.js';
import {
  applyMembershipState,
  attachMembershipCheckout,
  attachProviderSubscription,
  cancelReasonCounts,
  closePause,
  currentMembershipOf,
  currentPause,
  expireMembership,
  findMemberMembership,
  findMembership,
  grantDiscount,
  hasRunningMemberships,
  markMembershipMailed,
  membershipPaymentKey,
  membershipPayments,
  membershipSettingsOf,
  openMembership,
  pausesSince,
  payMembershipInvoice,
  priceOfProviderPrice,
  providerPriceOf,
  recordCancellation,
  recordPause,
  recordGift,
  giftsToMember,
  runningGift,
  reserveChange,
  runningMembershipOf,
  reservePending,
  saveProviderPrice,
  saveRetentionDiscount,
  seatsTaken,
  tierHasMembers,
  undoCancellation,
  type MembershipError,
  type MembershipInvoice,
  type MembershipRow,
  type MembershipState,
} from '../src/subscriptions.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import { purgeTrash } from '../src/trash.js';
import type { TenantDb } from '../src/tenant.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Memberships (section 20): seats held from the checkout on, paid invoices
 * booked with the entitlement in one transaction, the provider's state and
 * the access after it, changes between tiers, pauses, cancellations, the
 * discount, the provider's prices, customers and TWINT mandates, and the
 * rules the database keeps.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ALLOWANCE = 24 * HOUR;
const at = new Date('2026-12-12T09:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
let sequence = 0;
const ref = () => `${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const claimHash = () => createHash('sha256').update(randomBytes(32)).digest();
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

/** A creator with two paid tiers: Basis (monthly 5.00, yearly 50.00) and Premium (monthly 15.00). */
async function club(seats: { basic?: number; premium?: number } = {}) {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const basic = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0, seatLimit: seats.basic ?? null },
  });
  const monthly = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: basic.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  const yearly = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: basic.id,
      amount: 5000,
      currency: 'CHF',
      interval: 'year',
    },
  });
  const premium = await tenant.tier.create({
    data: {
      creatorId: creator.id,
      name: 'Premium',
      position: 1,
      seatLimit: seats.premium ?? null,
    },
  });
  const premiumMonthly = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: premium.id,
      amount: 1500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  return { creator, owner, tenant, fan, basic, monthly, yearly, premium, premiumMonthly };
}

type Club = Awaited<ReturnType<typeof club>>;

const signedIn = (userId: string): OrderBuyer => ({ kind: 'user', userId });
const guest = (email = `gast-${sequence++}@example.test`): OrderBuyer => ({
  kind: 'guest',
  email,
  claimHash: claimHash(),
});

function open(
  s: Club,
  buyer: OrderBuyer = signedIn(s.fan.id),
  plan: { tierId: string; priceId: string } = { tierId: s.basic.id, priceId: s.monthly.id },
) {
  return openMembership(s.tenant, {
    ...plan,
    buyer,
    locale: 'de-CH',
    providerCustomerId: `cus_test_${ref()}`,
  });
}

/** An open membership that met the provider: checkout and subscription noted. */
async function atProvider(s: Club, membership: MembershipRow): Promise<MembershipRow> {
  await attachMembershipCheckout(s.tenant, membership.id, `cs_test_${ref()}`);
  await attachProviderSubscription(s.tenant, membership.id, `sub_test_${ref()}`);
  return (await findMembership(s.tenant, membership.id)) as MembershipRow;
}

/** The provider's state: active in one period from `start`, nothing planned. */
function stateOf(
  row: Pick<MembershipRow, 'priceId'>,
  overrides: Partial<MembershipState> = {},
  start: Date = at,
): MembershipState {
  return {
    status: 'active',
    priceId: row.priceId,
    periodStart: start,
    periodEnd: addMonths(start, 1),
    cancelAt: null,
    endedAt: null,
    providerPaymentMethodId: 'pm_test_card',
    pause: null,
    change: null,
    pending: null,
    at: start,
    ...overrides,
  };
}

/** The booking of an invoice: 0.30 payment fee, 0.25 platform fee, no tax. */
function journalOf(
  creatorId: string,
  invoiceId: string,
  amount: number,
  occurredAt: Date,
): Journal {
  return paymentJournal({
    creatorId,
    idempotencyKey: membershipPaymentKey(invoiceId),
    occurredAt,
    split: splitPayment({
      gross: money(amount, 'CHF'),
      tax: money(0, 'CHF'),
      paymentFee: money(30, 'CHF'),
      platformFee: money(25, 'CHF'),
    }),
  });
}

function invoiceOf(
  s: Club,
  row: Pick<MembershipRow, 'id' | 'priceId' | 'amount'>,
  options: Partial<MembershipInvoice> & { readonly start?: Date; readonly months?: number } = {},
): MembershipInvoice {
  const { start = at, months = 1, ...overrides } = options;
  const providerInvoiceId = overrides.providerInvoiceId ?? `in_test_${ref()}`;
  const amount = overrides.amount ?? row.amount;
  return {
    subscriptionId: row.id,
    userId: null,
    providerInvoiceId,
    providerPaymentId: `pi_test_${ref()}`,
    providerChargeId: `ch_test_${ref()}`,
    paymentMethod: 'card',
    billingReason: 'subscription_create',
    priceId: row.priceId,
    amount,
    periodStart: start,
    periodEnd: addMonths(start, months),
    paidAt: start,
    journal: journalOf(s.creator.id, providerInvoiceId, amount, start),
    ...overrides,
  };
}

/** A fan's paid membership in Basis, monthly, from `at`. */
async function member(s: Club, userId: string = s.fan.id): Promise<MembershipRow> {
  const opened = await atProvider(s, await open(s, signedIn(userId)));
  const paid = await payMembershipInvoice(s.tenant, invoiceOf(s, opened), stateOf(opened));
  return paid.membership;
}

function accessOf(tenant: TenantDb, subscriptionId: string) {
  return tenant.entitlement.findMany({
    where: { sourceType: 'subscription', sourceId: subscriptionId },
    orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
    select: {
      userId: true,
      resourceType: true,
      resourceId: true,
      startsAt: true,
      endsAt: true,
      revokedAt: true,
    },
  });
}

async function expectError(promise: Promise<unknown>, code: MembershipError['code']) {
  await expect(promise).rejects.toMatchObject({ name: 'MembershipError', code });
}

async function expectRule(promise: Promise<unknown>, rule: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe(rule);
}

/** The SQLSTATE of a refusal, through Prisma or straight from pg. */
async function expectSqlState(promise: Promise<unknown>, code: string): Promise<void> {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as {
    code?: unknown;
    cause?: { originalCode?: unknown };
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  } | null;
  expect(error).not.toBeNull();
  const cause = error?.meta?.driverAdapterError?.cause ?? error?.cause;
  expect(cause?.originalCode ?? error?.code).toBe(code);
}

describe('opening a membership', () => {
  it('opens an incomplete membership at the price in force, holding a seat', async () => {
    const s = await club();
    const opened = await open(s);
    expect(opened).toMatchObject({
      creatorId: s.creator.id,
      userId: s.fan.id,
      guest: false,
      guestEmail: null,
      locale: 'de-CH',
      tierId: s.basic.id,
      priceId: s.monthly.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      status: 'incomplete',
      startedAt: null,
      tierSince: null,
      paidThrough: null,
    });
    expect((await currentMembershipOf(s.tenant, s.fan.id))?.id).toBe(opened.id);
    expect(await currentMembershipOf(s.tenant, 'nope')).toBeNull();
    expect(await seatsTaken(s.tenant, [s.basic.id, s.premium.id, 'nope'])).toEqual(
      new Map([[s.basic.id, 1]]),
    );
    expect(await seatsTaken(s.tenant, [])).toEqual(new Map());
    expect(await tierHasMembers(s.tenant, s.basic.id)).toBe(true);
    expect(await tierHasMembers(s.tenant, s.premium.id)).toBe(false);
    // Nothing runs and is paid yet, and nothing gives access.
    expect(await hasRunningMemberships(s.tenant)).toBe(false);
    expect(await accessOf(s.tenant, opened.id)).toEqual([]);

    const year = await open(s, signedIn(s.owner.id), { tierId: s.basic.id, priceId: s.yearly.id });
    expect(year).toMatchObject({ amount: 5000, interval: 'year' });
  });

  it('refuses a price that is not the tier’s, not in force or of a deleted tier', async () => {
    const s = await club();
    await expectError(
      open(s, signedIn(s.fan.id), { tierId: s.premium.id, priceId: s.monthly.id }),
      'not_found',
    );
    await expectError(
      open(s, signedIn(s.fan.id), { tierId: 'nope', priceId: s.monthly.id }),
      'not_found',
    );
    await expectError(
      open(s, signedIn(s.fan.id), { tierId: s.basic.id, priceId: 'nope' }),
      'not_found',
    );
    const other = await club();
    await expectError(
      open(s, signedIn(s.fan.id), { tierId: other.basic.id, priceId: other.monthly.id }),
      'not_found',
    );
    await s.tenant.price.update({ where: { id: s.yearly.id }, data: { supersededAt: at } });
    await expectError(
      open(s, signedIn(s.fan.id), { tierId: s.basic.id, priceId: s.yearly.id }),
      'not_found',
    );
    await s.tenant.tier.update({ where: { id: s.premium.id }, data: { deletedAt: at } });
    await expectError(
      open(s, signedIn(s.fan.id), { tierId: s.premium.id, priceId: s.premiumMonthly.id }),
      'not_found',
    );
    expect(await s.tenant.subscription.count()).toBe(0);

    // The database holds the same line for a row written past the module.
    const write = (data: Record<string, unknown>) =>
      s.tenant.subscription.create({
        data: {
          creatorId: s.creator.id,
          tierId: s.basic.id,
          priceId: s.monthly.id,
          amount: 500,
          currency: 'CHF',
          interval: 'month',
          userId: s.fan.id,
          locale: 'en',
          providerCustomerId: 'cus_test_direct',
          ...data,
        },
      });
    await expectSqlState(write({ priceId: s.yearly.id, amount: 5000, interval: 'year' }), '23514');
    await expectSqlState(write({ amount: 400 }), '23514');
    await expectSqlState(write({ status: 'active' }), '23514');
    await expectSqlState(write({ providerSubscriptionId: 'sub_test_early' }), '23514');
    await expectSqlState(
      write({ tierId: s.premium.id, priceId: s.premiumMonthly.id, amount: 1500 }),
      '23514',
    );
    await expect(write({})).resolves.toMatchObject({ status: 'incomplete' });
  });

  it('keeps to the seats of a tier, also when two fans take the last one at once', async () => {
    const s = await club({ basic: 1 });
    const first = await open(s);
    const second = await createUser(ctx.client);
    await expectError(open(s, signedIn(second.id)), 'no_seat');
    await expireMembership(s.tenant, { subscriptionId: first.id, at });
    expect(await seatsTaken(s.tenant, [s.basic.id])).toEqual(new Map());

    const fans = await Promise.all([createUser(ctx.client), createUser(ctx.client)]);
    const results = await Promise.allSettled(fans.map((fan) => open(s, signedIn(fan.id))));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((result) => result.status === 'rejected');
    expect(refused?.status === 'rejected' && refused.reason).toMatchObject({ code: 'no_seat' });
    expect(await seatsTaken(s.tenant, [s.basic.id])).toEqual(new Map([[s.basic.id, 1]]));
  });

  it('lets a guest open one, found by the key in the browser only', async () => {
    const s = await club();
    const buyer = guest('Gast@Example.test'.toLowerCase());
    const opened = await open(s, buyer);
    expect(opened).toMatchObject({ guest: true, guestEmail: 'gast@example.test', userId: null });
    if (buyer.kind !== 'guest') throw new Error('guest');
    const key = Buffer.from(buyer.claimHash).toString('hex');
    expect(
      (await findMemberMembership(s.tenant, opened.id, { userId: null, claimHash: key }))?.id,
    ).toBe(opened.id);
    expect(
      await findMemberMembership(s.tenant, opened.id, { userId: s.fan.id, claimHash: null }),
    ).toBeNull();
    expect(
      await findMemberMembership(s.tenant, opened.id, { userId: null, claimHash: 'zz' }),
    ).toBeNull();
    expect(
      await findMemberMembership(s.tenant, 'nope', { userId: null, claimHash: key }),
    ).toBeNull();
    const own = await open(s);
    expect(
      (await findMemberMembership(s.tenant, own.id, { userId: s.fan.id, claimHash: null }))?.id,
    ).toBe(own.id);
    expect(await findMembership(s.tenant, 'nope')).toBeNull();
  });
});

describe('the membership a page greets', () => {
  it('is the running one of the person or of the guest browser, never one on its way in', async () => {
    const s = await club();
    const nobody = { userId: null, claimHash: null };
    expect(await runningMembershipOf(s.tenant, nobody)).toBeNull();
    // Opened, not paid: no «Du bist Mitglied» yet.
    await open(s);
    expect(await runningMembershipOf(s.tenant, { userId: s.fan.id, claimHash: null })).toBeNull();

    const key = claimHash();
    const guestFan = await createUser(ctx.client);
    const { membership: viaGuest } = await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.monthly.id, userId: guestFan.id, guestClaimHash: key },
      at,
    );
    const hex = Buffer.from(key).toString('hex');
    expect((await runningMembershipOf(s.tenant, { userId: null, claimHash: hex }))?.id).toBe(
      viaGuest.id,
    );
    expect(
      (await runningMembershipOf(s.tenant, { userId: guestFan.id, claimHash: null }))?.id,
    ).toBe(viaGuest.id);
    expect(await runningMembershipOf(s.tenant, { userId: null, claimHash: 'zz' })).toBeNull();
    expect(await runningMembershipOf(s.tenant, { userId: 'nope', claimHash: null })).toBeNull();
    // Elsewhere it is no membership.
    const other = await club();
    expect(
      await runningMembershipOf(other.tenant, { userId: guestFan.id, claimHash: hex }),
    ).toBeNull();
  });
});

describe('meeting the provider', () => {
  it('notes the checkout once and the subscription once', async () => {
    const s = await club();
    const opened = await open(s);
    const session = `cs_test_${ref()}`;
    await attachMembershipCheckout(s.tenant, opened.id, session);
    await expectError(attachMembershipCheckout(s.tenant, opened.id, 'cs_test_other'), 'not_open');
    await expectError(attachMembershipCheckout(s.tenant, someUuid(), 'cs_test_x'), 'not_found');
    expect(await ctx.db.memberships.bySession(session)).toEqual({
      id: opened.id,
      creatorId: s.creator.id,
    });
    expect(await ctx.db.memberships.bySession('')).toBeNull();

    const subscription = `sub_test_${ref()}`;
    await attachProviderSubscription(s.tenant, opened.id, subscription);
    await attachProviderSubscription(s.tenant, opened.id, subscription);
    await expectError(attachProviderSubscription(s.tenant, opened.id, 'sub_other'), 'not_open');
    await expectError(attachProviderSubscription(s.tenant, someUuid(), 'sub_x'), 'not_found');
    expect(await ctx.db.memberships.byProviderSubscription(subscription)).toEqual({
      id: opened.id,
      creatorId: s.creator.id,
    });
    expect(await ctx.db.memberships.byProviderSubscription('')).toBeNull();
    // Another creator does not find it.
    const other = await club();
    await expectError(attachMembershipCheckout(other.tenant, opened.id, 'cs_test_y'), 'not_found');
  });

  it('expires a membership without a payment, frees its seat and forgets the address', async () => {
    const s = await club();
    const opened = await open(s, guest());
    const expired = await expireMembership(s.tenant, { subscriptionId: opened.id, at });
    expect(expired).toMatchObject({
      status: 'changed',
      membership: { status: 'expired', endedAt: at, guestEmail: null },
    });
    expect(
      await expireMembership(s.tenant, { subscriptionId: opened.id, at: later(HOUR) }),
    ).toMatchObject({ status: 'unchanged', membership: { endedAt: at } });
    await expectError(expireMembership(s.tenant, { subscriptionId: someUuid(), at }), 'not_found');
    expect(await tierHasMembers(s.tenant, s.basic.id)).toBe(false);
    // A paid one does not expire.
    const paid = await member(s);
    expect(await expireMembership(s.tenant, { subscriptionId: paid.id, at })).toMatchObject({
      status: 'unchanged',
      membership: { status: 'active' },
    });
  });
});

describe('paying an invoice', () => {
  it('books the payment, notes the invoice and gives access in one go, once', async () => {
    const s = await club();
    const opened = await atProvider(s, await open(s));
    const invoice = invoiceOf(s, opened);
    const result = await payMembershipInvoice(s.tenant, invoice, stateOf(opened));
    if (result.status !== 'paid') throw new Error('not paid');
    const periodEnd = addMonths(at, 1);
    expect(result.membership).toMatchObject({
      status: 'active',
      startedAt: at,
      tierSince: at,
      paidThrough: periodEnd,
      periodStart: at,
      periodEnd,
      paymentMethod: 'card',
      providerPaymentMethodId: 'pm_test_card',
      syncedAt: at,
    });
    expect(result.payment).toMatchObject({
      subscriptionId: opened.id,
      userId: s.fan.id,
      tierId: s.basic.id,
      priceId: s.monthly.id,
      amount: 500,
      currency: 'CHF',
      billingReason: 'subscription_create',
      providerInvoiceId: invoice.providerInvoiceId,
      paymentId: result.journal.id,
      receiptNumber: null,
      paidAt: at,
    });
    expect(result.journal.idempotencyKey).toBe(membershipPaymentKey(invoice.providerInvoiceId));
    expect(await accessOf(s.tenant, opened.id)).toEqual([
      {
        userId: s.fan.id,
        resourceType: 'tier',
        resourceId: s.basic.id,
        startsAt: at,
        endsAt: new Date(periodEnd.getTime() + ALLOWANCE),
        revokedAt: null,
      },
    ]);
    expect(await hasRunningMemberships(s.tenant)).toBe(true);

    // The second delivery of the same invoice changes nothing.
    const again = await payMembershipInvoice(s.tenant, invoice, stateOf(opened));
    expect(again).toMatchObject({ status: 'already_paid', payment: { id: result.payment.id } });
    expect(await s.tenant.ledgerTransaction.count()).toBe(1);
    expect(await membershipPayments(s.tenant, opened.id)).toHaveLength(1);
    expect(await membershipPayments(s.tenant, 'nope')).toEqual([]);

    // The next period: paid through further, access with it.
    const next = addMonths(at, 1);
    const renewal = await payMembershipInvoice(
      s.tenant,
      invoiceOf(s, opened, { start: next, billingReason: 'subscription_cycle' }),
      stateOf(opened, {}, next),
    );
    expect(renewal.membership).toMatchObject({ paidThrough: addMonths(at, 2), tierSince: at });
    const access = await accessOf(s.tenant, opened.id);
    expect(access).toHaveLength(1);
    expect(access[0]?.endsAt).toEqual(new Date(addMonths(at, 2).getTime() + ALLOWANCE));
    expect((await membershipPayments(s.tenant, opened.id)).map((p) => p.billingReason)).toEqual([
      'subscription_cycle',
      'subscription_create',
    ]);

    // An older invoice that comes late does not shorten what was paid.
    const late = await payMembershipInvoice(
      s.tenant,
      invoiceOf(s, opened, { start: later(-DAY), billingReason: 'manual' }),
      stateOf(opened, {}, next),
    );
    expect(late.membership.paidThrough).toEqual(addMonths(at, 2));
  });

  it('makes a guest the member with the account of the first payment', async () => {
    const s = await club();
    const opened = await atProvider(s, await open(s, guest()));
    await expectError(
      payMembershipInvoice(s.tenant, invoiceOf(s, opened), stateOf(opened)),
      'buyer_missing',
    );
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    const account = await createUser(ctx.client);
    const paid = await payMembershipInvoice(
      s.tenant,
      invoiceOf(s, opened, { userId: account.id }),
      stateOf(opened),
    );
    expect(paid.membership).toMatchObject({
      userId: account.id,
      guest: true,
      guestEmail: null,
      status: 'active',
    });
    expect((await accessOf(s.tenant, opened.id))[0]?.userId).toBe(account.id);
    // A later invoice keeps the member, whatever account it names.
    const next = addMonths(at, 1);
    const renewal = await payMembershipInvoice(
      s.tenant,
      invoiceOf(s, opened, { start: next, userId: s.fan.id }),
      stateOf(opened, {}, next),
    );
    expect(renewal.payment.userId).toBe(account.id);
  });

  it('refuses an expired membership, a wrong booking and an invoice of another membership', async () => {
    const s = await club();
    const expired = await atProvider(s, await open(s));
    await expireMembership(s.tenant, { subscriptionId: expired.id, at });
    await expectError(
      payMembershipInvoice(s.tenant, invoiceOf(s, expired), stateOf(expired)),
      'not_payable',
    );
    const opened = await atProvider(s, await open(s));
    const other = await club();
    const foreign = invoiceOf(s, opened);
    await expectError(
      payMembershipInvoice(
        s.tenant,
        { ...foreign, journal: journalOf(other.creator.id, foreign.providerInvoiceId, 500, at) },
        stateOf(opened),
      ),
      'wrong_booking',
    );
    await expectError(
      payMembershipInvoice(
        s.tenant,
        { ...foreign, journal: journalOf(s.creator.id, 'in_test_else', 500, at) },
        stateOf(opened),
      ),
      'wrong_booking',
    );
    await expectError(
      payMembershipInvoice(s.tenant, { ...foreign, subscriptionId: someUuid() }, stateOf(opened)),
      'not_found',
    );
    await expectError(
      payMembershipInvoice(s.tenant, { ...foreign, priceId: someUuid() }, stateOf(opened)),
      'not_found',
    );
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    await payMembershipInvoice(s.tenant, foreign, stateOf(opened));
    const second = await atProvider(s, await open(s, signedIn(s.owner.id)));
    await expectError(
      payMembershipInvoice(s.tenant, { ...foreign, subscriptionId: second.id }, stateOf(second)),
      'wrong_booking',
    );
    // A booking of another amount than the invoice: the database refuses, nothing is kept.
    const short = invoiceOf(s, second);
    await expectSqlState(
      payMembershipInvoice(
        s.tenant,
        { ...short, journal: journalOf(s.creator.id, short.providerInvoiceId, 400, at) },
        stateOf(second),
      ),
      '23514',
    );
    expect((await findMembership(s.tenant, second.id))?.status).toBe('incomplete');
    expect(await s.tenant.ledgerTransaction.count()).toBe(1);
  });

  it('notes the e-mail about joining once, after the first payment', async () => {
    const s = await club();
    const opened = await atProvider(s, await open(s));
    expect(await markMembershipMailed(s.tenant, opened.id, at)).toBe(false);
    await payMembershipInvoice(s.tenant, invoiceOf(s, opened), stateOf(opened));
    expect(await markMembershipMailed(s.tenant, opened.id, at)).toBe(true);
    expect(await markMembershipMailed(s.tenant, opened.id, later(HOUR))).toBe(false);
    expect((await findMembership(s.tenant, opened.id))?.joinedMailedAt).toEqual(at);
  });
});

describe('the provider’s state and the access after it', () => {
  it('keeps access to what was paid while a renewal is due or the membership pauses', async () => {
    const s = await club();
    const row = await member(s);
    const paidThrough = addMonths(at, 1);
    const due = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(row, { status: 'past_due', at: later(32 * DAY) }, paidThrough),
    );
    expect(due).toMatchObject({ status: 'past_due', paidThrough });
    expect((await accessOf(s.tenant, row.id))[0]?.endsAt).toEqual(paidThrough);

    const paused = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(
        row,
        {
          status: 'paused',
          pause: { at: paidThrough, resumeAt: addMonths(paidThrough, 2) },
          at: later(33 * DAY),
        },
        paidThrough,
      ),
    );
    expect(paused).toMatchObject({
      status: 'paused',
      pauseAt: paidThrough,
      resumeAt: addMonths(paidThrough, 2),
    });
    expect((await accessOf(s.tenant, row.id))[0]?.endsAt).toEqual(paidThrough);

    // Back: the renewal is paid and the access runs on.
    const resumed = addMonths(paidThrough, 2);
    await payMembershipInvoice(
      s.tenant,
      invoiceOf(s, row, { start: resumed, billingReason: 'subscription_cycle' }),
      stateOf(row, {}, resumed),
    );
    const access = await accessOf(s.tenant, row.id);
    expect(access).toHaveLength(1);
    expect(access[0]).toMatchObject({
      startsAt: at,
      endsAt: new Date(addMonths(resumed, 1).getTime() + ALLOWANCE),
      revokedAt: null,
    });
    expect((await findMembership(s.tenant, row.id))?.pauseAt).toBeNull();
  });

  it('ends access at the end of the period when cancelled, and keeps an ended membership ended', async () => {
    const s = await club();
    const row = await member(s);
    const periodEnd = addMonths(at, 1);
    const cancelling = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(row, { cancelAt: periodEnd, at: later(DAY) }),
    );
    expect(cancelling).toMatchObject({ status: 'active', cancelAt: periodEnd });
    expect((await accessOf(s.tenant, row.id))[0]?.endsAt).toEqual(periodEnd);
    // «Mitgliedschaft fortsetzen» before the end: the allowance is back.
    await applyMembershipState(s.tenant, row.id, stateOf(row, { at: later(2 * DAY) }));
    expect((await accessOf(s.tenant, row.id))[0]?.endsAt).toEqual(
      new Date(periodEnd.getTime() + ALLOWANCE),
    );

    const ended = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(row, {
        status: 'canceled',
        cancelAt: periodEnd,
        endedAt: periodEnd,
        change: { priceId: s.yearly.id, at: periodEnd },
        at: periodEnd,
      }),
    );
    expect(ended).toMatchObject({
      status: 'canceled',
      endedAt: periodEnd,
      changePriceId: null,
      pauseAt: null,
    });
    expect((await accessOf(s.tenant, row.id))[0]?.endsAt).toEqual(periodEnd);
    expect(await hasRunningMemberships(s.tenant)).toBe(false);
    expect(await tierHasMembers(s.tenant, s.basic.id)).toBe(false);

    // A late event does not bring it back.
    const late = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(row, { at: later(40 * DAY) }),
    );
    expect(late).toMatchObject({ status: 'canceled', endedAt: periodEnd });
  });

  it('ends access at once when the provider ends a membership early', async () => {
    const s = await club();
    const row = await member(s);
    const early = later(5 * DAY);
    await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(row, { status: 'canceled', endedAt: early, at: early }),
    );
    expect((await accessOf(s.tenant, row.id))[0]?.endsAt).toEqual(early);
    // Ended before it began: the access goes.
    const s2 = await club();
    const row2 = await member(s2);
    await applyMembershipState(
      s2.tenant,
      row2.id,
      stateOf(row2, { status: 'canceled', endedAt: later(-HOUR), at: later(HOUR) }),
    );
    expect((await accessOf(s2.tenant, row2.id))[0]?.revokedAt).toEqual(later(HOUR));
  });

  it('reads the provider’s statuses in Aera’s terms before and after the first payment', async () => {
    const s = await club();
    const unpaid = await atProvider(s, await open(s));
    expect(
      await applyMembershipState(s.tenant, unpaid.id, stateOf(unpaid, { status: 'active' })),
    ).toMatchObject({ status: 'incomplete', startedAt: null, periodStart: at });
    expect(await accessOf(s.tenant, unpaid.id)).toEqual([]);
    expect(
      await applyMembershipState(s.tenant, unpaid.id, stateOf(unpaid, { status: 'canceled' })),
    ).toMatchObject({ status: 'expired', endedAt: at, startedAt: null });

    const paid = await member(s);
    expect(
      await applyMembershipState(s.tenant, paid.id, stateOf(paid, { status: 'incomplete' })),
    ).toMatchObject({ status: 'active' });
    expect(
      await applyMembershipState(s.tenant, paid.id, stateOf(paid, { status: 'expired' })),
    ).toMatchObject({ status: 'canceled', endedAt: at });
    await expectError(applyMembershipState(s.tenant, someUuid(), stateOf(paid)), 'not_found');
    await expectError(
      applyMembershipState(s.tenant, paid.id, stateOf(paid, { priceId: 'nope' })),
      'not_found',
    );
  });

  it('keeps the payment method noted when the provider leaves it out', async () => {
    const s = await club();
    const row = await member(s);
    const twint = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf(row, { paymentMethod: 'twint', providerPaymentMethodId: 'pm_test_twint' }),
    );
    expect(twint).toMatchObject({
      paymentMethod: 'twint',
      providerPaymentMethodId: 'pm_test_twint',
    });
    const kept = await applyMembershipState(s.tenant, row.id, stateOf(row));
    expect(kept.paymentMethod).toBe('twint');
  });
});

describe('changing the plan', () => {
  it('moves to a dearer tier at once when the change is paid; the earlier access ends then', async () => {
    const s = await club({ premium: 1 });
    const row = await member(s);
    const until = later(DAY + HOUR);
    await reservePending(s.tenant, row.id, { priceId: s.premiumMonthly.id, until });
    expect(await findMembership(s.tenant, row.id)).toMatchObject({
      pendingPriceId: s.premiumMonthly.id,
      pendingUntil: until,
      tierId: s.basic.id,
    });
    expect(await seatsTaken(s.tenant, [s.basic.id, s.premium.id])).toEqual(
      new Map([
        [s.basic.id, 1],
        [s.premium.id, 1],
      ]),
    );
    // The seat is taken: nobody else gets into Premium meanwhile.
    await expectError(
      open(s, signedIn(s.owner.id), { tierId: s.premium.id, priceId: s.premiumMonthly.id }),
      'no_seat',
    );
    expect(await tierHasMembers(s.tenant, s.premium.id)).toBe(true);

    const upgradeAt = later(DAY);
    const upgraded = await payMembershipInvoice(
      s.tenant,
      invoiceOf(
        s,
        { id: row.id, priceId: s.premiumMonthly.id, amount: 1000 },
        { start: upgradeAt, billingReason: 'subscription_update' },
      ),
      stateOf({ priceId: s.premiumMonthly.id }, { periodEnd: addMonths(at, 1) }, upgradeAt),
    );
    expect(upgraded.membership).toMatchObject({
      tierId: s.premium.id,
      priceId: s.premiumMonthly.id,
      amount: 1500,
      tierSince: upgradeAt,
      pendingPriceId: null,
    });
    expect(upgraded.payment).toMatchObject({ tierId: s.premium.id, amount: 1000 });
    const access = await accessOf(s.tenant, row.id);
    expect(access).toEqual([
      expect.objectContaining({
        resourceId: s.basic.id,
        startsAt: at,
        endsAt: upgradeAt,
        revokedAt: null,
      }),
      expect.objectContaining({ resourceId: s.premium.id, startsAt: upgradeAt, revokedAt: null }),
    ]);
    expect(await seatsTaken(s.tenant, [s.basic.id, s.premium.id])).toEqual(
      new Map([[s.premium.id, 1]]),
    );
  });

  it('moves to a cheaper tier at the end of the period it was planned for', async () => {
    const s = await club();
    const opened = await atProvider(
      s,
      await open(s, signedIn(s.fan.id), { tierId: s.premium.id, priceId: s.premiumMonthly.id }),
    );
    await payMembershipInvoice(s.tenant, invoiceOf(s, opened), stateOf(opened));
    const periodEnd = addMonths(at, 1);
    await reserveChange(s.tenant, opened.id, { priceId: s.monthly.id, at: periodEnd });
    const planned = await applyMembershipState(
      s.tenant,
      opened.id,
      stateOf(opened, { change: { priceId: s.monthly.id, at: periodEnd }, at: later(HOUR) }),
    );
    expect(planned).toMatchObject({ changePriceId: s.monthly.id, changeAt: periodEnd });
    expect((await seatsTaken(s.tenant, [s.basic.id])).get(s.basic.id)).toBe(1);

    // The provider applies it a little late; the access moves where it was planned.
    const applied = later(31 * DAY + HOUR);
    await payMembershipInvoice(
      s.tenant,
      invoiceOf(
        s,
        { id: opened.id, priceId: s.monthly.id, amount: 500 },
        {
          start: periodEnd,
          billingReason: 'subscription_cycle',
        },
      ),
      stateOf({ priceId: s.monthly.id }, { at: applied }, periodEnd),
    );
    const moved = await findMembership(s.tenant, opened.id);
    expect(moved).toMatchObject({
      tierId: s.basic.id,
      amount: 500,
      tierSince: periodEnd,
      changePriceId: null,
    });
    expect(await accessOf(s.tenant, opened.id)).toEqual([
      expect.objectContaining({ resourceId: s.premium.id, startsAt: at, endsAt: periodEnd }),
      expect.objectContaining({ resourceId: s.basic.id, startsAt: periodEnd, revokedAt: null }),
    ]);
    // Taking a change back clears it.
    await reserveChange(s.tenant, opened.id, { priceId: s.yearly.id, at: addMonths(at, 2) });
    await reserveChange(s.tenant, opened.id, null);
    expect(await findMembership(s.tenant, opened.id)).toMatchObject({
      changePriceId: null,
      changeAt: null,
    });
  });

  it('switches between monthly and yearly in the same tier without touching the access’s start', async () => {
    const s = await club();
    const row = await member(s);
    const switched = await applyMembershipState(
      s.tenant,
      row.id,
      stateOf({ priceId: s.yearly.id }, { periodEnd: addMonths(at, 12), at: later(HOUR) }),
    );
    expect(switched).toMatchObject({
      priceId: s.yearly.id,
      interval: 'year',
      amount: 5000,
      tierSince: at,
    });
    const access = await accessOf(s.tenant, row.id);
    expect(access).toHaveLength(1);
    expect(access[0]?.endsAt).toEqual(new Date(addMonths(at, 12).getTime() + ALLOWANCE));
  });

  it('refuses a change of a membership that does not run, and into a full tier', async () => {
    const s = await club({ premium: 1 });
    const unpaid = await open(s);
    await expectError(reserveChange(s.tenant, unpaid.id, { priceId: s.yearly.id, at }), 'not_open');
    await expectError(reservePending(s.tenant, someUuid(), null), 'not_found');
    const other = await createUser(ctx.client);
    await open(s, signedIn(other.id), { tierId: s.premium.id, priceId: s.premiumMonthly.id });
    const row = await member(s, s.owner.id);
    await expectError(
      reservePending(s.tenant, row.id, { priceId: s.premiumMonthly.id, until: later(DAY) }),
      'no_seat',
    );
    // A change the provider names into a full tier is refused, unless Aera keeps its own plans.
    const named = stateOf(row, { change: { priceId: s.premiumMonthly.id, at: addMonths(at, 1) } });
    await expectError(applyMembershipState(s.tenant, row.id, named), 'no_seat');
    const kept = await applyMembershipState(
      s.tenant,
      row.id,
      { ...named, status: 'past_due' },
      {
        keepReservations: true,
      },
    );
    expect(kept).toMatchObject({ status: 'past_due', changePriceId: null });
    // The same holds for a paid invoice: the payment is booked, the unknown change is not.
    const renewal = invoiceOf(s, row, {
      start: addMonths(at, 1),
      billingReason: 'subscription_cycle',
    });
    await expectError(payMembershipInvoice(s.tenant, renewal, named), 'no_seat');
    const booked = await payMembershipInvoice(s.tenant, renewal, named, { keepReservations: true });
    expect(booked).toMatchObject({
      status: 'paid',
      membership: { status: 'active', changePriceId: null, paidThrough: addMonths(at, 2) },
    });
    // A price of another currency is refused by the database.
    const euro = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: s.basic.id,
        amount: 500,
        currency: 'EUR',
        interval: 'month',
      },
    });
    await expectSqlState(
      reserveChange(s.tenant, row.id, { priceId: euro.id, at: addMonths(at, 1) }),
      '23514',
    );
  });
});

describe('pauses', () => {
  it('notes, lifts, ends and counts pauses', async () => {
    const s = await club();
    const row = await member(s);
    const start = addMonths(at, 1);
    const planned = await recordPause(s.tenant, {
      subscriptionId: row.id,
      months: 2,
      startsAt: start,
      resumesAt: addMonths(start, 2),
    });
    expect(planned).toMatchObject({ months: 2, liftedAt: null, endedAt: null });
    expect((await currentPause(s.tenant, row.id, at))?.id).toBe(planned.id);
    expect(await pausesSince(s.tenant, row.id, at)).toBe(1);
    // Lifted before it began: it does not count.
    expect(await closePause(s.tenant, { subscriptionId: row.id, at: later(DAY) })).toBe('lifted');
    expect(await pausesSince(s.tenant, row.id, at)).toBe(0);
    expect(await currentPause(s.tenant, row.id, at)).toBeNull();
    expect(await closePause(s.tenant, { subscriptionId: row.id, at: later(DAY) })).toBeNull();

    const running = await recordPause(s.tenant, {
      subscriptionId: row.id,
      months: 1,
      startsAt: start,
      resumesAt: addMonths(start, 1),
    });
    const during = later(35 * DAY);
    expect(await closePause(s.tenant, { subscriptionId: row.id, at: during })).toBe('ended');
    expect(
      (await s.tenant.subscriptionPause.findFirst({ where: { id: running.id } }))?.endedAt,
    ).toEqual(during);
    expect(await pausesSince(s.tenant, row.id, at)).toBe(1);
    expect(await pausesSince(s.tenant, 'nope', at)).toBe(0);
    expect(await currentPause(s.tenant, 'nope', at)).toBeNull();
    // The provider's word decides whether it began, not the clocks.
    const early = await recordPause(s.tenant, {
      subscriptionId: row.id,
      months: 1,
      startsAt: addMonths(start, 3),
      resumesAt: addMonths(start, 4),
    });
    expect(
      await closePause(s.tenant, { subscriptionId: row.id, at: later(DAY), began: true }),
    ).toBe('ended');
    expect(
      (await s.tenant.subscriptionPause.findFirst({ where: { id: early.id } }))?.liftedAt,
    ).toBeNull();
    const late = await recordPause(s.tenant, {
      subscriptionId: row.id,
      months: 1,
      startsAt: at,
      resumesAt: addMonths(start, 6),
    });
    expect(
      await closePause(s.tenant, { subscriptionId: row.id, at: later(DAY), began: false }),
    ).toBe('lifted');
    expect(
      (await s.tenant.subscriptionPause.findFirst({ where: { id: late.id } }))?.endedAt,
    ).toBeNull();
    // Over: no current pause any more.
    await recordPause(s.tenant, {
      subscriptionId: row.id,
      months: 1,
      startsAt: start,
      resumesAt: addMonths(start, 1),
    });
    expect(await currentPause(s.tenant, row.id, addMonths(start, 2))).toBeNull();
  });

  it('keeps a pause within its bounds and its history', async () => {
    const s = await club();
    const row = await member(s);
    const pause = (months: number, resumesAt = addMonths(at, months)) =>
      recordPause(s.tenant, { subscriptionId: row.id, months, startsAt: at, resumesAt });
    await expectSqlState(pause(0, later(DAY)), '23514');
    await expectSqlState(pause(4), '23514');
    await expectSqlState(pause(1, later(-DAY)), '23514');
    const kept = await pause(1);
    await expectRule(
      s.tenant.subscriptionPause.update({ where: { id: kept.id }, data: { months: 2 } }),
      'membershipChange',
    );
    await expectRule(
      s.tenant.subscriptionPause.delete({ where: { id: kept.id } }),
      'membershipChange',
    );
  });
});

describe('a month as a gift (F-92, point 4)', () => {
  it('notes each gift once, finds the one that runs and keeps them as given', async () => {
    const s = await club();
    const row = await member(s);
    const due = addMonths(at, 1);
    const give = (dueBefore: Date, dueAfter = addMonths(dueBefore, 1)) =>
      recordGift(s.tenant, {
        subscriptionId: row.id,
        givenByUserId: s.owner.id,
        dueBefore,
        dueAfter,
      });
    expect(await runningGift(s.tenant, row.id, at)).toBeNull();
    const first = await give(due);
    expect(first).toMatchObject({
      subscriptionId: row.id,
      givenByUserId: s.owner.id,
      dueBefore: due,
      dueAfter: addMonths(at, 2),
    });
    // A retry for the same payment returns the gift it noted.
    expect(await give(due)).toEqual(first);
    const second = await give(addMonths(at, 2));
    expect((await giftsToMember(s.tenant, row.userId ?? '', 10)).map((gift) => gift.id)).toEqual([
      second.id,
      first.id,
    ]);
    expect(await giftsToMember(s.tenant, row.userId ?? '', 1)).toHaveLength(1);
    expect((await runningGift(s.tenant, row.id, at))?.id).toBe(second.id);
    expect(await runningGift(s.tenant, row.id, addMonths(at, 3))).toBeNull();
    expect(await giftsToMember(s.tenant, 'not-an-id', 10)).toEqual([]);
    expect(await runningGift(s.tenant, 'not-an-id', at)).toBeNull();
    // Another creator sees none of them.
    const other = await club();
    expect(await giftsToMember(other.tenant, row.userId ?? '', 10)).toEqual([]);

    await expectSqlState(give(addMonths(at, 5), addMonths(at, 5)), '23514');
    await expectRule(
      s.tenant.subscriptionGift.update({ where: { id: first.id }, data: { dueAfter: at } }),
      'appendOnly',
    );
    await expectRule(s.tenant.subscriptionGift.delete({ where: { id: first.id } }), 'appendOnly');
    await expectSqlState(sql('TRUNCATE subscription_gifts'), 'AE001');
  });
});

describe('cancelling', () => {
  it('notes the outcome and the reason, counts reasons and takes a cancellation back once', async () => {
    const s = await club();
    const row = await member(s);
    expect(await undoCancellation(s.tenant, { subscriptionId: row.id, at })).toBe(false);
    await recordCancellation(s.tenant, {
      subscriptionId: row.id,
      reason: 'too_expensive',
      offer: 'discount',
      outcome: 'offer_accepted',
      at,
    });
    const cancelled = await recordCancellation(s.tenant, {
      subscriptionId: row.id,
      reason: 'no_time',
      offer: 'pause',
      outcome: 'canceled',
      at: later(HOUR),
    });
    expect(cancelled).toMatchObject({ reason: 'no_time', outcome: 'canceled', undoneAt: null });
    expect(await undoCancellation(s.tenant, { subscriptionId: row.id, at: later(DAY) })).toBe(true);
    expect(await undoCancellation(s.tenant, { subscriptionId: row.id, at: later(DAY) })).toBe(
      false,
    );
    await recordCancellation(s.tenant, {
      subscriptionId: row.id,
      reason: null,
      offer: null,
      outcome: 'canceled',
      at: later(2 * DAY),
    });
    expect(await cancelReasonCounts(s.tenant, at)).toEqual(
      new Map([
        ['too_expensive', 1],
        ['no_time', 1],
        [null, 1],
      ]),
    );
    expect(await cancelReasonCounts(s.tenant, later(DAY))).toEqual(new Map([[null, 1]]));
    // Taking the offer needs an offer; the history stays.
    await expectSqlState(
      recordCancellation(s.tenant, {
        subscriptionId: row.id,
        reason: 'other',
        offer: null,
        outcome: 'offer_accepted',
        at,
      }),
      '23514',
    );
    await expectRule(
      s.tenant.subscriptionCancellation.update({
        where: { id: cancelled.id },
        data: { reason: 'other' },
      }),
      'membershipChange',
    );
  });

  it('grants the discount once per membership, within its bounds', async () => {
    const s = await club();
    const row = await member(s);
    expect(
      await grantDiscount(s.tenant, { subscriptionId: row.id, percent: 30, months: 2, at }),
    ).toBe(true);
    expect(
      await grantDiscount(s.tenant, {
        subscriptionId: row.id,
        percent: 50,
        months: 3,
        at: later(DAY),
      }),
    ).toBe(false);
    expect(await findMembership(s.tenant, row.id)).toMatchObject({
      discountPercent: 30,
      discountMonths: 2,
      discountAt: at,
    });
    const other = await member(s, s.owner.id);
    await expectSqlState(
      grantDiscount(s.tenant, { subscriptionId: other.id, percent: 95, months: 2, at }),
      '23514',
    );
    await expectSqlState(
      grantDiscount(s.tenant, { subscriptionId: other.id, percent: 30, months: 13, at }),
      '23514',
    );
  });
});

describe('settings and the provider’s prices', () => {
  it('starts with the discount of F-04 and keeps what the creator saves', async () => {
    const s = await club();
    expect(await membershipSettingsOf(s.tenant)).toEqual({
      retentionDiscount: { percent: 30, months: 2 },
      retentionPercent: 30,
      retentionMonths: 2,
    });
    expect(await saveRetentionDiscount(s.tenant, { on: false, percent: 40, months: 3 })).toEqual({
      retentionDiscount: null,
      retentionPercent: 40,
      retentionMonths: 3,
    });
    expect(
      await saveRetentionDiscount(s.tenant, { on: true, percent: 40, months: 3 }),
    ).toMatchObject({
      retentionDiscount: { percent: 40, months: 3 },
    });
    await expectError(
      saveRetentionDiscount(s.tenant, { on: true, percent: 4, months: 3 }),
      'invalid',
    );
    await expectError(
      saveRetentionDiscount(s.tenant, { on: true, percent: 30, months: 13 }),
      'invalid',
    );
    // Another creator still has the defaults.
    const other = await club();
    expect((await membershipSettingsOf(other.tenant)).retentionDiscount).toEqual({
      percent: 30,
      months: 2,
    });
  });

  it('notes one provider price per tier price, and only for tier prices', async () => {
    const s = await club();
    expect(await providerPriceOf(s.tenant, s.monthly.id)).toBeNull();
    expect(
      await saveProviderPrice(s.tenant, { priceId: s.monthly.id, providerPriceId: 'price_a' }),
    ).toBe('price_a');
    expect(
      await saveProviderPrice(s.tenant, { priceId: s.monthly.id, providerPriceId: 'price_b' }),
    ).toBe('price_a');
    const both = await Promise.all([
      saveProviderPrice(s.tenant, { priceId: s.yearly.id, providerPriceId: 'price_c' }),
      saveProviderPrice(s.tenant, { priceId: s.yearly.id, providerPriceId: 'price_d' }),
    ]);
    expect(both[0]).toBe(both[1]);
    expect(await providerPriceOf(s.tenant, s.monthly.id)).toBe('price_a');
    expect(await providerPriceOf(s.tenant, 'nope')).toBeNull();
    expect(await priceOfProviderPrice(s.tenant, 'price_a')).toBe(s.monthly.id);
    expect(await priceOfProviderPrice(s.tenant, '')).toBeNull();
    const other = await club();
    expect(await priceOfProviderPrice(other.tenant, 'price_a')).toBeNull();
    expect(await providerPriceOf(other.tenant, s.monthly.id)).toBeNull();

    const product = await s.tenant.product.create({
      data: { creatorId: s.creator.id, name: 'Paket' },
    });
    const productPrice = await s.tenant.price.create({
      data: { creatorId: s.creator.id, productId: product.id, amount: 900, currency: 'CHF' },
    });
    await expectSqlState(
      saveProviderPrice(s.tenant, { priceId: productPrice.id, providerPriceId: 'price_e' }),
      '23514',
    );
    await expectSqlState(
      sql('UPDATE provider_prices SET provider_price_id = $1 WHERE price_id = $2', [
        'price_f',
        s.monthly.id,
      ]),
      'AE001',
    );
  });
});

describe('the platform side', () => {
  it('lists a person’s memberships at all creators and counts the running ones', async () => {
    const a = await club();
    const b = await club();
    const person = await createUser(ctx.client);
    const first = await member(a, person.id);
    await open(b, signedIn(person.id));
    const second = await member(b, person.id);
    const list = await ctx.db.memberships.ofMember(person.id);
    expect(list.map((row) => row.id)).toEqual([second.id, first.id]);
    expect(await ctx.db.memberships.runningPaidOf(person.id)).toBe(2);
    await applyMembershipState(a.tenant, first.id, stateOf(first, { status: 'canceled' }));
    expect(await ctx.db.memberships.runningPaidOf(person.id)).toBe(1);
    expect(await ctx.db.memberships.ofMember('nope')).toEqual([]);
    expect(await ctx.db.memberships.runningPaidOf('nope')).toBe(0);
    // The creator of a membership, for its member only.
    expect(await ctx.db.memberships.creatorOf(person.id, second.id)).toBe(b.creator.id);
    const stranger = await createUser(ctx.client);
    expect(await ctx.db.memberships.creatorOf(stranger.id, second.id)).toBeNull();
    expect(await ctx.db.memberships.creatorOf('nope', second.id)).toBeNull();
    expect(await ctx.db.memberships.creatorOf(person.id, 'nope')).toBeNull();
  });

  it('numbers receipts from the counter orders use, once per invoice', async () => {
    const s = await club();
    const post = await s.tenant.post.create({
      data: { creatorId: s.creator.id, title: 'Einzeln' },
    });
    const postPrice = await s.tenant.price.create({
      data: { creatorId: s.creator.id, postId: post.id, amount: 300, currency: 'CHF' },
    });
    const order = await payTestOrder(s.tenant, {
      kind: 'post',
      postId: post.id,
      priceId: postPrice.id,
      amount: 300,
      currency: 'CHF',
      buyer: signedIn(s.fan.id),
      locale: 'de-CH',
    });
    const year = 2031;
    const orderNumber = await ctx.db.orders.assignReceiptNumber({
      orderId: order.id,
      creatorId: s.creator.id,
      year,
    });
    const { payment } = await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.monthly.id,
      userId: s.owner.id,
    });
    const numbers = await Promise.all([
      ctx.db.memberships.assignReceiptNumber({
        paymentId: payment.id,
        creatorId: s.creator.id,
        year,
      }),
      ctx.db.memberships.assignReceiptNumber({
        paymentId: payment.id,
        creatorId: s.creator.id,
        year,
      }),
    ]);
    expect(numbers[0]).toBe(numbers[1]);
    expect(Number(numbers[0]?.slice(5))).toBe(Number(orderNumber.slice(5)) + 1);
    expect(numbers[0]?.startsWith('2031-')).toBe(true);
    expect((await membershipPayments(s.tenant, payment.subscriptionId))[0]?.receiptNumber).toBe(
      numbers[0],
    );
    const other = await club();
    await expectError(
      ctx.db.memberships.assignReceiptNumber({
        paymentId: payment.id,
        creatorId: other.creator.id,
        year,
      }),
      'not_found',
    );
    await expectError(
      ctx.db.memberships.assignReceiptNumber({ paymentId: 'nope', creatorId: s.creator.id, year }),
      'not_found',
    );
  });

  it('keeps one customer per person and currency', async () => {
    const person = await createUser(ctx.client);
    const { memberships } = ctx.db;
    expect(await memberships.customerOf(person.id, 'CHF')).toBeNull();
    expect(
      await memberships.saveCustomer({
        userId: person.id,
        currency: 'CHF',
        providerCustomerId: 'cus_a',
      }),
    ).toBe('cus_a');
    expect(
      await memberships.saveCustomer({
        userId: person.id,
        currency: 'CHF',
        providerCustomerId: 'cus_b',
      }),
    ).toBe('cus_a');
    expect(
      await memberships.saveCustomer({
        userId: person.id,
        currency: 'EUR',
        providerCustomerId: 'cus_c',
      }),
    ).toBe('cus_c');
    expect(await memberships.customerOf(person.id, 'CHF')).toBe('cus_a');
    expect(await memberships.customerOf(person.id, 'chf')).toBeNull();
    expect(await memberships.customerOf('nope', 'CHF')).toBeNull();
    await expectSqlState(
      memberships.saveCustomer({ userId: person.id, currency: 'usd', providerCustomerId: 'cus_d' }),
      '23514',
    );
    await expectSqlState(
      sql('DELETE FROM payment_customers WHERE user_id = $1', [person.id]),
      'AE001',
    );
  });

  it('keeps one TWINT mandate in use per person; a new one replaces it', async () => {
    const person = await createUser(ctx.client);
    const { memberships } = ctx.db;
    const mandate = (id: string, time: Date) => ({
      userId: person.id,
      type: 'twint',
      providerMandateId: id,
      providerPaymentMethodId: `pm_${id}`,
      providerCustomerId: 'cus_twint',
      at: time,
    });
    const first = await memberships.recordMandate(mandate('mandate_1', at));
    expect(first).toMatchObject({
      replaced: null,
      mandate: { providerMandateId: 'mandate_1', endedAt: null },
    });
    expect(await memberships.recordMandate(mandate('mandate_1', later(HOUR)))).toMatchObject({
      replaced: null,
      mandate: { id: first.mandate.id },
    });
    const second = await memberships.recordMandate(mandate('mandate_2', later(DAY)));
    expect(second).toMatchObject({
      mandate: { providerMandateId: 'mandate_2' },
      replaced: { id: first.mandate.id, endedAt: later(DAY), endReason: 'replaced' },
    });
    expect((await memberships.mandateOf(person.id, 'twint'))?.id).toBe(second.mandate.id);
    expect(await memberships.mandateOf(person.id, 'card')).toBeNull();
    expect(await memberships.mandateOf('nope', 'twint')).toBeNull();

    expect(
      await memberships.endMandate({ providerMandateId: 'mandate_2', at: later(2 * DAY) }),
    ).toMatchObject({ endedAt: later(2 * DAY), endReason: 'inactive' });
    // Again: it stays as it ended.
    expect(
      await memberships.endMandate({ providerMandateId: 'mandate_2', at: later(3 * DAY) }),
    ).toMatchObject({ endedAt: later(2 * DAY) });
    expect(await memberships.endMandate({ providerMandateId: 'mandate_x', at })).toBeNull();
    expect(await memberships.mandateOf(person.id, 'twint')).toBeNull();
    await expectRule(
      ctx.client.paymentMandate.delete({ where: { id: first.mandate.id } }),
      'membershipChange',
    );
  });

  it('finds the running memberships a person pays with TWINT', async () => {
    const a = await club();
    const b = await club();
    const person = await createUser(ctx.client);
    const viaTwint = await member(a, person.id);
    await applyMembershipState(
      a.tenant,
      viaTwint.id,
      stateOf(viaTwint, { paymentMethod: 'twint', providerPaymentMethodId: 'pm_twint' }),
    );
    await member(b, person.id);
    expect(await ctx.db.memberships.paidWith(person.id, 'twint')).toEqual([
      {
        id: viaTwint.id,
        creatorId: a.creator.id,
        providerSubscriptionId: viaTwint.providerSubscriptionId,
        providerCustomerId: viaTwint.providerCustomerId,
        providerPaymentMethodId: 'pm_twint',
      },
    ]);
    expect(await ctx.db.memberships.paidWith('nope', 'twint')).toEqual([]);
  });
});

describe('rules the database keeps', () => {
  it('keeps who a membership is for and its facts, and lets its status only move on', async () => {
    const s = await club();
    const row = await member(s);
    const update = (data: Record<string, unknown>) =>
      s.tenant.subscription.update({ where: { id: row.id }, data });
    await expectRule(update({ currency: 'EUR' }), 'membershipChange');
    await expectRule(update({ locale: 'en' }), 'membershipChange');
    await expectRule(update({ providerCustomerId: 'cus_other' }), 'membershipChange');
    await expectRule(update({ userId: s.owner.id }), 'membershipChange');
    await expectRule(update({ startedAt: later(HOUR) }), 'membershipChange');
    await expectRule(update({ providerSubscriptionId: 'sub_other' }), 'membershipChange');
    await expectRule(update({ paidThrough: at }), 'membershipChange');
    await expectRule(update({ guestEmail: 'neu@example.test' }), 'membershipChange');
    await expectRule(s.tenant.subscription.delete({ where: { id: row.id } }), 'membershipChange');
    await expectSqlState(sql('TRUNCATE subscriptions CASCADE'), 'AE001');
    await grantDiscount(s.tenant, { subscriptionId: row.id, percent: 30, months: 2, at });
    await expectRule(update({ discountPercent: 40 }), 'membershipChange');
    await markMembershipMailed(s.tenant, row.id, at);
    await expectRule(update({ joinedMailedAt: later(HOUR) }), 'membershipChange');

    await applyMembershipState(s.tenant, row.id, stateOf(row, { status: 'canceled' }));
    await expectRule(update({ status: 'active', endedAt: null }), 'membershipChange');
    await expectRule(update({ endedAt: later(DAY) }), 'membershipChange');
  });

  it('keeps a paid invoice as it was booked, but for its receipt number', async () => {
    const s = await club();
    const { payment } = await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.monthly.id,
      userId: s.fan.id,
    });
    const update = (data: Record<string, unknown>) =>
      s.tenant.subscriptionPayment.update({ where: { id: payment.id }, data });
    await expectRule(update({ amount: 100 }), 'membershipChange');
    await expectRule(update({ paidAt: at }), 'membershipChange');
    await expectRule(
      s.tenant.subscriptionPayment.delete({ where: { id: payment.id } }),
      'membershipChange',
    );
    await expectSqlState(sql('TRUNCATE subscription_payments CASCADE'), 'AE001');
    await ctx.db.memberships.assignReceiptNumber({
      paymentId: payment.id,
      creatorId: s.creator.id,
      year: 2032,
    });
    await expectRule(update({ receiptNumber: '2032-999999' }), 'membershipChange');
  });

  it('gives a membership’s access only to its paid member, for its tier', async () => {
    const s = await club();
    const row = await member(s);
    const unpaid = await open(s, signedIn(s.owner.id));
    const grant = (data: Record<string, unknown>) =>
      s.tenant.entitlement.create({
        data: {
          creatorId: s.creator.id,
          userId: s.fan.id,
          resourceType: 'tier',
          resourceId: s.basic.id,
          sourceType: 'subscription',
          sourceId: row.id,
          startsAt: at,
          ...data,
        },
      });
    await expectSqlState(grant({ userId: s.owner.id }), '23514');
    await expectSqlState(grant({ resourceId: s.premium.id }), '23514');
    await expectSqlState(grant({ sourceId: unpaid.id, userId: s.owner.id }), '23514');
    await expectSqlState(grant({ sourceId: someUuid() }), '23514');
    // One access per membership and tier.
    await expectSqlState(grant({}), '23505');
  });

  it('refuses a paid, active membership without its access at commit', async () => {
    const s = await club();
    const row = await member(s);
    const invoiceId = `in_test_${ref()}`;
    await expectSqlState(
      s.tenant.transaction(async (tx) => {
        await tx.entitlement.updateMany({
          where: { sourceType: 'subscription', sourceId: row.id },
          data: { revokedAt: at },
        });
        const booked = await postJournalWith(tx, journalOf(s.creator.id, invoiceId, 500, at));
        await tx.subscriptionPayment.create({
          data: {
            creatorId: s.creator.id,
            subscriptionId: row.id,
            userId: s.fan.id,
            tierId: s.basic.id,
            priceId: s.monthly.id,
            amount: 500,
            currency: 'CHF',
            periodStart: at,
            periodEnd: addMonths(at, 1),
            billingReason: 'manual',
            providerInvoiceId: invoiceId,
            providerPaymentId: `pi_test_${ref()}`,
            paymentId: booked.journal.id,
            paidAt: at,
          },
        });
      }),
      '23514',
    );
    expect(await membershipPayments(s.tenant, row.id)).toHaveLength(1);
  });

  it('keeps a tier with members out of the trash, and one that was paid for for good', async () => {
    const s = await club();
    const opened = await open(s);
    await expectRule(
      s.tenant.tier.update({ where: { id: s.basic.id }, data: { deletedAt: at } }),
      'tierHasMembers',
    );
    // Also a tier a member is on the way into.
    const row = await member(s, s.owner.id);
    await reserveChange(s.tenant, row.id, { priceId: s.premiumMonthly.id, at: addMonths(at, 1) });
    await expectRule(
      s.tenant.tier.update({ where: { id: s.premium.id }, data: { deletedAt: at } }),
      'tierHasMembers',
    );
    await expireMembership(s.tenant, { subscriptionId: opened.id, at });
    await applyMembershipState(s.tenant, row.id, stateOf(row, { status: 'canceled' }));

    const unused = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Leer', position: 2 },
    });
    const unusedPrice = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: unused.id,
        amount: 900,
        currency: 'CHF',
        interval: 'month',
      },
    });
    await saveProviderPrice(s.tenant, {
      priceId: unusedPrice.id,
      providerPriceId: `price_${ref()}`,
    });
    const old = new Date(Date.now() - 60 * DAY);
    for (const id of [s.basic.id, s.premium.id, unused.id]) {
      await sql('UPDATE tiers SET deleted_at = $1 WHERE id = $2', [old, id]);
    }
    await purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, tables: ['tiers'] });
    const left = await ctx.client.tier.findMany({
      where: { creatorId: s.creator.id },
      select: { id: true },
    });
    // Basis was paid for and stays; Premium was only planned, and the plan went with the end.
    expect(left.map((tier) => tier.id)).toEqual([s.basic.id]);
    expect(await ctx.client.providerPrice.count({ where: { priceId: unusedPrice.id } })).toBe(0);
  });

  it('forgets the address a deleted person typed as a guest', async () => {
    const s = await club();
    const person = await createUser(ctx.client);
    const asGuest = await open(s, guest(person.email));
    const result = await ctx.db.deletion.deleteAccount({ userId: person.id, at });
    expect(result.status).toBe('deleted');
    expect(await findMembership(s.tenant, asGuest.id)).toMatchObject({
      status: 'incomplete',
      guestEmail: null,
    });
  });
});
