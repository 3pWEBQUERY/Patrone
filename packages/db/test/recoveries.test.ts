import { describe, expect, it } from 'vitest';
import { addMonths, money, paymentJournal, splitPayment } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import {
  createRecoveries,
  findRecovery,
  loseRecovery,
  markRecoveryMailed,
  openRecoveries,
  openRecoveryOf,
  recordFailedInvoice,
  recoveredPaymentsSince,
  recoveredSince,
  type FailedInvoice,
  type RecoveryRow,
} from '../src/recoveries.js';
import {
  applyMembershipState,
  membershipPaymentKey,
  openMembership,
  payMembershipInvoice,
  recordCancellation,
  type MembershipRow,
  type MembershipState,
} from '../src/subscriptions.js';
import type { TenantDb } from '../src/tenant.js';
import { payTestMembership } from '../src/testing.js';
import { createCreator, createUser, useDatabase } from './helpers.js';

/**
 * Payment recovery (section 21): a failed renewal opens a recovery with its
 * deadline, the member keeps access to it when the invoice continues paid
 * time, a payment closes it as recovered in the booking's transaction, an
 * end closes it as lost with its reason, each e-mail goes once, and the
 * database keeps what a recovery is about.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GRACE = 7;
const at = new Date('2026-12-12T09:00:00.000Z');
/** The end of the first paid month: the renewal is due here. */
const renewal = addMonths(at, 1);
const afterRenewal = (ms: number) => new Date(renewal.getTime() + ms);
let sequence = 0;
const ref = () => `${(sequence++).toString(36)}_${Date.now().toString(36)}`;

/** A creator with one paid tier, Basis, monthly at 5.00, and a fan paid from `at`. */
async function paidMember() {
  const { creator } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const price = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: tier.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  const { membership } = await payTestMembership(
    tenant,
    { tierId: tier.id, priceId: price.id, userId: fan.id },
    at,
  );
  return { creator, tenant, fan, tier, price, membership };
}

type Paid = Awaited<ReturnType<typeof paidMember>>;

/** The provider's state of the membership in the period from `start`. */
function stateOf(
  row: Pick<MembershipRow, 'priceId'>,
  overrides: Partial<MembershipState> = {},
  start: Date = renewal,
): MembershipState {
  return {
    status: 'past_due',
    priceId: row.priceId,
    periodStart: start,
    periodEnd: addMonths(start, 1),
    cancelAt: null,
    endedAt: null,
    providerPaymentMethodId: 'pm_test_card',
    pause: null,
    change: null,
    pending: null,
    at: afterRenewal(HOUR),
    ...overrides,
  };
}

/** The renewal invoice for the month after the paid one, failing an hour after it was due. */
function failure(row: MembershipRow, overrides: Partial<FailedInvoice> = {}): FailedInvoice {
  return {
    subscriptionId: row.id,
    providerInvoiceId: `in_test_${ref()}`,
    amount: row.amount,
    periodStart: renewal,
    periodEnd: addMonths(renewal, 1),
    failedAt: afterRenewal(HOUR),
    attemptCount: 1,
    nextAttemptAt: afterRenewal(3 * DAY),
    failureCode: 'card_declined',
    ...overrides,
  };
}

async function failOnce(s: Paid, overrides: Partial<FailedInvoice> = {}) {
  const invoice = failure(s.membership, overrides);
  const result = await recordFailedInvoice(s.tenant, invoice, {
    graceDays: GRACE,
    state: stateOf(s.membership, { at: invoice.failedAt }),
  });
  if (result.status !== 'opened') throw new Error(`Expected a new recovery, got ${result.status}`);
  return { invoice, recovery: result.recovery };
}

function accessOf(tenant: TenantDb, subscriptionId: string) {
  return tenant.entitlement.findMany({
    where: { sourceType: 'subscription', sourceId: subscriptionId, revokedAt: null },
    select: { resourceId: true, startsAt: true, endsAt: true },
  });
}

/** Pays the failed invoice, as the provider reports it after a retry or a new payment method. */
function payFailed(s: Paid, invoice: FailedInvoice, paidAt: Date) {
  return payMembershipInvoice(
    s.tenant,
    {
      subscriptionId: s.membership.id,
      userId: null,
      providerInvoiceId: invoice.providerInvoiceId,
      providerPaymentId: `pi_test_${ref()}`,
      providerChargeId: `ch_test_${ref()}`,
      paymentMethod: 'card',
      billingReason: 'subscription_cycle',
      priceId: s.membership.priceId,
      amount: invoice.amount,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      paidAt,
      journal: paymentJournal({
        creatorId: s.creator.id,
        idempotencyKey: membershipPaymentKey(invoice.providerInvoiceId),
        occurredAt: paidAt,
        split: splitPayment({
          gross: money(invoice.amount, 'CHF'),
          tax: money(0, 'CHF'),
          paymentFee: money(30, 'CHF'),
          platformFee: money(25, 'CHF'),
        }),
      }),
    },
    stateOf(s.membership, { status: 'active', at: paidAt }),
  );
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

describe('a failed renewal', () => {
  it('opens a recovery with its deadline, and access runs to it', async () => {
    const s = await paidMember();
    const invoice = failure(s.membership);
    const result = await recordFailedInvoice(s.tenant, invoice, {
      graceDays: GRACE,
      state: stateOf(s.membership),
    });
    expect(result.status).toBe('opened');
    if (result.status !== 'opened') return;
    expect(result.recovery).toMatchObject({
      subscriptionId: s.membership.id,
      providerInvoiceId: invoice.providerInvoiceId,
      amount: 500,
      currency: 'CHF',
      continuesPaidTime: true,
      firstFailedAt: invoice.failedAt,
      lastFailedAt: invoice.failedAt,
      attemptCount: 1,
      nextAttemptAt: invoice.nextAttemptAt,
      failureCode: 'card_declined',
      deadline: new Date(invoice.failedAt.getTime() + GRACE * DAY),
      status: 'open',
      lossReason: null,
      closedAt: null,
    });
    expect(result.membership.status).toBe('past_due');
    const [access] = await accessOf(s.tenant, s.membership.id);
    expect(access?.endsAt).toEqual(result.recovery.deadline);
    expect(await openRecoveryOf(s.tenant, s.membership.id)).toEqual(result.recovery);
  });

  it('keeps access in one go: the provider says past_due before the failure is in', async () => {
    const s = await paidMember();
    // Without a recovery, an unpaid renewal keeps only what was paid.
    await applyMembershipState(s.tenant, s.membership.id, stateOf(s.membership));
    expect((await accessOf(s.tenant, s.membership.id))[0]?.endsAt).toEqual(renewal);
    const { recovery } = await failOnce(s);
    expect((await accessOf(s.tenant, s.membership.id))[0]?.endsAt).toEqual(recovery.deadline);
    // Without the state, access follows the recovery as well.
    const other = await paidMember();
    await applyMembershipState(other.tenant, other.membership.id, stateOf(other.membership));
    const opened = await recordFailedInvoice(other.tenant, failure(other.membership), {
      graceDays: GRACE,
    });
    expect(opened.status).toBe('opened');
    if (opened.status !== 'opened') return;
    expect((await accessOf(other.tenant, other.membership.id))[0]?.endsAt).toEqual(
      opened.recovery.deadline,
    );
  });

  it('moves the facts on with further failures, in any order', async () => {
    const s = await paidMember();
    const { invoice, recovery } = await failOnce(s);
    const second = await recordFailedInvoice(
      s.tenant,
      {
        ...invoice,
        failedAt: afterRenewal(3 * DAY),
        attemptCount: 2,
        nextAttemptAt: afterRenewal(5 * DAY),
        failureCode: 'insufficient_funds',
      },
      { graceDays: GRACE },
    );
    expect(second.status).toBe('updated');
    if (second.status !== 'updated') return;
    expect(second.recovery).toMatchObject({
      firstFailedAt: recovery.firstFailedAt,
      lastFailedAt: afterRenewal(3 * DAY),
      attemptCount: 2,
      nextAttemptAt: afterRenewal(5 * DAY),
      failureCode: 'insufficient_funds',
      deadline: recovery.deadline,
    });
    // A late delivery of the first failure changes nothing.
    const late = await recordFailedInvoice(s.tenant, invoice, { graceDays: GRACE });
    expect(late.status).toBe('updated');
    if (late.status !== 'updated') return;
    expect(late.recovery).toEqual(second.recovery);
    // The last attempt: the provider will not try again; an odd code is not kept.
    const last = await recordFailedInvoice(
      s.tenant,
      {
        ...invoice,
        failedAt: afterRenewal(6 * DAY),
        attemptCount: 3,
        nextAttemptAt: null,
        failureCode: 'Do Not Honor',
      },
      { graceDays: 1 },
    );
    expect(last.status === 'updated' && last.recovery).toMatchObject({
      attemptCount: 3,
      nextAttemptAt: null,
      failureCode: null,
      deadline: recovery.deadline,
    });
  });

  it('gives no access during the recovery of the first invoice after a pause', async () => {
    const s = await paidMember();
    const resumed = addMonths(renewal, 2);
    const result = await recordFailedInvoice(
      s.tenant,
      failure(s.membership, {
        periodStart: resumed,
        periodEnd: addMonths(resumed, 1),
        failedAt: new Date(resumed.getTime() + HOUR),
      }),
      {
        graceDays: GRACE,
        state: stateOf(s.membership, { at: new Date(resumed.getTime() + HOUR) }, resumed),
      },
    );
    expect(result.status === 'opened' && result.recovery.continuesPaidTime).toBe(false);
    const [access] = await accessOf(s.tenant, s.membership.id);
    expect(access?.endsAt).toEqual(renewal);
  });

  it('opens nothing for a membership that never ran or ended', async () => {
    const s = await paidMember();
    const opened = await openMembership(s.tenant, {
      tierId: s.tier.id,
      priceId: s.price.id,
      buyer: { kind: 'user', userId: (await createUser(ctx.client)).id },
      locale: 'de-CH',
      providerCustomerId: `cus_test_${ref()}`,
    });
    const never = await recordFailedInvoice(s.tenant, failure(opened), { graceDays: GRACE });
    expect(never.status).toBe('not_running');
    await applyMembershipState(
      s.tenant,
      s.membership.id,
      stateOf(s.membership, { status: 'canceled', endedAt: renewal, at: renewal }),
    );
    const ended = await recordFailedInvoice(s.tenant, failure(s.membership), {
      graceDays: GRACE,
    });
    expect(ended.status).toBe('not_running');
    expect(await s.tenant.paymentRecovery.count()).toBe(0);
  });

  it('keeps one open recovery per membership: the first deadline counts', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const next = addMonths(renewal, 1);
    const other = await recordFailedInvoice(
      s.tenant,
      failure(s.membership, {
        periodStart: next,
        periodEnd: addMonths(next, 1),
        failedAt: new Date(next.getTime() + HOUR),
      }),
      { graceDays: GRACE },
    );
    expect(other.status).toBe('other_open');
    expect(other.status === 'other_open' && other.recovery.id).toBe(recovery.id);
  });

  it('refuses an invoice of another membership and facts it cannot keep', async () => {
    const s = await paidMember();
    const { invoice } = await failOnce(s);
    const fan = await createUser(ctx.client);
    const { membership: second } = await payTestMembership(
      s.tenant,
      { tierId: s.tier.id, priceId: s.price.id, userId: fan.id },
      at,
    );
    await expect(
      recordFailedInvoice(s.tenant, { ...invoice, subscriptionId: second.id }, { graceDays: 7 }),
    ).rejects.toMatchObject({ name: 'RecoveryError', code: 'wrong_membership' });
    for (const wrong of [
      { amount: 0 },
      { amount: 4.5 },
      { periodEnd: renewal },
      { attemptCount: 0 },
      { providerInvoiceId: '' },
    ]) {
      await expect(
        recordFailedInvoice(s.tenant, failure(second, wrong), { graceDays: 7 }),
      ).rejects.toMatchObject({ name: 'RecoveryError', code: 'invalid' });
    }
  });
});

describe('the end of a recovery', () => {
  it('is recovered when the invoice is paid, with the booking', async () => {
    const s = await paidMember();
    const { invoice, recovery } = await failOnce(s);
    const paidAt = afterRenewal(3 * DAY);
    const paid = await payFailed(s, invoice, paidAt);
    expect(paid.status).toBe('paid');
    const closed = (await findRecovery(s.tenant, recovery.id)) as RecoveryRow;
    expect(closed).toMatchObject({ status: 'recovered', closedAt: paidAt, lossReason: null });
    expect(await openRecoveryOf(s.tenant, s.membership.id)).toBeNull();
    // Access runs on with the new period, without a gap.
    const [access] = await accessOf(s.tenant, s.membership.id);
    expect(access?.endsAt?.getTime()).toBeGreaterThan(addMonths(renewal, 1).getTime());
    // A further failure report of the paid invoice changes nothing.
    const after = await recordFailedInvoice(s.tenant, invoice, { graceDays: GRACE });
    expect(after.status).toBe('closed');
    expect(await recoveredSince(s.tenant, at)).toEqual([
      { currency: 'CHF', amount: 500, count: 1 },
    ]);
    expect(await recoveredSince(s.tenant, afterRenewal(4 * DAY))).toEqual([]);
    expect(await recoveredPaymentsSince(s.tenant, at)).toEqual([
      { currency: 'CHF', amount: 500, closedAt: paidAt },
    ]);
    expect(await recoveredPaymentsSince(s.tenant, afterRenewal(4 * DAY))).toEqual([]);
  });

  it('is lost at the deadline when Aera ends the membership', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const endAt = new Date(recovery.deadline.getTime() + 60_000);
    const lost = await loseRecovery(s.tenant, {
      subscriptionId: s.membership.id,
      at: endAt,
      state: stateOf(s.membership, { status: 'canceled', endedAt: endAt, at: endAt }),
    });
    expect(lost.status).toBe('lost');
    expect(lost.status === 'lost' && lost.recovery).toMatchObject({
      status: 'lost',
      lossReason: 'deadline',
      closedAt: endAt,
    });
    expect(lost.membership.status).toBe('canceled');
    // Access ended with the deadline's grace, at the end.
    const [access] = await accessOf(s.tenant, s.membership.id);
    expect(access?.endsAt).toEqual(renewal);
    // Nothing more to lose.
    const again = await loseRecovery(s.tenant, { subscriptionId: s.membership.id, at: endAt });
    expect(again.status).toBe('none');
  });

  it('is lost by the provider before the deadline, for that invoice only', async () => {
    const s = await paidMember();
    const { invoice } = await failOnce(s);
    const voided = afterRenewal(2 * DAY);
    const unrelated = await loseRecovery(s.tenant, {
      subscriptionId: s.membership.id,
      providerInvoiceId: 'in_test_other',
      at: voided,
    });
    expect(unrelated.status).toBe('none');
    const lost = await loseRecovery(s.tenant, {
      subscriptionId: s.membership.id,
      providerInvoiceId: invoice.providerInvoiceId,
      at: voided,
    });
    expect(lost.status === 'lost' && lost.recovery.lossReason).toBe('provider');
    // Without the recovery, access keeps to what was paid.
    expect((await accessOf(s.tenant, s.membership.id))[0]?.endsAt).toEqual(renewal);
  });

  it('is lost as cancelled when the member cancels during it', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const cancelledAt = afterRenewal(DAY);
    await recordCancellation(s.tenant, {
      subscriptionId: s.membership.id,
      reason: 'too_expensive',
      offer: null,
      outcome: 'canceled',
      at: cancelledAt,
    });
    // The provider's end arrives after the deadline: the member's cancellation counts.
    const ended = new Date(recovery.deadline.getTime() + HOUR);
    const lost = await loseRecovery(s.tenant, { subscriptionId: s.membership.id, at: ended });
    expect(lost.status === 'lost' && lost.recovery.lossReason).toBe('canceled');

    const t = await paidMember();
    await failOnce(t);
    const direct = await loseRecovery(t.tenant, {
      subscriptionId: t.membership.id,
      at: afterRenewal(DAY),
      canceled: true,
    });
    expect(direct.status === 'lost' && direct.recovery.lossReason).toBe('canceled');
  });
});

describe('the e-mails of a recovery', () => {
  it('go once each: failure, then reminder, and the end only when lost for want of payment', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const now = afterRenewal(2 * HOUR);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'reminder', now)).toBe(false);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'ended', now)).toBe(false);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'failed', now)).toBe(true);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'failed', now)).toBe(false);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'reminder', now)).toBe(true);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'reminder', now)).toBe(false);
    expect(await markRecoveryMailed(s.tenant, 'nonsense', 'failed', now)).toBe(false);

    const end = new Date(recovery.deadline.getTime() + 1);
    await loseRecovery(s.tenant, { subscriptionId: s.membership.id, at: end });
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'ended', end)).toBe(true);
    expect(await markRecoveryMailed(s.tenant, recovery.id, 'ended', end)).toBe(false);

    const t = await paidMember();
    const cancelled = await failOnce(t);
    await loseRecovery(t.tenant, {
      subscriptionId: t.membership.id,
      at: afterRenewal(DAY),
      canceled: true,
    });
    expect(await markRecoveryMailed(t.tenant, cancelled.recovery.id, 'ended', end)).toBe(false);
  });
});

describe('the sweep across creators', () => {
  it('finds e-mails not sent yet, reminders that are due and expired recoveries', async () => {
    const recoveries = createRecoveries(ctx.client);
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const ref = { id: recovery.id, creatorId: s.creator.id, subscriptionId: s.membership.id };
    const before = new Date(recovery.deadline.getTime() - 2 * DAY - 1);
    const due = new Date(recovery.deadline.getTime() - 2 * DAY);
    const mine = (refs: readonly { id: string }[]) => refs.filter((r) => r.id === recovery.id);

    // The reminder follows the first e-mail, which the sweep sends if the event did not.
    expect(mine(await recoveries.dueReminders(due, 2, 500))).toEqual([]);
    const opened = recovery.createdAt;
    expect(mine(await recoveries.unmailedFailures(new Date(opened.getTime() - 1), 500))).toEqual(
      [],
    );
    expect(mine(await recoveries.unmailedFailures(opened, 500))).toEqual([ref]);
    await markRecoveryMailed(s.tenant, recovery.id, 'failed', afterRenewal(2 * HOUR));
    expect(mine(await recoveries.unmailedFailures(due, 500))).toEqual([]);
    expect(mine(await recoveries.dueReminders(before, 2, 500))).toEqual([]);
    expect(mine(await recoveries.dueReminders(due, 2, 500))).toEqual([ref]);
    expect(mine(await recoveries.dueReminders(recovery.deadline, 2, 500))).toEqual([]);

    expect(mine(await recoveries.expired(due, 500))).toEqual([]);
    expect(mine(await recoveries.expired(recovery.deadline, 500))).toEqual([ref]);

    await loseRecovery(s.tenant, { subscriptionId: s.membership.id, at: recovery.deadline });
    expect(mine(await recoveries.expired(recovery.deadline, 500))).toEqual([]);
    expect(mine(await recoveries.unmailedEnds(500))).toEqual([ref]);
    await markRecoveryMailed(s.tenant, recovery.id, 'ended', recovery.deadline);
    expect(mine(await recoveries.unmailedEnds(500))).toEqual([]);

    expect(await recoveries.byId(recovery.id)).toEqual(ref);
    expect(await recoveries.byId('nonsense')).toBeNull();
  });
});

describe('the creator sees only their own recoveries', () => {
  it('lists the open ones by deadline and finds no other creator’s', async () => {
    const s = await paidMember();
    const later = await paidMember();
    const first = await failOnce(s);
    const fan = await createUser(ctx.client);
    const { membership: second } = await payTestMembership(
      s.tenant,
      { tierId: s.tier.id, priceId: s.price.id, userId: fan.id },
      at,
    );
    const secondFailure = await recordFailedInvoice(
      s.tenant,
      failure(second, { failedAt: afterRenewal(2 * HOUR) }),
      { graceDays: GRACE },
    );
    const open = await openRecoveries(s.tenant, 10);
    expect(open.map((row) => row.id)).toEqual([
      first.recovery.id,
      secondFailure.status === 'opened' ? secondFailure.recovery.id : 'missing',
    ]);
    // With the member and tier, for the studio's «Start».
    expect(open[0]).toMatchObject({ userId: s.membership.userId, tierId: s.tier.id });
    expect((await openRecoveries(s.tenant, 1)).map((row) => row.id)).toEqual([first.recovery.id]);
    expect(await openRecoveries(later.tenant, 10)).toEqual([]);
    expect(await findRecovery(later.tenant, first.recovery.id)).toBeNull();
    expect(await openRecoveryOf(later.tenant, s.membership.id)).toBeNull();
    expect(await findRecovery(s.tenant, 'nonsense')).toBeNull();
    expect(await openRecoveryOf(s.tenant, 'nonsense')).toBeNull();
  });
});

describe('the rules the database keeps', () => {
  it('never changes what a recovery is about, and never deletes it', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const update = (data: Record<string, unknown>) =>
      s.tenant.paymentRecovery.update({ where: { id: recovery.id }, data });
    await expectRule(update({ deadline: afterRenewal(30 * DAY) }), 'membershipChange');
    await expectRule(update({ amount: 1 }), 'membershipChange');
    await expectRule(update({ continuesPaidTime: false }), 'membershipChange');
    await expectRule(
      s.tenant.paymentRecovery.delete({ where: { id: recovery.id } }),
      'membershipChange',
    );
    // The facts of the failures move on.
    await update({ attemptCount: 2 });
    // An e-mail stays noted.
    await markRecoveryMailed(s.tenant, recovery.id, 'failed', afterRenewal(2 * HOUR));
    await expectRule(update({ failMailedAt: null }), 'membershipChange');
  });

  it('closes once, with the reason when lost, and stays closed', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const update = (data: Record<string, unknown>) =>
      s.tenant.paymentRecovery.update({ where: { id: recovery.id }, data });
    await expectSqlState(update({ status: 'lost', closedAt: afterRenewal(DAY) }), '23514');
    await expectSqlState(update({ status: 'recovered' }), '23514');
    await loseRecovery(s.tenant, { subscriptionId: s.membership.id, at: afterRenewal(DAY) });
    await expectRule(
      update({ status: 'open', closedAt: null, lossReason: null }),
      'membershipChange',
    );
    await expectRule(update({ attemptCount: 5 }), 'membershipChange');
  });

  it('opens only for a started membership, in its currency, one at a time', async () => {
    const s = await paidMember();
    const { recovery } = await failOnce(s);
    const base = {
      creatorId: s.creator.id,
      subscriptionId: s.membership.id,
      amount: 500,
      currency: 'CHF',
      periodStart: renewal,
      periodEnd: addMonths(renewal, 1),
      continuesPaidTime: true,
      firstFailedAt: renewal,
      lastFailedAt: renewal,
      attemptCount: 1,
      deadline: afterRenewal(GRACE * DAY),
    };
    // A second open one for the same membership.
    await expectSqlState(
      s.tenant.paymentRecovery.create({ data: { ...base, providerInvoiceId: `in_test_${ref()}` } }),
      '23505',
    );
    await loseRecovery(s.tenant, { subscriptionId: s.membership.id, at: afterRenewal(DAY) });
    await expectSqlState(
      s.tenant.paymentRecovery.create({
        data: { ...base, currency: 'EUR', providerInvoiceId: `in_test_${ref()}` },
      }),
      '23514',
    );
    await expectSqlState(
      s.tenant.paymentRecovery.create({
        data: { ...base, status: 'recovered', closedAt: renewal, providerInvoiceId: `in_${ref()}` },
      }),
      '23514',
    );
    await expectSqlState(
      s.tenant.paymentRecovery.create({
        data: { ...base, deadline: renewal, providerInvoiceId: `in_test_${ref()}` },
      }),
      '23514',
    );
    const opened = await openMembership(s.tenant, {
      tierId: s.tier.id,
      priceId: s.price.id,
      buyer: { kind: 'user', userId: (await createUser(ctx.client)).id },
      locale: 'de-CH',
      providerCustomerId: `cus_test_${ref()}`,
    });
    await expectSqlState(
      s.tenant.paymentRecovery.create({
        data: { ...base, subscriptionId: opened.id, providerInvoiceId: `in_test_${ref()}` },
      }),
      '23514',
    );
    expect(recovery.status).toBe('open');
  });
});
