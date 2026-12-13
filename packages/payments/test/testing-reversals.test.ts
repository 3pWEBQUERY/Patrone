import { describe, expect, it } from 'vitest';
import { ProviderError } from '../src/index.js';
import { createMemoryProvider, MEMORY_DISPUTE_FEE } from '../src/testing.js';

/** The memory provider the apps test with keeps to what Stripe does (section 22). */

const CREATOR = '0193b5a0-0000-7000-8000-000000000001';

async function paid(amount = 1000) {
  const provider = createMemoryProvider();
  const checkout = await provider.createCheckout({
    orderId: 'order-1',
    creatorId: CREATOR,
    amount,
    currency: 'CHF',
    description: 'A post',
    email: 'fan@example.test',
    locale: 'de-CH',
    returnUrl: 'https://example.test/r',
    expiresAt: new Date(Date.now() + 3600_000),
    automaticTax: false,
    idempotencyKey: 'checkout/order-1',
  });
  const ended = provider.endCheckout(checkout.id, { kind: 'paid' });
  if (ended.payment === null) throw new Error('Not paid');
  return { provider, payment: ended.payment };
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const found: T[] = [];
  for await (const item of items) found.push(item);
  return found;
}

const refundInput = (paymentId: string, amount: bigint, key: string) => ({
  paymentId,
  amount,
  currency: 'CHF',
  refundId: `aera-${key}`,
  creatorId: CREATOR,
  idempotencyKey: key,
});

describe('refunds in memory', () => {
  it('refunds once per key, pending until the bank answers', async () => {
    const { provider, payment } = await paid();
    const first = await provider.createRefund(refundInput(payment.paymentId, 400n, 'r1'));
    const again = await provider.createRefund(refundInput(payment.paymentId, 400n, 'r1'));
    expect(again).toBe(first);
    expect(first).toMatchObject({
      paymentId: payment.paymentId,
      amount: 400n,
      currency: 'CHF',
      status: 'pending',
      refundId: 'aera-r1',
    });
    expect(provider.settleRefund(first.id, 'succeeded').status).toBe('succeeded');
    expect(await provider.retrieveRefund(first.id)).toMatchObject({ status: 'succeeded' });
    // The fan's bank can still send it back.
    expect(provider.settleRefund(first.id, 'failed')).toMatchObject({
      status: 'failed',
      failureReason: 'unknown',
    });
    expect(() => provider.settleRefund(first.id, 'succeeded')).toThrow(/failed already/);
  });

  it('refuses more than the payment, another currency and an unknown payment', async () => {
    const { provider, payment } = await paid();
    await provider.createRefund(refundInput(payment.paymentId, 600n, 'a'));
    await expect(
      provider.createRefund(refundInput(payment.paymentId, 500n, 'b')),
    ).rejects.toMatchObject({ code: 'charge_already_refunded' });
    await expect(
      provider.createRefund({ ...refundInput(payment.paymentId, 100n, 'c'), currency: 'EUR' }),
    ).rejects.toMatchObject({ code: 'parameter_invalid_currency' });
    await expect(provider.createRefund(refundInput('pi_none', 100n, 'd'))).rejects.toBeInstanceOf(
      ProviderError,
    );
    await expect(provider.retrieveRefund('re_none')).rejects.toMatchObject({
      code: 'resource_missing',
    });
  });

  it('gives a failed or canceled refund’s amount back to refund, and refunds in the dashboard', async () => {
    const { provider, payment } = await paid();
    const first = await provider.createRefund(refundInput(payment.paymentId, 1000n, 'a'));
    provider.settleRefund(first.id, 'canceled');
    const dashboard = provider.refundInDashboard(payment.paymentId);
    expect(dashboard).toMatchObject({ amount: 1000n, status: 'succeeded', refundId: null });
    const listed = await all(provider.listRefunds({ chargeId: payment.chargeId }));
    expect(listed.map((refund) => refund.id).sort()).toEqual([first.id, dashboard.id].sort());
    expect(await all(provider.listRefunds({ paymentId: 'pi_none' }))).toEqual([]);
    expect(() => provider.settleRefund(first.id, 'succeeded')).toThrow(/canceled already/);
    // The reconciliation's list: every refund made since a time.
    const since = await all(provider.listRefunds({ since: first.createdAt }));
    expect(since.map((refund) => refund.id).sort()).toEqual([first.id, dashboard.id].sort());
    const later = new Date(Math.max(first.createdAt.getTime(), dashboard.createdAt.getTime()) + 1);
    expect(await all(provider.listRefunds({ since: later }))).toEqual([]);
  });
});

describe('disputes in memory', () => {
  it('withdraws the money with Stripe’s fee and gives it back when won', async () => {
    const { provider, payment } = await paid();
    const opened = provider.openDispute({ paymentId: payment.paymentId });
    expect(opened).toMatchObject({
      amount: 1000n,
      currency: 'CHF',
      status: 'needs_response',
      inquiry: false,
      outcome: null,
      fee: MEMORY_DISPUTE_FEE,
      netFee: MEMORY_DISPUTE_FEE,
    });
    expect(opened.withdrawnAt).toBeInstanceOf(Date);
    // While it is open, nothing can be refunded.
    await expect(
      provider.createRefund(refundInput(payment.paymentId, 100n, 'x')),
    ).rejects.toMatchObject({ code: 'charge_disputed' });
    expect(provider.reviewDispute(opened.id).status).toBe('under_review');
    const won = provider.decideDispute(opened.id, 'won', { feeReturned: MEMORY_DISPUTE_FEE });
    expect(won).toMatchObject({ status: 'won', outcome: 'won', feeReturned: 1500n, netFee: 0n });
    expect(won.reinstatedAt).toBeInstanceOf(Date);
    expect(await provider.retrieveDispute(opened.id)).toBe(won);
    expect(() => provider.decideDispute(opened.id, 'lost')).toThrow(/closed/);
    expect(() => provider.reviewDispute(opened.id)).toThrow(/closed/);
  });

  it('keeps an inquiry free of money until it becomes a dispute', async () => {
    const { provider, payment } = await paid();
    const inquiry = provider.openDispute({ paymentId: payment.paymentId, inquiry: true });
    expect(inquiry).toMatchObject({ inquiry: true, withdrawnAt: null, fee: 0n });
    expect(provider.reviewDispute(inquiry.id).status).toBe('warning_under_review');
    const escalated = provider.escalateDispute(inquiry.id, { fee: 2000n });
    expect(escalated).toMatchObject({ inquiry: false, fee: 2000n, status: 'needs_response' });
    expect(() => provider.escalateDispute(inquiry.id)).toThrow(/no open inquiry/);
    const lost = provider.decideDispute(inquiry.id, 'lost');
    expect(lost).toMatchObject({ outcome: 'lost', reinstatedAt: null, netFee: 2000n });

    const other = provider.openDispute({ paymentId: payment.paymentId, inquiry: true });
    expect(provider.decideDispute(other.id, 'closed')).toMatchObject({
      status: 'warning_closed',
      outcome: 'closed',
    });
    const prevented = provider.openDispute({ paymentId: payment.paymentId, amount: 300n, fee: 0n });
    expect(provider.decideDispute(prevented.id, 'closed').status).toBe('prevented');
    await expect(provider.retrieveDispute('dp_none')).rejects.toMatchObject({
      code: 'resource_missing',
    });
    expect(() => provider.openDispute({ paymentId: 'pi_none' })).toThrow(ProviderError);
  });

  it('lists the disputes opened since a time, newest first', async () => {
    const { provider, payment } = await paid();
    const old = provider.openDispute({ paymentId: payment.paymentId, at: new Date(1_000) });
    const middle = provider.openDispute({ paymentId: payment.paymentId, at: new Date(2_000) });
    const fresh = provider.openDispute({ paymentId: payment.paymentId, at: new Date(3_000) });
    const listed = await all(provider.listDisputes(new Date(2_000)));
    expect(listed.map((made) => made.id)).toEqual([fresh.id, middle.id]);
    expect(listed).not.toContainEqual(old);
    expect(await all(provider.listDisputes(new Date(3_001)))).toEqual([]);
  });
});

describe('early fraud warnings in memory', () => {
  it('warns about a payment, actionable until it is disputed', async () => {
    const { provider, payment } = await paid();
    const warned = provider.warnFraud({ paymentId: payment.paymentId, at: new Date(5_000) });
    expect(warned).toEqual({
      id: warned.id,
      paymentId: payment.paymentId,
      fraudType: 'made_with_stolen_card',
      actionable: true,
      createdAt: new Date(5_000),
    });
    expect(await provider.retrieveFraudWarning(warned.id)).toEqual(warned);
    provider.openDispute({ paymentId: payment.paymentId });
    expect(await provider.retrieveFraudWarning(warned.id)).toMatchObject({ actionable: false });
  });

  it('stops being actionable once the payment is fully refunded, not before', async () => {
    const { provider, payment } = await paid(1000);
    const warned = provider.warnFraud({
      paymentId: payment.paymentId,
      fraudType: 'unauthorized_use_of_card',
    });
    expect(warned.fraudType).toBe('unauthorized_use_of_card');
    provider.refundInDashboard(payment.paymentId, { amount: 400n });
    expect((await provider.retrieveFraudWarning(warned.id)).actionable).toBe(true);
    provider.refundInDashboard(payment.paymentId);
    expect((await provider.retrieveFraudWarning(warned.id)).actionable).toBe(false);
  });

  it('knows no warning it did not make, and warns about no unknown payment', async () => {
    const { provider } = await paid();
    await expect(provider.retrieveFraudWarning('issfr_none')).rejects.toMatchObject({
      kind: 'rejected',
      code: 'resource_missing',
    });
    expect(() => provider.warnFraud({ paymentId: 'pi_none' })).toThrow(ProviderError);
  });
});

describe('transfer reversals in memory', () => {
  it('takes money back from a transfer, once per key, up to what it sent', async () => {
    const { provider } = await paid();
    const account = await provider.createAccount({
      creatorId: CREATOR,
      holder: 'creator',
      email: 'creator@example.test',
      displayName: 'Creator',
      country: 'CH',
      locale: 'de-CH',
      idempotencyKey: 'account/1',
    });
    provider.updateAccount(account.id, { transfers: 'active' });
    const transfer = await provider.createTransfer({
      amount: 800n,
      currency: 'CHF',
      destination: account.id,
      sourceCharge: null,
      transferId: 'aera-transfer-1',
      creatorId: CREATOR,
      idempotencyKey: 'transfer/1',
    });
    const input = {
      transferId: transfer.id,
      amount: 500n,
      recoveryId: 'aera-recovery-1',
      creatorId: CREATOR,
      idempotencyKey: 'reversal/1',
    };
    const reversal = await provider.createTransferReversal(input);
    expect(await provider.createTransferReversal(input)).toBe(reversal);
    expect(reversal).toMatchObject({
      amount: 500n,
      currency: 'CHF',
      recoveryId: 'aera-recovery-1',
    });
    expect((await provider.retrieveTransfer(transfer.id)).amountReversed).toBe(500n);
    await expect(
      provider.createTransferReversal({ ...input, idempotencyKey: 'reversal/2' }),
    ).rejects.toMatchObject({ code: 'transfer_already_reversed' });
    await expect(
      provider.createTransferReversal({ ...input, transferId: 'tr_none', idempotencyKey: 'r3' }),
    ).rejects.toMatchObject({ code: 'resource_missing' });
    await expect(
      provider.createTransferReversal({ ...input, amount: 0n, idempotencyKey: 'r4' }),
    ).rejects.toThrow(RangeError);
    expect((await all(provider.listTransferReversals(transfer.id))).map((r) => r.id)).toEqual([
      reversal.id,
    ]);

    // The account's balance: what was sent, less what was taken back and paid out.
    const payout = (id: string, amount: bigint, status: 'paid' | 'failed', currency = 'CHF') => ({
      id,
      amount,
      currency,
      status,
      arrivalAt: new Date(),
      failureCode: null,
      createdAt: new Date(),
    });
    provider.payouts.set(account.id, [payout('po_1', 200n, 'paid'), payout('po_2', 50n, 'failed')]);
    await provider.createTransfer({
      amount: 900n,
      currency: 'EUR',
      destination: account.id,
      sourceCharge: null,
      transferId: 'aera-transfer-2',
      creatorId: CREATOR,
      idempotencyKey: 'transfer/2',
    });
    provider.pending.set(account.id, [
      { currency: 'EUR', amount: 120n },
      { currency: 'CHF', amount: 300n },
    ]);
    expect(await provider.retrieveBalance(account.id)).toEqual({
      available: [
        { currency: 'CHF', amount: 100n },
        { currency: 'EUR', amount: 900n },
      ],
      pending: [
        { currency: 'CHF', amount: 300n },
        { currency: 'EUR', amount: 120n },
      ],
    });
    await expect(provider.retrieveBalance('acct_none')).rejects.toBeInstanceOf(ProviderError);
  });

  it('fails a call once when told to', async () => {
    const { provider, payment } = await paid();
    provider.failNext('createRefund', new ProviderError('unavailable', 'down'));
    await expect(
      provider.createRefund(refundInput(payment.paymentId, 100n, 'f')),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    expect(await provider.createRefund(refundInput(payment.paymentId, 100n, 'f'))).toMatchObject({
      status: 'pending',
    });
  });
});
