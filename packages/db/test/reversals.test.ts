import { describe, expect, it } from 'vitest';
import { money, paymentJournal, splitPayment, type FeeBearer } from '@aera/domain';
import { translateDbError } from '../src/errors.js';
import { accountBalances, loadJournal, postJournal } from '../src/ledger.js';
import {
  findTransfer,
  markTransferSent,
  openPayoutAccount,
  scheduleTransfer,
  type AccountState,
  type TransferRow,
} from '../src/payments.js';
import {
  attachProviderRefund,
  cancelRefund,
  closeDispute,
  completeRefund,
  disputesOf,
  failRefund,
  findDispute,
  findRefund,
  findShareRecovery,
  fixTransferAmount,
  markDisputeMailed,
  markRefundMailed,
  paymentNoticeOf,
  paymentRecordOf,
  pendingReversalOf,
  providerPaymentOf,
  recordDispute,
  recordProviderRefund,
  recordTransferReversal,
  reversedOfTransfer,
  recoveriesOf,
  refundableOf,
  refundsOf,
  refundsOfPayments,
  refuseTransferReversal,
  requestRefund,
  withdrawDispute,
} from '../src/reversals.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import type { TenantDb } from '../src/tenant.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Refunds and disputes (section 22, F-67): the amount split over what is
 * left of a payment, its effect on access, what the creator gives back
 * (kept from an unsent transfer, taken back from a sent one, or set off
 * against the next), a won dispute and a failed refund giving it back,
 * credit note numbers, and the rules the database keeps.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const at = new Date('2026-12-12T09:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
let sequence = 0;
const ref = (prefix: string) => `${prefix}_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

const fees = (refund: FeeBearer = 'platform') => ({ refundFeeBearer: refund });

/** A creator with a payout account, a post for CHF 5.00 and a product for CHF 15.00. */
async function shop() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const { account } = await openPayoutAccount(tenant, {
    providerAccountId: ref('acct_test'),
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at,
  });
  const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const postPrice = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  return { creator, owner, tenant, fan, account, post, postPrice };
}

type Shop = Awaited<ReturnType<typeof shop>>;

/** A fan buys the post: CHF 5.00, 0.30 payment fee, 0.20 platform fee, 4.50 for the creator. */
async function buyPost(s: Shop, buyerId: string = s.fan.id) {
  const order = await payTestOrder(
    s.tenant,
    {
      kind: 'post',
      postId: s.post.id,
      priceId: s.postPrice.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: buyerId },
      locale: 'de-CH',
    },
    at,
  );
  return { order, paymentId: order.paymentId as string };
}

/** The share transfer of a payment, planned and (if `send`) fixed and sent. */
async function transferOf(s: Shop, paymentId: string, send: boolean): Promise<TransferRow> {
  const { transfer } = await scheduleTransfer(ctx.db, {
    creatorId: s.creator.id,
    paymentId,
    sourceChargeId: null,
    dueAt: at,
  });
  if (!send) return transfer;
  return sendTransfer(s, transfer.id);
}

async function sendTransfer(s: Shop, transferId: string): Promise<TransferRow> {
  const fixed = await fixTransferAmount(s.tenant, transferId);
  if (fixed.status !== 'scheduled') return fixed;
  return markTransferSent(ctx.db, {
    creatorId: s.creator.id,
    transferId,
    payoutAccountId: s.account.id,
    providerTransferId: ref('tr_test'),
    at,
  });
}

async function refunded(
  s: Shop,
  paymentId: string,
  amount: number,
  bearer: FeeBearer = 'platform',
  when: Date = later(HOUR),
) {
  const { refund } = await requestRefund(s.tenant, {
    paymentId,
    amount: money(amount, 'CHF'),
    origin: 'admin',
    requestedBy: s.owner.id,
    reason: 'Doppelt gekauft',
    requestKey: null,
  });
  await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re_test') });
  return completeRefund(s.tenant, { refundId: refund.id, at: when, refundFeeBearer: bearer });
}

async function linesOf(tenant: TenantDb, bookingId: string | null) {
  const journal = await loadJournal(tenant, bookingId ?? '');
  return journal?.lines.map((line) => [line.account, line.amount.amount]);
}

async function balance(tenant: TenantDb, account: string): Promise<bigint> {
  const rows = await accountBalances(tenant);
  return rows.find((row) => row.account === account && row.currency === 'CHF')?.balance ?? 0n;
}

function purchaseAccess(tenant: TenantDb, orderId: string) {
  return tenant.entitlement.findMany({
    where: { sourceType: 'order', sourceId: orderId },
    orderBy: { createdAt: 'asc' },
    select: { revokedAt: true, startsAt: true, resourceType: true },
  });
}

/** The SQLSTATE and message of a refusal straight from pg. */
async function refusal(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as { code?: string; message?: string } | null;
  expect(error).not.toBeNull();
  return { code: error?.code ?? '', message: error?.message ?? '' };
}

describe('refunds', () => {
  it('books a full refund of a purchase, locks it and keeps the share from the unsent transfer', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    const transfer = await transferOf(s, paymentId, false);
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(500, 'CHF'));

    const result = await refunded(s, paymentId, 500);
    expect(result.status).toBe('booked');
    expect(result.refund).toMatchObject({
      status: 'succeeded',
      amount: 500n,
      tax: 0n,
      platformFee: 20n,
      paymentFee: 30n,
      creatorShare: 450n,
      full: true,
      endsAccess: true,
      succeededAt: later(HOUR),
    });
    expect(result.access).toEqual({ lockedOrderId: order.id, endSubscriptionId: null });
    // The platform bears the payment fee (default): it is not taken from the creator.
    expect(await linesOf(s.tenant, result.refund.bookingId)).toEqual([
      ['processor_balance', -500n],
      ['platform_fee', 50n],
      ['creator_payable', 450n],
    ]);
    expect((await purchaseAccess(s.tenant, order.id)).map((row) => row.revokedAt)).toEqual([
      later(HOUR),
    ]);
    // The transfer had not left: the whole share is kept from it.
    expect(result.recovery).toMatchObject({
      kind: 'share',
      amount: 450n,
      status: 'settled',
      reverseAmount: 0n,
    });
    const fixed = await fixTransferAmount(s.tenant, transfer.id);
    expect(fixed).toMatchObject({ amount: 450n, sendAmount: 0n, status: 'settled' });
    expect(await balance(s.tenant, 'creator_payable')).toBe(0n);
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(0, 'CHF'));

    // Told again: the first result, nothing booked twice.
    const again = await completeRefund(s.tenant, {
      refundId: result.refund.id,
      at: later(2 * HOUR),
      ...fees(),
    });
    expect(again).toMatchObject({ status: 'already', access: result.access });
    expect(again.recovery?.id).toBe(result.recovery?.id);
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'refund' } })).toBe(1);
  });

  it('splits a partial refund over what is left and leaves access as it is', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    const first = await refunded(s, paymentId, 200);
    // 200 of 500 by largest remainder over tax 0, platform 20, fee 30, share 450.
    expect(first.refund).toMatchObject({
      platformFee: 8n,
      paymentFee: 12n,
      creatorShare: 180n,
      full: false,
      endsAccess: false,
    });
    expect(first.access).toEqual({ lockedOrderId: null, endSubscriptionId: null });
    expect((await purchaseAccess(s.tenant, order.id))[0]?.revokedAt).toBeNull();
    // No transfer planned yet: the share stays an open debt.
    expect(first.recovery).toMatchObject({ amount: 180n, status: 'open', reverseAmount: 0n });
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(300, 'CHF'));

    await expect(
      requestRefund(s.tenant, {
        paymentId,
        amount: money(301, 'CHF'),
        origin: 'admin',
        requestedBy: s.owner.id,
        reason: null,
        requestKey: null,
      }),
    ).rejects.toMatchObject({ code: 'too_much' });

    // The rest takes exactly what is left of every part, and ends the purchase.
    const rest = await refunded(s, paymentId, 300);
    expect(rest.refund).toMatchObject({
      platformFee: 12n,
      paymentFee: 18n,
      creatorShare: 270n,
      full: true,
      endsAccess: true,
    });
    expect(rest.access.lockedOrderId).toBe(order.id);
    expect((await refundsOf(s.tenant, paymentId)).map((row) => row.amount)).toEqual([200n, 300n]);
  });

  it('lets the creator bear the payment fee when configured', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const result = await refunded(s, paymentId, 500, 'creator');
    expect(await linesOf(s.tenant, result.refund.bookingId)).toEqual([
      ['processor_balance', -500n],
      ['platform_fee', 20n],
      ['creator_payable', 480n],
    ]);
    expect(result.recovery).toMatchObject({ amount: 480n, status: 'open' });
  });

  it('counts pending refunds, refuses odd amounts and answers a request key once', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const ask = (amount: number, requestKey: string | null = null, currency = 'CHF') =>
      requestRefund(s.tenant, {
        paymentId,
        amount: money(amount, currency),
        origin: 'admin',
        requestedBy: s.owner.id,
        reason: null,
        requestKey,
      });
    const first = await ask(400, 'admin:refund:1');
    expect(first).toMatchObject({ created: true, refund: { status: 'pending', origin: 'admin' } });
    expect(await ask(400, 'admin:refund:1')).toEqual({ created: false, refund: first.refund });
    await expect(ask(100, 'admin:refund:1')).rejects.toMatchObject({ code: 'conflict' });
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(100, 'CHF'));
    await expect(ask(101)).rejects.toMatchObject({ code: 'too_much' });
    await expect(ask(0)).rejects.toMatchObject({ code: 'amount_invalid' });
    await expect(ask(50, null, 'EUR')).rejects.toMatchObject({ code: 'amount_invalid' });

    // Two at once with the same key: one refund.
    const both = await Promise.all([ask(50, 'admin:refund:2'), ask(50, 'admin:refund:2')]);
    expect(both.filter((result) => result.created)).toHaveLength(1);
    expect(both[0]?.refund.id).toBe(both[1]?.refund.id);
  });

  it('refuses a booking that is not the payment of an order or a membership', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const booked = await refunded(s, paymentId, 100);
    const ask = (id: string) =>
      requestRefund(s.tenant, {
        paymentId: id,
        amount: money(100, 'CHF'),
        origin: 'automatic',
        requestedBy: null,
        reason: null,
        requestKey: null,
      });
    await expect(ask(booked.refund.bookingId as string)).rejects.toMatchObject({
      code: 'not_a_payment',
    });
    await expect(ask(someUuid())).rejects.toMatchObject({ code: 'not_a_payment' });
    await expect(ask('not-a-uuid')).rejects.toMatchObject({ code: 'not_a_payment' });
  });

  it('takes back a share that was sent with a transfer reversal', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const transfer = await transferOf(s, paymentId, true);
    expect(transfer).toMatchObject({ status: 'sent', sendAmount: 450n });
    const result = await refunded(s, paymentId, 500);
    const recovery = result.recovery;
    expect(recovery).toMatchObject({
      amount: 450n,
      status: 'open',
      reverseAmount: 450n,
      reversalBookingId: null,
    });
    const pending = await ctx.db.reversals.pendingReversals(1000);
    expect(pending).toContainEqual({
      recoveryId: recovery?.id,
      creatorId: s.creator.id,
      amount: 450n,
      currency: 'CHF',
      providerTransferId: transfer.providerTransferId,
    });
    // The creator owes the share until the provider takes it back.
    expect(await balance(s.tenant, 'creator_payable')).toBe(450n);
    expect(await reversedOfTransfer(s.tenant, transfer.id)).toBe(0n);

    const reversed = await recordTransferReversal(s.tenant, {
      recoveryId: recovery?.id as string,
      providerReversalId: 'trr_one',
      at: later(2 * HOUR),
    });
    expect(reversed).toMatchObject({ status: 'settled', providerReversalId: 'trr_one' });
    expect(await linesOf(s.tenant, reversed.reversalBookingId)).toEqual([
      ['processor_balance', 450n],
      ['creator_payable', -450n],
    ]);
    expect(await balance(s.tenant, 'creator_payable')).toBe(0n);
    // What the reconciliation holds against the provider's reversed amount.
    expect(await reversedOfTransfer(s.tenant, transfer.id)).toBe(450n);
    const other = await shop();
    expect(await reversedOfTransfer(other.tenant, transfer.id)).toBe(0n);
    expect(await reversedOfTransfer(s.tenant, 'nope')).toBe(0n);
    expect(
      await recordTransferReversal(s.tenant, {
        recoveryId: reversed.id,
        providerReversalId: 'trr_one',
        at: later(3 * HOUR),
      }),
    ).toEqual(reversed);
    await expect(
      recordTransferReversal(s.tenant, {
        recoveryId: reversed.id,
        providerReversalId: 'trr_two',
        at: later(3 * HOUR),
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(
      (await ctx.db.reversals.pendingReversals(1000)).map((row) => row.recoveryId),
    ).not.toContain(reversed.id);
  });

  it('sets a refused reversal off against the next transfers, oldest debt first', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    await transferOf(s, sold.paymentId, true);
    const first = await refunded(s, sold.paymentId, 500);
    const firstId = first.recovery?.id as string;
    const refused = await refuseTransferReversal(s.tenant, {
      recoveryId: firstId,
      error: 'insufficient_funds',
    });
    expect(refused).toMatchObject({
      status: 'open',
      reverseAmount: 0n,
      reversalError: 'insufficient_funds',
    });
    // A refused reversal is refused once; asked again, nothing changes.
    expect(await refuseTransferReversal(s.tenant, { recoveryId: firstId, error: 'x' })).toEqual(
      refused,
    );
    await expect(
      recordTransferReversal(s.tenant, { recoveryId: firstId, providerReversalId: 'trr', at }),
    ).rejects.toMatchObject({ code: 'conflict' });

    // A second payment of 4.50 for the creator covers all of the 4.50 debt.
    const next = await buyPost(s);
    const nextTransfer = await transferOf(s, next.paymentId, false);
    const fixed = await fixTransferAmount(s.tenant, nextTransfer.id);
    expect(fixed).toMatchObject({ sendAmount: 0n, status: 'settled' });
    expect((await findShareRecovery(s.tenant, firstId))?.status).toBe('settled');
    // Fixed once: asked again, the transfer stays as it is.
    expect(await fixTransferAmount(s.tenant, nextTransfer.id)).toEqual(fixed);

    // Two debts of 1.80 and 2.70 against a 4.50 transfer: both covered, oldest first.
    const third = await buyPost(s);
    const small = await refunded(s, third.paymentId, 200);
    const big = await refunded(s, third.paymentId, 300);
    expect([small.recovery?.status, big.recovery?.status]).toEqual(['open', 'open']);
    const fourth = await buyPost(s);
    const fourthTransfer = await transferOf(s, fourth.paymentId, false);
    expect(await fixTransferAmount(s.tenant, fourthTransfer.id)).toMatchObject({
      sendAmount: 0n,
      status: 'settled',
    });
    const offsets = await s.tenant.transferOffset.findMany({
      where: { transferId: fourthTransfer.id },
      orderBy: { createdAt: 'asc' },
      select: { recoveryId: true, amount: true },
    });
    expect(offsets).toEqual([
      { recoveryId: small.recovery?.id, amount: 180n },
      { recoveryId: big.recovery?.id, amount: 270n },
    ]);
    // The third payment's own transfer now has nothing left to send.
    const thirdTransfer = await transferOf(s, third.paymentId, false);
    expect(await fixTransferAmount(s.tenant, thirdTransfer.id)).toMatchObject({
      sendAmount: 450n,
      status: 'scheduled',
    });
    expect(await balance(s.tenant, 'creator_payable')).toBe(-450n);
  });

  it('sends what is left after a part of the debt', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    const debt = await refunded(s, sold.paymentId, 100);
    expect(debt.recovery).toMatchObject({ amount: 90n, status: 'open' });
    const next = await buyPost(s);
    const sent = await transferOf(s, next.paymentId, true);
    expect(sent).toMatchObject({ amount: 450n, sendAmount: 360n, status: 'sent' });
    expect(await linesOf(s.tenant, sent.bookingId)).toEqual([
      ['creator_payable', 360n],
      ['processor_balance', -360n],
    ]);
    expect((await findShareRecovery(s.tenant, debt.recovery?.id as string))?.status).toBe(
      'settled',
    );
  });

  it('ends the membership when its current period is refunded in full, not otherwise', async () => {
    const s = await shop();
    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { membership, payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: s.fan.id },
      at,
    );
    const partial = await refunded(s, payment.paymentId, 100);
    expect(partial.access).toEqual({ lockedOrderId: null, endSubscriptionId: null });
    const rest = await refunded(s, payment.paymentId, 400);
    expect(rest.access).toEqual({ lockedOrderId: null, endSubscriptionId: membership.id });
    expect(rest.refund.endsAccess).toBe(true);

    // A past period refunded in full ends nothing.
    const other = await createUser(ctx.client);
    const past = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: other.id },
      new Date('2026-10-01T00:00:00.000Z'),
    );
    const old = await refunded(s, past.payment.paymentId, 500);
    expect(old.access).toEqual({ lockedOrderId: null, endSubscriptionId: null });
    expect(old.refund).toMatchObject({ full: true, endsAccess: false });
  });

  it('only moves money for a tip', async () => {
    const s = await shop();
    const tip = await payTestOrder(
      s.tenant,
      {
        kind: 'tip',
        amount: 1000,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        tipMessage: null,
        locale: 'de-CH',
      },
      at,
    );
    const result = await refunded(s, tip.paymentId as string, 1000);
    expect(result.refund).toMatchObject({ full: true, endsAccess: false });
    expect(result.access).toEqual({ lockedOrderId: null, endSubscriptionId: null });
  });

  it('records a refund made at the provider once, and links the one Aera asked for', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const dashboard = { paymentId, providerRefundId: 're_dash', amount: money(100, 'CHF') };
    const made = await recordProviderRefund(s.tenant, { ...dashboard, refundId: null });
    expect(made).toMatchObject({
      created: true,
      refund: { origin: 'provider', status: 'pending', requestedBy: null },
    });
    expect(await recordProviderRefund(s.tenant, { ...dashboard, refundId: null })).toEqual({
      created: false,
      refund: made.refund,
    });
    const both = await Promise.all([
      recordProviderRefund(s.tenant, { ...dashboard, providerRefundId: 're_race', refundId: null }),
      recordProviderRefund(s.tenant, { ...dashboard, providerRefundId: 're_race', refundId: null }),
    ]);
    expect(both[0]?.refund.id).toBe(both[1]?.refund.id);

    const { refund: asked } = await requestRefund(s.tenant, {
      paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: null,
      requestKey: null,
    });
    const linked = await recordProviderRefund(s.tenant, {
      paymentId,
      providerRefundId: 're_asked',
      amount: money(100, 'CHF'),
      refundId: asked.id,
    });
    expect(linked).toMatchObject({
      created: false,
      refund: { id: asked.id, providerRefundId: 're_asked' },
    });
    await expect(
      attachProviderRefund(s.tenant, { refundId: asked.id, providerRefundId: 're_other' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      attachProviderRefund(s.tenant, { refundId: someUuid(), providerRefundId: 're_x' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(await ctx.db.reversals.refundByProvider('re_asked')).toEqual({
      creatorId: s.creator.id,
      id: asked.id,
    });
    expect(await ctx.db.reversals.refundByProvider('')).toBeNull();

    // 300 of 500 stand. What the provider says it refunded beyond the payment,
    // or in another currency, is a difference for a person, not a row.
    const beyond = { paymentId, refundId: null, amount: money(201, 'CHF') };
    await expect(
      recordProviderRefund(s.tenant, { ...beyond, providerRefundId: 're_beyond' }),
    ).rejects.toMatchObject({ code: 'too_much' });
    await expect(
      recordProviderRefund(s.tenant, {
        ...beyond,
        providerRefundId: 're_euro',
        amount: money(100, 'EUR'),
      }),
    ).rejects.toMatchObject({ code: 'amount_invalid' });
    // Four that fit alone but not together: only the first is recorded, the
    // others are refused, under the creator's money lock.
    const racing = await Promise.allSettled(
      ['re_one', 're_two', 're_three', 're_four'].map((providerRefundId) =>
        recordProviderRefund(s.tenant, { ...beyond, providerRefundId, amount: money(150, 'CHF') }),
      ),
    );
    expect(racing.map((outcome) => outcome.status).sort()).toEqual([
      'fulfilled',
      'rejected',
      'rejected',
      'rejected',
    ]);
    for (const outcome of racing) {
      if (outcome.status === 'rejected') {
        expect(outcome.reason).toMatchObject({ code: 'too_much' });
      }
    }
    const standing = await s.tenant.refund.aggregate({
      where: { paymentId, status: { in: ['pending', 'succeeded'] } },
      _sum: { amount: true },
    });
    expect(standing._sum.amount).toBe(450n);
  });

  it('fails and cancels pending refunds', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const ask = () =>
      requestRefund(s.tenant, {
        paymentId,
        amount: money(100, 'CHF'),
        origin: 'automatic',
        requestedBy: null,
        reason: null,
        requestKey: null,
      });
    const { refund: one } = await ask();
    const failed = await failRefund(s.tenant, { refundId: one.id, reason: ' ', at });
    expect(failed).toMatchObject({
      status: 'failed',
      refund: { status: 'failed', failureReason: 'unknown', bookingId: null },
      returnTransfer: null,
    });
    expect((await failRefund(s.tenant, { refundId: one.id, reason: 'x', at })).status).toBe(
      'already',
    );
    await expect(
      completeRefund(s.tenant, { refundId: one.id, at, ...fees() }),
    ).rejects.toMatchObject({ code: 'not_pending' });

    const { refund: two } = await ask();
    expect(await cancelRefund(s.tenant, two.id)).toBe(true);
    expect(await cancelRefund(s.tenant, two.id)).toBe(false);
    expect(await cancelRefund(s.tenant, 'nope')).toBe(false);
    expect((await findRefund(s.tenant, two.id))?.status).toBe('canceled');
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(500, 'CHF'));

    // Only refunds Aera asked for and the provider has not taken wait in the sweep.
    const { refund: three } = await ask();
    // Rows are stamped by the database clock.
    const soon = new Date(Date.now() + HOUR);
    const waiting = await ctx.db.reversals.unsentRefunds(soon, 1000);
    expect(waiting).toContainEqual({ id: three.id, creatorId: s.creator.id });
    expect(waiting.map((row) => row.id)).not.toContain(two.id);
    await attachProviderRefund(s.tenant, { refundId: three.id, providerRefundId: 're_three' });
    expect((await ctx.db.reversals.unsentRefunds(soon, 1000)).map((row) => row.id)).not.toContain(
      three.id,
    );
  });

  it('books back a refund that failed after it succeeded and gives the share back', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    await transferOf(s, paymentId, true);
    const result = await refunded(s, paymentId, 500);
    const recoveryId = result.recovery?.id as string;
    // The provider has not taken the share back yet: wait for it.
    await expect(
      failRefund(s.tenant, { refundId: result.refund.id, reason: 'expired_card', at: later(HOUR) }),
    ).rejects.toMatchObject({ code: 'reversal_pending' });
    await recordTransferReversal(s.tenant, {
      recoveryId,
      providerReversalId: 'trr_back',
      at: later(HOUR),
    });

    const failed = await failRefund(s.tenant, {
      refundId: result.refund.id,
      reason: 'expired_card',
      at: later(2 * HOUR),
    });
    expect(failed.refund).toMatchObject({ status: 'failed', failureReason: 'expired_card' });
    expect(failed.returnTransfer).toMatchObject({
      kind: 'recovery_return',
      recoveryId,
      amount: 450n,
      status: 'scheduled',
      sendAmount: null,
    });
    const reversal = await s.tenant.ledgerTransaction.findFirst({
      where: { idempotencyKey: `refund:${result.refund.id}:failed` },
      select: { kind: true, reversesId: true },
    });
    expect(reversal).toEqual({ kind: 'reversal', reversesId: result.refund.bookingId });
    expect((await findShareRecovery(s.tenant, recoveryId))?.status).toBe('lifted');
    // Access stays ended.
    expect((await purchaseAccess(s.tenant, order.id)).every((row) => row.revokedAt)).toBe(true);
    // What is left of the payment counts the failed refund no more.
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(500, 'CHF'));

    // The share goes back with its own transfer; then the books are where they were.
    const back = await sendTransfer(s, failed.returnTransfer?.id as string);
    expect(back).toMatchObject({ status: 'sent', sendAmount: 450n });
    expect(await balance(s.tenant, 'creator_payable')).toBe(0n);
    expect(await balance(s.tenant, 'processor_balance')).toBe(500n - 450n);
  });

  it('numbers a credit note once and notes the mail after it', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const { refund } = await refunded(s, paymentId, 500);
    expect(await markRefundMailed(s.tenant, refund.id, at)).toBe(false);
    const year = 2026;
    const numbers = await Promise.all([
      ctx.db.reversals.assignCreditNoteNumber({
        refundId: refund.id,
        creatorId: s.creator.id,
        year,
      }),
      ctx.db.reversals.assignCreditNoteNumber({
        refundId: refund.id,
        creatorId: s.creator.id,
        year,
      }),
    ]);
    expect(numbers[0]).toMatch(/^2026-\d{6}$/);
    expect(numbers[1]).toBe(numbers[0]);
    expect((await findRefund(s.tenant, refund.id))?.creditNoteNumber).toBe(numbers[0]);
    expect(await markRefundMailed(s.tenant, refund.id, at)).toBe(true);
    expect(await markRefundMailed(s.tenant, refund.id, at)).toBe(false);
    expect(await markRefundMailed(s.tenant, 'nope', at)).toBe(false);

    const { refund: pending } = await requestRefund(s.tenant, {
      paymentId: (await buyPost(s)).paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: null,
      requestKey: null,
    });
    await expect(
      ctx.db.reversals.assignCreditNoteNumber({
        refundId: pending.id,
        creatorId: s.creator.id,
        year,
      }),
    ).rejects.toMatchObject({ code: 'not_pending' });
    const { creator: other } = await createCreator(ctx.client);
    await expect(
      ctx.db.reversals.assignCreditNoteNumber({ refundId: refund.id, creatorId: other.id, year }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      ctx.db.reversals.assignCreditNoteNumber({ refundId: 'x', creatorId: other.id, year }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('disputes', () => {
  const report = (paymentId: string, providerDisputeId: string, amount = 500) => ({
    paymentId,
    providerDisputeId,
    amount: money(amount, 'CHF'),
    reason: 'fraudulent',
    providerStatus: 'needs_response',
    evidenceDueBy: new Date('2026-12-26T00:00:00.000Z'),
  });

  async function withdrawn(s: Shop, paymentId: string, bearer: FeeBearer = 'platform') {
    const { dispute } = await recordDispute(s.tenant, report(paymentId, ref('dp_test')));
    return withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: later(HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: bearer,
    });
  }

  it('records a dispute once and keeps it up to date', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const first = await recordDispute(s.tenant, report(paymentId, 'dp_once'));
    expect(first).toMatchObject({
      created: true,
      dispute: { amount: 500n, reason: 'fraudulent', withdrawalId: null, outcome: null },
    });
    const updated = await recordDispute(s.tenant, {
      ...report(paymentId, 'dp_once', 400),
      providerStatus: 'under_review',
      reason: '',
    });
    expect(updated).toMatchObject({
      created: false,
      dispute: {
        id: first.dispute.id,
        amount: 400n,
        providerStatus: 'under_review',
        reason: 'general',
      },
    });
    const race = await Promise.all([
      recordDispute(s.tenant, report(paymentId, 'dp_race')),
      recordDispute(s.tenant, report(paymentId, 'dp_race')),
    ]);
    expect(race[0]?.dispute.id).toBe(race[1]?.dispute.id);
    const other = await buyPost(s);
    await expect(recordDispute(s.tenant, report(other.paymentId, 'dp_once'))).rejects.toMatchObject(
      { code: 'conflict' },
    );
    expect((await disputesOf(s.tenant, paymentId)).length).toBe(2);
    expect(await ctx.db.reversals.openDisputes(10_000)).toContainEqual({
      creatorId: s.creator.id,
      providerDisputeId: 'dp_once',
    });
    expect(await ctx.db.reversals.disputeByProvider('dp_once')).toEqual({
      creatorId: s.creator.id,
      id: first.dispute.id,
    });
  });

  it('books the withdrawal and the fee, locks the purchase and keeps refunds out', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    await transferOf(s, paymentId, true);
    const result = await withdrawn(s, paymentId, 'creator');
    expect(result.status).toBe('booked');
    expect(result.dispute).toMatchObject({
      platformFee: 20n,
      paymentFee: 30n,
      creatorShare: 450n,
      fee: 1500n,
    });
    expect(result.access.lockedOrderId).toBe(order.id);
    expect(await linesOf(s.tenant, result.dispute.withdrawalId)).toEqual([
      ['processor_balance', -500n],
      ['platform_fee', 50n],
      ['creator_payable', 450n],
    ]);
    expect(await linesOf(s.tenant, result.dispute.feeBookingId)).toEqual([
      ['payment_fee', -1500n],
      ['creator_payable', 1500n],
    ]);
    // The share comes back from the sent transfer; the fee is the creator's debt.
    expect(result.recoveries.map((row) => [row.kind, row.amount, row.reverseAmount])).toEqual([
      ['share', 450n, 450n],
      ['dispute_fee', 1500n, 0n],
    ]);
    expect((await purchaseAccess(s.tenant, order.id))[0]?.revokedAt).toEqual(later(HOUR));
    await expect(
      requestRefund(s.tenant, {
        paymentId,
        amount: money(100, 'CHF'),
        origin: 'admin',
        requestedBy: s.owner.id,
        reason: null,
        requestKey: null,
      }),
    ).rejects.toMatchObject({ code: 'disputed' });

    const again = await withdrawDispute(s.tenant, {
      disputeId: result.dispute.id,
      at: later(2 * HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'creator',
    });
    expect(again.status).toBe('already');
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'dispute' } })).toBe(2);
  });

  it('gives everything back when the dispute is won', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    await transferOf(s, paymentId, true);
    const taken = await withdrawn(s, paymentId, 'creator');
    const [share, fee] = taken.recoveries;
    await recordTransferReversal(s.tenant, {
      recoveryId: share?.id as string,
      providerReversalId: 'trr_dispute',
      at: later(HOUR),
    });
    // 6.00 of the 15.00 fee is kept from the next transfer.
    const next = await buyPost(s);
    const nextTransfer = await transferOf(s, next.paymentId, true);
    expect(nextTransfer).toMatchObject({ sendAmount: 0n, status: 'settled' });

    const closed = await closeDispute(s.tenant, {
      disputeId: taken.dispute.id,
      outcome: 'won',
      providerStatus: 'won',
      at: later(10 * HOUR),
      feeReturned: true,
    });
    expect(closed.status).toBe('closed');
    expect(closed.dispute).toMatchObject({ outcome: 'won', closedAt: later(10 * HOUR) });
    expect(closed.reopenedOrderId).toBe(order.id);
    expect(closed.returnTransfers.map((row) => [row.recoveryId, row.amount])).toEqual([
      [share?.id, 450n],
      [fee?.id, 450n],
    ]);
    // A transfer that gives money back is never reversed.
    expect(await reversedOfTransfer(s.tenant, closed.returnTransfers[0]?.id as string)).toBe(0n);
    // Closed, so the reconciliation no longer reads it again.
    expect(
      (await ctx.db.reversals.openDisputes(10_000)).map((row) => row.providerDisputeId),
    ).not.toContain(closed.dispute.providerDisputeId);
    const access = await purchaseAccess(s.tenant, order.id);
    expect(access.map((row) => row.revokedAt === null)).toEqual([false, true]);
    expect(access[1]).toMatchObject({ startsAt: later(10 * HOUR), resourceType: 'post' });
    // One entitlement in force per order, even after the win.
    const third = await refusal(
      sql(
        `INSERT INTO entitlements (id, user_id, creator_id, resource_type, resource_id, source_type, source_id, starts_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'post', $3, 'order', $4, now(), now())`,
        [s.fan.id, s.creator.id, s.post.id, order.id],
      ),
    );
    expect(third.code).toBe('23505');
    expect((await recoveriesOf(s.tenant, paymentId)).map((row) => row.status)).toEqual([
      'lifted',
      'lifted',
    ]);
    const reversals = await s.tenant.ledgerTransaction.findMany({
      where: { kind: 'reversal' },
      select: { reversesId: true },
    });
    expect(reversals.map((row) => row.reversesId).sort()).toEqual(
      [taken.dispute.withdrawalId, taken.dispute.feeBookingId].sort(),
    );
    // Refunds are possible again on what is left.
    expect(await refundableOf(s.tenant, paymentId)).toEqual(money(500, 'CHF'));
    for (const transfer of closed.returnTransfers) await sendTransfer(s, transfer.id);
    // Both payments' shares are with the creator again; nothing is owed.
    expect(await balance(s.tenant, 'creator_payable')).toBe(0n);

    expect(
      (
        await closeDispute(s.tenant, {
          disputeId: taken.dispute.id,
          outcome: 'won',
          providerStatus: 'won',
          at: later(11 * HOUR),
          feeReturned: true,
        })
      ).status,
    ).toBe('already');
  });

  it('keeps the fee when it is not returned and opens nothing a refund ended', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    // A refund of 1.00 first, then a dispute over the 4.00 that are left.
    await refunded(s, paymentId, 100);
    const { dispute } = await recordDispute(s.tenant, report(paymentId, 'dp_rest', 400));
    const taken = await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: later(HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'platform',
    });
    expect(taken.recoveries.map((row) => row.kind)).toEqual(['share']);
    expect(await linesOf(s.tenant, taken.dispute.feeBookingId)).toEqual([
      ['payment_fee', -1500n],
      ['platform_fee', 1500n],
    ]);
    const closed = await closeDispute(s.tenant, {
      disputeId: dispute.id,
      outcome: 'won',
      providerStatus: 'won',
      at: later(2 * HOUR),
      feeReturned: false,
    });
    // Nothing had been sent or kept: the open debt just ends.
    expect(closed.returnTransfers).toEqual([]);
    expect(closed.reopenedOrderId).toBe(order.id);
    expect(
      await s.tenant.ledgerTransaction.count({
        where: { reversesId: taken.dispute.feeBookingId },
      }),
    ).toBe(0);

    // A purchase a full refund ended stays locked after a won dispute.
    const s2 = await shop();
    const sold = await buyPost(s2);
    await refunded(s2, sold.paymentId, 500);
    await expect(
      recordDispute(s2.tenant, report(sold.paymentId, 'dp_after', 500)).then(({ dispute: d }) =>
        withdrawDispute(s2.tenant, {
          disputeId: d.id,
          at: later(HOUR),
          fee: null,
          refundFeeBearer: 'platform',
          disputeFeeBearer: 'platform',
        }),
      ),
    ).rejects.toMatchObject({ code: 'too_much' });
  });

  it('moves nothing when the dispute is lost, and ends a membership whatever the period', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const taken = await withdrawn(s, paymentId);
    const lost = await closeDispute(s.tenant, {
      disputeId: taken.dispute.id,
      outcome: 'lost',
      providerStatus: 'lost',
      at: later(2 * HOUR),
      feeReturned: false,
    });
    expect(lost).toMatchObject({ status: 'closed', reopenedOrderId: null, returnTransfers: [] });
    expect((await recoveriesOf(s.tenant, paymentId)).map((row) => row.status)).toEqual(['open']);
    expect(await markDisputeMailed(s.tenant, taken.dispute.id, at)).toBe(true);
    expect(await markDisputeMailed(s.tenant, taken.dispute.id, at)).toBe(false);

    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { membership, payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: s.fan.id },
      new Date('2026-10-01T00:00:00.000Z'),
    );
    const disputed = await withdrawn(s, payment.paymentId);
    expect(disputed.access).toEqual({ lockedOrderId: null, endSubscriptionId: membership.id });
    expect(await ctx.db.reversals.paymentByProviderPayment(payment.providerPaymentId)).toEqual({
      creatorId: s.creator.id,
      paymentId: payment.paymentId,
    });
  });

  it('books a fee reported after the withdrawal, and only in the payment currency', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    const { dispute } = await recordDispute(s.tenant, report(paymentId, 'dp_late'));
    const base = {
      disputeId: dispute.id,
      at: later(HOUR),
      refundFeeBearer: 'platform' as const,
      disputeFeeBearer: 'platform' as const,
    };
    const first = await withdrawDispute(s.tenant, { ...base, fee: null });
    expect(first.dispute).toMatchObject({ fee: null, feeBookingId: null });
    await expect(
      withdrawDispute(s.tenant, { ...base, fee: money(1500, 'EUR') }),
    ).rejects.toMatchObject({ code: 'amount_invalid' });
    const second = await withdrawDispute(s.tenant, { ...base, fee: money(1500, 'CHF') });
    expect(second.status).toBe('booked');
    expect(second.dispute.fee).toBe(1500n);
    expect(await ctx.db.reversals.paymentByProviderPayment(order.providerPaymentId ?? '')).toEqual({
      creatorId: s.creator.id,
      paymentId,
    });
    expect(await ctx.db.reversals.paymentByProviderPayment('pi_unknown')).toBeNull();
    expect(await ctx.db.reversals.paymentByProviderPayment('')).toBeNull();
  });
});

describe('recoveries in between', () => {
  const dispute = async (
    s: Shop,
    paymentId: string,
    amount = 500,
    bearer: FeeBearer = 'platform',
  ) => {
    const { dispute: row } = await recordDispute(s.tenant, {
      paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(amount, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    });
    return withdrawDispute(s.tenant, {
      disputeId: row.id,
      at: later(HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: bearer,
    });
  };
  const win = (s: Shop, disputeId: string, feeReturned = false) =>
    closeDispute(s.tenant, {
      disputeId,
      outcome: 'won',
      providerStatus: '',
      at: later(5 * HOUR),
      feeReturned,
    });

  it('keeps what an unsent transfer has and leaves the rest open', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    const own = await transferOf(s, sold.paymentId, false);
    const result = await refunded(s, sold.paymentId, 500, 'creator');
    expect(result.recovery).toMatchObject({ amount: 480n, status: 'open', reverseAmount: 0n });
    expect(await fixTransferAmount(s.tenant, own.id)).toMatchObject({
      sendAmount: 0n,
      status: 'settled',
    });
    const next = await buyPost(s);
    const nextTransfer = await transferOf(s, next.paymentId, true);
    expect(nextTransfer).toMatchObject({ sendAmount: 420n, status: 'sent' });
    expect((await findShareRecovery(s.tenant, result.recovery?.id as string))?.status).toBe(
      'settled',
    );
  });

  it('leaves the debt open when the own transfer is fixed but not sent', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    const own = await transferOf(s, sold.paymentId, false);
    expect((await fixTransferAmount(s.tenant, own.id)).sendAmount).toBe(450n);
    const result = await refunded(s, sold.paymentId, 500);
    expect(result.recovery).toMatchObject({ amount: 450n, status: 'open', reverseAmount: 0n });
    expect(await s.tenant.transferOffset.count({ where: { transferId: own.id } })).toBe(0);
  });

  it('keeps a recovery open while its reversal is under way', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    await transferOf(s, sold.paymentId, true);
    const result = await refunded(s, sold.paymentId, 500, 'creator');
    const recoveryId = result.recovery?.id as string;
    // 4.50 come back from the sent transfer, 0.30 are kept from the next one.
    expect(result.recovery).toMatchObject({ amount: 480n, reverseAmount: 450n, status: 'open' });
    const second = await transferOf(s, (await buyPost(s)).paymentId, true);
    expect(second.sendAmount).toBe(420n);
    expect((await findShareRecovery(s.tenant, recoveryId))?.status).toBe('open');
    // Nothing is left to keep: the third transfer goes out in full.
    const third = await transferOf(s, (await buyPost(s)).paymentId, true);
    expect(third.sendAmount).toBe(450n);
    const settled = await recordTransferReversal(s.tenant, {
      recoveryId,
      providerReversalId: 'trr_late',
      at: later(2 * HOUR),
    });
    expect(settled.status).toBe('settled');
  });

  it('releases what an unsent transfer kept back when the dispute is won', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    const own = await transferOf(s, sold.paymentId, false);
    const taken = await dispute(s, sold.paymentId);
    expect(taken.recoveries.map((row) => row.status)).toEqual(['settled']);
    // Asked again later, the dispute keeps its amount once the money is withdrawn.
    const again = await recordDispute(s.tenant, {
      paymentId: sold.paymentId,
      providerDisputeId: taken.dispute.providerDisputeId,
      amount: money(300, 'CHF'),
      reason: 'fraudulent',
      providerStatus: '',
      evidenceDueBy: null,
    });
    expect(again.dispute).toMatchObject({ amount: 500n, providerStatus: 'unknown' });
    const closed = await win(s, taken.dispute.id);
    expect(closed.returnTransfers).toEqual([]);
    expect(closed.dispute.providerStatus).toBe('closed');
    expect((await recoveriesOf(s.tenant, sold.paymentId)).map((row) => row.status)).toEqual([
      'lifted',
    ]);
    expect(await fixTransferAmount(s.tenant, own.id)).toMatchObject({
      sendAmount: 450n,
      status: 'scheduled',
    });
  });

  it('keeps a fee the creator bears when it is not returned', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    const taken = await dispute(s, sold.paymentId, 500, 'creator');
    await win(s, taken.dispute.id, false);
    expect(
      (await recoveriesOf(s.tenant, sold.paymentId)).map((row) => [row.kind, row.status]),
    ).toEqual([
      ['share', 'lifted'],
      ['dispute_fee', 'open'],
    ]);
  });

  it('opens no purchase a full refund ended', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    const taken = await dispute(s, paymentId, 100);
    // The provider refunded the rest from its dashboard meanwhile.
    const { refund } = await recordProviderRefund(s.tenant, {
      paymentId,
      providerRefundId: 're_rest',
      amount: money(400, 'CHF'),
      refundId: null,
    });
    const done = await completeRefund(s.tenant, {
      refundId: refund.id,
      at: later(2 * HOUR),
      ...fees(),
    });
    expect(done.refund).toMatchObject({ full: true, endsAccess: true });
    const closed = await win(s, taken.dispute.id);
    expect(closed.reopenedOrderId).toBeNull();
    expect((await purchaseAccess(s.tenant, order.id)).map((row) => row.revokedAt !== null)).toEqual(
      [true],
    );
  });

  it('opens a product again, and nothing for a membership or a tip', async () => {
    const s = await shop();
    const product = await s.tenant.product.create({
      data: { creatorId: s.creator.id, name: 'Sample-Paket' },
    });
    const price = await s.tenant.price.create({
      data: { creatorId: s.creator.id, productId: product.id, amount: 1500, currency: 'CHF' },
    });
    const bought = await payTestOrder(
      s.tenant,
      {
        kind: 'product',
        productId: product.id,
        priceId: price.id,
        amount: 1500,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        locale: 'en',
      },
      at,
    );
    const taken = await dispute(s, bought.paymentId as string, 1500);
    const closed = await win(s, taken.dispute.id);
    expect(closed.reopenedOrderId).toBe(bought.id);
    expect((await purchaseAccess(s.tenant, bought.id))[1]).toMatchObject({
      resourceType: 'product',
      revokedAt: null,
    });

    const tip = await payTestOrder(
      s.tenant,
      {
        kind: 'tip',
        amount: 1000,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        tipMessage: null,
        locale: 'de-CH',
      },
      at,
    );
    const tipped = await dispute(s, tip.paymentId as string, 1000);
    expect(tipped.access).toEqual({ lockedOrderId: null, endSubscriptionId: null });
    expect((await win(s, tipped.dispute.id)).reopenedOrderId).toBeNull();
  });

  it('asks the creator for nothing when nothing of the share is taken', async () => {
    const s = await shop();
    // A tip of 0.60: 0.30 payment fee, 0.20 platform fee, 0.10 for the creator.
    const tip = await payTestOrder(
      s.tenant,
      {
        kind: 'tip',
        amount: 60,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        tipMessage: null,
        locale: 'de-CH',
      },
      at,
    );
    const paymentId = tip.paymentId as string;
    // One centime goes to the largest part, the payment fee; none to the creator.
    const result = await refunded(s, paymentId, 1);
    expect(result.refund).toMatchObject({ paymentFee: 1n, creatorShare: 0n });
    expect(result.recovery).toBeNull();
    const failed = await failRefund(s.tenant, { refundId: result.refund.id, reason: 'x', at });
    expect(failed.returnTransfer).toBeNull();
    const taken = await dispute(s, paymentId, 1);
    expect(taken.dispute.creatorShare).toBe(0n);
    expect(taken.recoveries.map((row) => row.kind)).toEqual([]);
  });
});

describe('what is not there', () => {
  it('answers not found and not a payment', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const nobody = ctx.db.forCreator(someUuid());
    await expect(
      requestRefund(nobody, {
        paymentId,
        amount: money(100, 'CHF'),
        origin: 'admin',
        requestedBy: null,
        reason: null,
        requestKey: null,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
    // A payment booking that belongs to no order and no membership.
    const loose = await postJournal(
      ctx.db,
      paymentJournal({
        creatorId: s.creator.id,
        idempotencyKey: ref('stripe:loose'),
        occurredAt: at,
        split: splitPayment({
          gross: money(1000, 'CHF'),
          tax: money(0, 'CHF'),
          paymentFee: money(60, 'CHF'),
          platformFee: money(50, 'CHF'),
        }),
      }),
    );
    await expect(refundableOf(s.tenant, loose.journal.id)).rejects.toMatchObject({
      code: 'not_a_payment',
    });
    await expect(
      failRefund(s.tenant, { refundId: someUuid(), reason: 'x', at }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      withdrawDispute(s.tenant, {
        disputeId: someUuid(),
        at,
        fee: null,
        refundFeeBearer: 'platform',
        disputeFeeBearer: 'platform',
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      recordTransferReversal(s.tenant, { recoveryId: someUuid(), providerReversalId: 'trr', at }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      refuseTransferReversal(s.tenant, { recoveryId: someUuid(), error: 'x' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      attachProviderRefund(s.tenant, { refundId: 'nope', providerRefundId: 're_nope' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(await markDisputeMailed(s.tenant, 'nope', at)).toBe(false);
    expect(await ctx.db.reversals.disputeByProvider('')).toBeNull();
    expect(await ctx.db.reversals.disputeByProvider('dp_unknown')).toBeNull();
  });

  it('keeps a request key to one creator, and a provider refund to its payment', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const other = await shop();
    const theirs = await buyPost(other);
    const ask = (shopOf: Shop, payment: string) =>
      requestRefund(shopOf.tenant, {
        paymentId: payment,
        amount: money(100, 'CHF'),
        origin: 'admin',
        requestedBy: shopOf.owner.id,
        reason: null,
        requestKey: 'admin:shared-key',
      });
    await ask(other, theirs.paymentId);
    await expect(ask(s, paymentId)).rejects.toMatchObject({ code: 'conflict' });

    // A provider refund that names a refund of another payment is recorded on its own.
    const { refund: asked } = await requestRefund(s.tenant, {
      paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: null,
      requestKey: null,
    });
    const second = await buyPost(s);
    const recorded = await recordProviderRefund(s.tenant, {
      paymentId: second.paymentId,
      providerRefundId: 're_elsewhere',
      amount: money(100, 'CHF'),
      refundId: asked.id,
    });
    expect(recorded).toMatchObject({
      created: true,
      refund: { origin: 'provider', paymentId: second.paymentId },
    });
    const refused = await refuseTransferReversal(s.tenant, {
      recoveryId: (await refunded(s, second.paymentId, 100)).recovery?.id as string,
      error: '',
    });
    expect(refused.reversalError).toBeNull();
  });
});

describe('what the worker reads', () => {
  it('finds the provider’s payment of an order and of a membership payment', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    expect(await providerPaymentOf(s.tenant, paymentId)).toBe(order.providerPaymentId);
    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: s.fan.id },
      at,
    );
    expect(await providerPaymentOf(s.tenant, payment.paymentId)).toMatch(/^pi_test_/);
    expect(await providerPaymentOf(s.tenant, someUuid())).toBeNull();
    expect(await providerPaymentOf(s.tenant, 'nope')).toBeNull();
    // Another creator sees none of it.
    expect(await providerPaymentOf(ctx.db.forCreator(someUuid()), paymentId)).toBeNull();
  });

  it('names who paid for what, in which language and under which receipt, also from the trash', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    expect(await paymentNoticeOf(s.tenant, paymentId)).toEqual({
      payerId: s.fan.id,
      locale: 'de-CH',
      item: { kind: 'post', title: 'Demo' },
      receiptNumber: null,
      paidAt: at,
    });
    const number = await ctx.db.orders.assignReceiptNumber({
      orderId: order.id,
      creatorId: s.creator.id,
      year: 2026,
    });
    await s.tenant.post.update({ where: { id: s.post.id }, data: { deletedAt: at } });
    expect(await paymentNoticeOf(s.tenant, paymentId)).toMatchObject({
      item: { kind: 'post', title: 'Demo' },
      receiptNumber: number,
    });

    const tip = await payTestOrder(
      s.tenant,
      {
        kind: 'tip',
        amount: 300,
        currency: 'CHF',
        tipMessage: null,
        buyer: { kind: 'user', userId: s.fan.id },
        locale: 'en',
      },
      at,
    );
    expect(await paymentNoticeOf(s.tenant, tip.paymentId as string)).toMatchObject({
      locale: 'en',
      item: { kind: 'tip' },
    });

    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const member = await createUser(ctx.client);
    const { payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: member.id },
      at,
    );
    expect(await paymentNoticeOf(s.tenant, payment.paymentId)).toEqual({
      payerId: member.id,
      locale: 'de-CH',
      item: { kind: 'membership', tierName: 'Basis' },
      receiptNumber: null,
      paidAt: at,
    });

    expect(await paymentNoticeOf(s.tenant, someUuid())).toBeNull();
    expect(await paymentNoticeOf(s.tenant, 'nope')).toBeNull();
    // Another creator sees none of it.
    expect(await paymentNoticeOf(ctx.db.forCreator(someUuid()), paymentId)).toBeNull();
  });

  it('names the transfer a recovery asks to take back from, until it is booked', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const sent = await transferOf(s, paymentId, true);
    const { recovery } = await refunded(s, paymentId, 500);
    const id = recovery?.id as string;
    expect(await pendingReversalOf(s.tenant, id)).toEqual({
      recoveryId: id,
      creatorId: s.creator.id,
      amount: 450n,
      currency: 'CHF',
      providerTransferId: sent.providerTransferId,
    });
    expect(await pendingReversalOf(ctx.db.forCreator(someUuid()), id)).toBeNull();
    await recordTransferReversal(s.tenant, { recoveryId: id, providerReversalId: ref('trr'), at });
    expect(await pendingReversalOf(s.tenant, id)).toBeNull();
    expect(await pendingReversalOf(s.tenant, someUuid())).toBeNull();
  });

  it('asks for no reversal while the share was not sent', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    await transferOf(s, paymentId, false);
    const { recovery } = await refunded(s, paymentId, 500);
    expect(recovery?.reverseAmount).toBe(0n);
    expect(await pendingReversalOf(s.tenant, recovery?.id as string)).toBeNull();
  });

  it('records a dispute only in the payment’s currency and for a positive amount', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const base = {
      paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    };
    await expect(
      recordDispute(s.tenant, { ...base, amount: money(500, 'EUR') }),
    ).rejects.toMatchObject({ code: 'amount_invalid' });
    await expect(
      recordDispute(s.tenant, { ...base, amount: money(0, 'CHF') }),
    ).rejects.toMatchObject({ code: 'amount_invalid' });
    await expect(recordDispute(ctx.db.forCreator(someUuid()), base)).rejects.toMatchObject({
      code: 'not_a_payment',
    });
  });
});

describe('what the admin and the fan read', () => {
  it('finds a payment by its receipt or credit note number, for every creator', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    const receipt = await ctx.db.orders.assignReceiptNumber({
      orderId: order.id,
      creatorId: s.creator.id,
      year: 2026,
    });
    expect(await ctx.db.reversals.paymentByNumber(receipt)).toEqual({
      creatorId: s.creator.id,
      paymentId,
      document: 'receipt',
    });

    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: s.fan.id },
      at,
    );
    const invoice = await ctx.db.memberships.assignReceiptNumber({
      paymentId: payment.id,
      creatorId: s.creator.id,
      year: 2026,
    });
    expect(await ctx.db.reversals.paymentByNumber(invoice)).toEqual({
      creatorId: s.creator.id,
      paymentId: payment.paymentId,
      document: 'receipt',
    });

    const { refund } = await refunded(s, paymentId, 200);
    const note = await ctx.db.reversals.assignCreditNoteNumber({
      refundId: refund.id,
      creatorId: s.creator.id,
      year: 2026,
    });
    expect(await ctx.db.reversals.paymentByNumber(note)).toEqual({
      creatorId: s.creator.id,
      paymentId,
      document: 'credit_note',
    });
    expect(await ctx.db.reversals.paymentByNumber('2026-999999')).toBeNull();
    expect(await ctx.db.reversals.paymentByNumber('')).toBeNull();
  });

  it('shows a payment with its parts, transfer, refunds, disputes and recoveries', async () => {
    const s = await shop();
    const { order, paymentId } = await buyPost(s);
    await transferOf(s, paymentId, true);

    const fresh = await paymentRecordOf(s.tenant, paymentId);
    expect(fresh).toMatchObject({
      paymentId,
      owner: { kind: 'order', orderId: order.id, orderKind: 'post', buyerId: s.fan.id },
      paidAt: at,
      receiptNumber: null,
      providerPaymentId: order.providerPaymentId,
      paymentMethod: 'card',
      item: { kind: 'post', title: 'Demo' },
      refundable: money(500, 'CHF'),
      disputeHeld: false,
      refunds: [],
      disputes: [],
      recoveries: [],
    });
    expect(fresh?.split.gross).toEqual(money(500, 'CHF'));
    expect(fresh?.split.creatorShare).toEqual(money(450, 'CHF'));
    expect(fresh?.transfers).toHaveLength(1);
    expect(fresh?.transfers[0]).toMatchObject({ kind: 'share', status: 'sent', amount: 450n });

    const { refund } = await refunded(s, paymentId, 200);
    const { refund: pending } = await requestRefund(s.tenant, {
      paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: 'Kulanz',
      requestKey: null,
    });
    const afterRefund = await paymentRecordOf(s.tenant, paymentId);
    expect(afterRefund?.refunds.map((row) => [row.id, row.status])).toEqual([
      [refund.id, 'succeeded'],
      [pending.id, 'pending'],
    ]);
    expect(afterRefund?.refundable).toEqual(money(200, 'CHF'));
    expect(afterRefund?.recoveries).toHaveLength(1);
    expect(afterRefund?.recoveries[0]).toMatchObject({ refundId: refund.id, kind: 'share' });

    await cancelRefund(s.tenant, pending.id);
    const { dispute } = await recordDispute(s.tenant, {
      paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(300, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    });
    await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: later(2 * HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'platform',
    });
    const disputed = await paymentRecordOf(s.tenant, paymentId);
    expect(disputed?.disputeHeld).toBe(true);
    expect(disputed?.disputes.map((row) => row.id)).toEqual([dispute.id]);
    expect(disputed?.refundable).toEqual(money(0, 'CHF'));
  });

  it('shows what a planned transfer keeps back for debts, before and after it is fixed', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const transfer = await transferOf(s, paymentId, false);
    expect((await paymentRecordOf(s.tenant, paymentId))?.transfers).toEqual([
      expect.objectContaining({ id: transfer.id, amount: 450n, sendAmount: null, withheld: 0n }),
    ]);

    // A part refunded before the transfer leaves: its share is kept from it at once.
    await refunded(s, paymentId, 200);
    expect((await paymentRecordOf(s.tenant, paymentId))?.transfers[0]).toMatchObject({
      sendAmount: null,
      status: 'scheduled',
      withheld: 180n,
    });

    // Once the amount to send is fixed, what is kept is what was not sent.
    await fixTransferAmount(s.tenant, transfer.id);
    expect((await paymentRecordOf(s.tenant, paymentId))?.transfers[0]).toMatchObject({
      sendAmount: 270n,
      withheld: 180n,
    });
  });

  it('shows a membership payment, and nothing for what is no payment of this creator', async () => {
    const s = await shop();
    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creator.id, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { membership, payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: s.fan.id },
      at,
    );
    const record = await paymentRecordOf(s.tenant, payment.paymentId);
    expect(record).toMatchObject({
      owner: {
        kind: 'membership',
        subscriptionId: membership.id,
        userId: s.fan.id,
        periodStart: payment.periodStart,
        periodEnd: payment.periodEnd,
      },
      item: { kind: 'membership', tierName: 'Basis' },
      paymentMethod: payment.paymentMethod,
      providerPaymentId: expect.stringMatching(/^pi_test_/),
      transfers: [],
    });
    expect(await paymentRecordOf(s.tenant, someUuid())).toBeNull();
    expect(await paymentRecordOf(s.tenant, 'nope')).toBeNull();
    // Another creator sees none of it (rule 4).
    expect(await paymentRecordOf(ctx.db.forCreator(someUuid()), payment.paymentId)).toBeNull();
  });

  it('lists the refunds that went through, per payment, for the fan', async () => {
    const s = await shop();
    const first = await buyPost(s);
    const second = await buyPost(s);
    const { refund: a } = await refunded(s, first.paymentId, 100, 'platform', later(HOUR));
    const { refund: b } = await refunded(s, first.paymentId, 150, 'platform', later(2 * HOUR));
    await requestRefund(s.tenant, {
      paymentId: second.paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: null,
      requestKey: null,
    });
    const byPayment = await refundsOfPayments(s.tenant, [
      first.paymentId,
      second.paymentId,
      first.paymentId,
      'nope',
    ]);
    expect(byPayment.get(first.paymentId)?.map((row) => row.id)).toEqual([a.id, b.id]);
    expect(byPayment.has(second.paymentId)).toBe(false);
    expect((await refundsOfPayments(s.tenant, [])).size).toBe(0);
    expect((await refundsOfPayments(ctx.db.forCreator(someUuid()), [first.paymentId])).size).toBe(
      0,
    );
  });
});

describe('isolation and database rules', () => {
  it('shows and changes one creator refunds and disputes for no other (rule 4)', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const { refund } = await refunded(s, paymentId, 100);
    const { dispute } = await recordDispute(s.tenant, {
      paymentId,
      providerDisputeId: 'dp_iso',
      amount: money(100, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    });
    const { creator: other } = await createCreator(ctx.client);
    const stranger = ctx.db.forCreator(other.id);
    expect(await findRefund(stranger, refund.id)).toBeNull();
    expect(await findDispute(stranger, dispute.id)).toBeNull();
    expect(await refundsOf(stranger, paymentId)).toEqual([]);
    expect(await recoveriesOf(stranger, paymentId)).toEqual([]);
    await expect(
      completeRefund(stranger, { refundId: refund.id, at, ...fees() }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      closeDispute(stranger, {
        disputeId: dispute.id,
        outcome: 'won',
        providerStatus: 'won',
        at,
        feeReturned: false,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      requestRefund(stranger, {
        paymentId,
        amount: money(100, 'CHF'),
        origin: 'admin',
        requestedBy: null,
        reason: null,
        requestKey: null,
      }),
    ).rejects.toMatchObject({ code: 'not_a_payment' });
    await expect(fixTransferAmount(stranger, someUuid())).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(await findRefund(s.tenant, 'nope')).toBeNull();
    expect(await findDispute(s.tenant, 'nope')).toBeNull();
    expect(await findShareRecovery(s.tenant, 'nope')).toBeNull();
    expect(await refundsOf(s.tenant, 'nope')).toEqual([]);
    expect(await disputesOf(s.tenant, 'nope')).toEqual([]);
    expect(await recoveriesOf(s.tenant, 'nope')).toEqual([]);
  });

  it('keeps a booked refund as it was booked', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const { refund } = await refunded(s, paymentId, 100);
    const change = await refusal(
      sql(`UPDATE refunds SET creator_share = 1 WHERE id = $1`, [refund.id]),
    );
    expect(change.code).toBe('23514');
    const amount = await refusal(sql(`UPDATE refunds SET amount = 50 WHERE id = $1`, [refund.id]));
    expect(amount.code).toBe('23514');
    const back = await refusal(
      sql(`UPDATE refunds SET status = 'pending' WHERE id = $1`, [refund.id]),
    );
    expect(back.code).toBe('23514');
    const gone = await refusal(sql(`DELETE FROM refunds WHERE id = $1`, [refund.id]));
    expect(gone.code).not.toBe('');
  });

  it('refuses more refunds than the payment, and a credit note number without a booking', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const { refund } = await requestRefund(s.tenant, {
      paymentId,
      amount: money(400, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: null,
      requestKey: null,
    });
    const tooMuch = await refusal(
      sql(
        `INSERT INTO refunds (id, creator_id, payment_id, amount, currency, origin, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 200, 'CHF', 'automatic', now())`,
        [s.creator.id, paymentId],
      ),
    );
    expect(tooMuch.code).toBe('23514');
    const numbered = await refusal(
      sql(`UPDATE refunds SET credit_note_number = '2026-999999' WHERE id = $1`, [refund.id]),
    );
    expect(numbered.code).toBe('23514');
  });

  it('keeps offsets on transfers that are not fixed yet, and return transfers to their recovery', async () => {
    const s = await shop();
    const sold = await buyPost(s);
    const transfer = await transferOf(s, sold.paymentId, true);
    const debt = await refunded(s, (await buyPost(s)).paymentId, 100);
    const recoveryId = debt.recovery?.id as string;
    const fixedOffset = await refusal(
      sql(
        `INSERT INTO transfer_offsets (id, creator_id, transfer_id, recovery_id, amount, currency)
         VALUES (gen_random_uuid(), $1, $2, $3, 10, 'CHF')`,
        [s.creator.id, transfer.id, recoveryId],
      ),
    );
    expect(fixedOffset.code).toBe('23514');
    const wrongReturn = await refusal(
      sql(
        `INSERT INTO transfers (id, creator_id, kind, payment_id, recovery_id, amount, currency, due_at, updated_at)
         VALUES (gen_random_uuid(), $1, 'recovery_return', $2, $3, 10, 'CHF', now(), now())`,
        [s.creator.id, sold.paymentId, recoveryId],
      ),
    );
    expect(wrongReturn.code).toBe('23514');
    const changed = await refusal(
      sql(`UPDATE transfers SET send_amount = 100 WHERE id = $1`, [transfer.id]),
    );
    expect(changed.code).toBe('23514');
    expect((await findTransfer(s.tenant, transfer.id))?.sendAmount).toBe(450n);
  });

  it('translates what the database refuses for a refund row', async () => {
    const s = await shop();
    const { paymentId } = await buyPost(s);
    const error = await s.tenant.refund
      .create({
        data: {
          creatorId: s.creator.id,
          paymentId,
          amount: 0n,
          currency: 'CHF',
          origin: 'automatic',
        },
      })
      .then(
        () => null,
        (caught: unknown) => translateDbError(caught),
      );
    expect(error).not.toBeNull();
  });
});
