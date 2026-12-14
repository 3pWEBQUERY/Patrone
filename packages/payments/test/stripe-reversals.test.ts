import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StripeConfig } from '@aera/config';
import { ProviderError, type PaymentProvider } from '../src/index.js';
import { createStripeProvider } from '../src/stripe.js';
import { toDispute, toFraudWarning, toRefund, toReversal } from '../src/stripe-reversals.js';
import {
  list,
  startFakeStripe,
  stripeError,
  v1Dispute,
  v1DisputeTransaction,
  v1EarlyFraudWarning,
  v1Refund,
  v1TransferReversal,
  type FakeStripe,
} from './fake-stripe.js';

const config: StripeConfig = {
  secretKey: `sk_test_${'r3'.repeat(12)}`,
  webhookSecret: `whsec_${'ef56'.repeat(8)}`,
  connectedWebhookSecret: null,
  livemode: false,
  endpoint: null,
  testClocks: false,
};
const CREATOR = '0193b5a0-0000-7000-8000-000000000001';
const REFUND = '0193b5a0-0000-7000-8000-0000000000e1';
const RECOVERY = '0193b5a0-0000-7000-8000-0000000000e2';

let fake: FakeStripe;
let provider: PaymentProvider;

beforeAll(async () => {
  fake = await startFakeStripe();
  provider = createStripeProvider(config, {
    endpoint: { host: '127.0.0.1', port: fake.port, protocol: 'http' },
    maxNetworkRetries: 0,
  });
});

afterAll(async () => {
  await fake.close();
});

beforeEach(() => {
  fake.requests.length = 0;
});

const last = () => {
  const request = fake.requests.at(-1);
  if (request === undefined) throw new Error('No request');
  return request;
};

const dispute = (overrides: Parameters<typeof v1Dispute>[0]) =>
  v1Dispute(overrides) as unknown as Stripe.Dispute;

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const found: T[] = [];
  for await (const item of items) found.push(item);
  return found;
}

describe('refunds', () => {
  it('refunds part of a payment with Aera’s ids, once per key', async () => {
    fake.on('POST', '/v1/refunds', () => ({
      status: 200,
      body: v1Refund({ amount: 400, refundId: REFUND }),
    }));
    const refund = await provider.createRefund({
      paymentId: 'pi_test_1',
      amount: 400n,
      currency: 'CHF',
      refundId: REFUND,
      creatorId: CREATOR,
      idempotencyKey: `refund/${REFUND}`,
    });
    expect(refund).toEqual({
      id: 're_test_1',
      paymentId: 'pi_test_1',
      amount: 400n,
      currency: 'CHF',
      status: 'pending',
      refundId: REFUND,
      failureReason: null,
      createdAt: new Date(1_765_530_000_000),
    });
    // No reverse_transfer or refund_application_fee: Aera's transfers are separate.
    expect(last().body).toEqual({
      payment_intent: 'pi_test_1',
      amount: '400',
      metadata: { aera_refund_id: REFUND, aera_creator_id: CREATOR },
    });
    expect(last().headers['idempotency-key']).toBe(`refund/${REFUND}`);
  });

  it('refuses an amount Stripe cannot carry before asking it', async () => {
    const base = {
      paymentId: 'pi_test_1',
      currency: 'CHF',
      refundId: REFUND,
      creatorId: CREATOR,
      idempotencyKey: 'x',
    };
    await expect(provider.createRefund({ ...base, amount: 0n })).rejects.toThrow(RangeError);
    await expect(
      provider.createRefund({ ...base, amount: BigInt(Number.MAX_SAFE_INTEGER) + 1n }),
    ).rejects.toThrow(RangeError);
    expect(fake.requests).toHaveLength(0);
  });

  it('reads a refund that failed, and lists the refunds of a payment or a charge', async () => {
    fake.on('GET', '/v1/refunds/re_test_2', () => ({
      status: 200,
      body: v1Refund({ id: 're_test_2', status: 'failed', failureReason: 'lost_or_stolen_card' }),
    }));
    expect(await provider.retrieveRefund('re_test_2')).toMatchObject({
      status: 'failed',
      failureReason: 'lost_or_stolen_card',
      refundId: null,
    });

    fake.on('GET', '/v1/refunds', () => ({
      status: 200,
      body: list('/v1/refunds', [v1Refund({ id: 're_a' }), v1Refund({ id: 're_b' })]),
    }));
    const byPayment = await all(provider.listRefunds({ paymentId: 'pi_test_1' }));
    expect(byPayment.map((refund) => refund.id)).toEqual(['re_a', 're_b']);
    expect(last().query.get('payment_intent')).toBe('pi_test_1');
    expect(last().query.has('charge')).toBe(false);
    await all(provider.listRefunds({ chargeId: 'ch_test_1' }));
    expect(last().query.get('charge')).toBe('ch_test_1');
    expect(last().query.has('payment_intent')).toBe(false);
    // For the reconciliation: all refunds since a time, in whole seconds.
    await all(provider.listRefunds({ since: new Date(1_765_590_000_999) }));
    expect(last().query.get('created[gte]')).toBe('1765590000');
    expect(last().query.has('charge')).toBe(false);
    expect(last().query.has('payment_intent')).toBe(false);
  });

  it('takes a status Stripe adds later as pending, and a refund without payment', () => {
    const odd = v1Refund({
      status: 'held_by_bank',
      paymentIntent: null,
    }) as unknown as Stripe.Refund;
    expect(toRefund(odd)).toMatchObject({ status: 'pending', paymentId: null });
    const none = v1Refund({ status: null }) as unknown as Stripe.Refund;
    expect(toRefund(none).status).toBe('pending');
  });

  it('turns Stripe’s refusal into a provider error', async () => {
    fake.on('POST', '/v1/refunds', () =>
      stripeError(400, 'invalid_request_error', 'charge_disputed'),
    );
    const refused = await provider
      .createRefund({
        paymentId: 'pi_test_1',
        amount: 100n,
        currency: 'CHF',
        refundId: REFUND,
        creatorId: CREATOR,
        idempotencyKey: 'refused',
      })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ProviderError);
    expect(refused).toMatchObject({ kind: 'rejected', code: 'charge_disputed' });
  });
});

describe('disputes', () => {
  it('reads an inquiry: nothing withdrawn, no fee, no outcome', async () => {
    fake.on('GET', '/v1/disputes/dp_test_1', () => ({
      status: 200,
      body: v1Dispute({ status: 'warning_needs_response' }),
    }));
    expect(await provider.retrieveDispute('dp_test_1')).toEqual({
      id: 'dp_test_1',
      paymentId: 'pi_test_1',
      amount: 1000n,
      currency: 'CHF',
      reason: 'fraudulent',
      status: 'warning_needs_response',
      inquiry: true,
      outcome: null,
      evidenceDueBy: new Date(1_766_800_000_000),
      withdrawnAt: null,
      reinstatedAt: null,
      fee: 0n,
      feeReturned: 0n,
      netFee: 0n,
      createdAt: new Date(1_765_590_000_000),
    });
  });

  it('lists the disputes opened since a time, for the reconciliation', async () => {
    fake.on('GET', '/v1/disputes', () => ({
      status: 200,
      body: list('/v1/disputes', [
        v1Dispute({
          id: 'dp_a',
          transactions: [v1DisputeTransaction({ amount: -1000, fee: 1500 })],
        }),
        v1Dispute({ id: 'dp_b', status: 'warning_needs_response' }),
      ]),
    }));
    const listed = await all(provider.listDisputes(new Date(1_765_590_000_500)));
    expect(listed.map((made) => [made.id, made.inquiry, made.fee])).toEqual([
      ['dp_a', false, 1500n],
      ['dp_b', true, 0n],
    ]);
    expect(last().query.get('created[gte]')).toBe('1765590000');
    expect(last().query.get('limit')).toBe('100');
  });

  it('reads the money and the fee withdrawn', () => {
    const read = toDispute(
      dispute({
        transactions: [v1DisputeTransaction({ amount: -1000, fee: 1500, created: 1_765_600_000 })],
      }),
    );
    expect(read).toMatchObject({
      inquiry: false,
      outcome: null,
      withdrawnAt: new Date(1_765_600_000_000),
      reinstatedAt: null,
      fee: 1500n,
      feeReturned: 0n,
      netFee: 1500n,
    });
  });

  it('reads a won dispute: money back, a returned fee and one Stripe keeps', () => {
    const read = toDispute(
      dispute({
        status: 'won',
        transactions: [
          v1DisputeTransaction({ amount: -1000, fee: 1500, created: 1_765_600_000 }),
          // A countered fee Stripe gives back with the win.
          v1DisputeTransaction({ amount: 0, fee: 1500, created: 1_765_700_000 }),
          v1DisputeTransaction({ amount: 1000, fee: -1500, created: 1_766_000_000 }),
        ],
      }),
    );
    expect(read).toMatchObject({
      outcome: 'won',
      withdrawnAt: new Date(1_765_600_000_000),
      reinstatedAt: new Date(1_766_000_000_000),
      fee: 1500n,
      feeReturned: 1500n,
      netFee: 1500n,
    });
  });

  it('converts the fees to the dispute’s currency at Stripe’s rate', () => {
    // A EUR payment, booked by Stripe in CHF at 0.94 CHF per EUR.
    const read = toDispute(
      dispute({
        currency: 'eur',
        transactions: [
          v1DisputeTransaction({ amount: -940, fee: 1500, currency: 'chf', exchangeRate: 0.94 }),
        ],
      }),
    );
    expect(read).toMatchObject({ currency: 'EUR', fee: 1596n, netFee: 1596n });
    expect(() =>
      toDispute(
        dispute({
          currency: 'eur',
          transactions: [v1DisputeTransaction({ amount: -940, fee: 1500, currency: 'chf' })],
        }),
      ),
    ).toThrow(ProviderError);
  });

  it('closes inquiries and prevented disputes, and has no deadline where none is allowed', () => {
    expect(toDispute(dispute({ status: 'warning_closed' }))).toMatchObject({
      inquiry: true,
      outcome: 'closed',
    });
    expect(toDispute(dispute({ status: 'prevented' }))).toMatchObject({
      inquiry: false,
      outcome: 'closed',
    });
    expect(toDispute(dispute({ status: 'lost' })).outcome).toBe('lost');
    expect(toDispute(dispute({ status: 'under_review' })).outcome).toBeNull();
    expect(toDispute(dispute({ status: 'appeal_needs_response' })).outcome).toBeNull();
    expect(toDispute(dispute({ dueBy: 0 })).evidenceDueBy).toBeNull();
    expect(toDispute(dispute({ dueBy: null })).evidenceDueBy).toBeNull();
    expect(toDispute(dispute({ paymentIntent: null })).paymentId).toBeNull();
  });
});

describe('early fraud warnings', () => {
  const warning = (overrides: Parameters<typeof v1EarlyFraudWarning>[0]) =>
    v1EarlyFraudWarning(overrides) as unknown as Stripe.Radar.EarlyFraudWarning;

  it('reads a warning with its payment, the charge expanded', async () => {
    fake.on('GET', '/v1/radar/early_fraud_warnings/issfr_test_1', () => ({
      status: 200,
      body: v1EarlyFraudWarning({ actionable: false, fraudType: 'unauthorized_use_of_card' }),
    }));
    expect(await provider.retrieveFraudWarning('issfr_test_1')).toEqual({
      id: 'issfr_test_1',
      paymentId: 'pi_test_1',
      fraudType: 'unauthorized_use_of_card',
      actionable: false,
      createdAt: new Date(1_765_595_000_000),
    });
    expect(last().query.get('expand[0]')).toBe('charge');
  });

  it('takes the payment from the charge where the warning names none', () => {
    const viaCharge = warning({
      paymentIntent: null,
      charge: { id: 'ch_test_1', object: 'charge', payment_intent: 'pi_test_9' },
    });
    expect(toFraudWarning(viaCharge).paymentId).toBe('pi_test_9');
    expect(toFraudWarning(warning({ paymentIntent: null })).paymentId).toBeNull();
    expect(
      toFraudWarning(warning({ charge: { id: 'ch_test_1', payment_intent: 'pi_other' } }))
        .paymentId,
    ).toBe('pi_test_1');
  });

  it('turns Stripe’s refusal into a provider error', async () => {
    fake.on('GET', '/v1/radar/early_fraud_warnings/issfr_gone', () =>
      stripeError(404, 'invalid_request_error', 'resource_missing'),
    );
    await expect(provider.retrieveFraudWarning('issfr_gone')).rejects.toMatchObject({
      kind: 'rejected',
      code: 'resource_missing',
    });
  });
});

describe('transfer reversals', () => {
  it('takes part of a transfer back, with Aera’s ids, once per key', async () => {
    fake.on('POST', '/v1/transfers/tr_test_1/reversals', () => ({
      status: 200,
      body: v1TransferReversal({ amount: 500, recoveryId: RECOVERY }),
    }));
    const reversal = await provider.createTransferReversal({
      transferId: 'tr_test_1',
      amount: 500n,
      recoveryId: RECOVERY,
      creatorId: CREATOR,
      idempotencyKey: `transfer-reversal/${RECOVERY}`,
    });
    expect(reversal).toEqual({
      id: 'trr_test_1',
      transferId: 'tr_test_1',
      amount: 500n,
      currency: 'CHF',
      recoveryId: RECOVERY,
      createdAt: new Date(1_765_600_000_000),
    });
    expect(last().body).toEqual({
      amount: '500',
      metadata: { aera_share_recovery_id: RECOVERY, aera_creator_id: CREATOR },
    });
    expect(last().headers['idempotency-key']).toBe(`transfer-reversal/${RECOVERY}`);
    await expect(
      provider.createTransferReversal({
        transferId: 'tr_test_1',
        amount: 0n,
        recoveryId: RECOVERY,
        creatorId: CREATOR,
        idempotencyKey: 'x',
      }),
    ).rejects.toThrow(RangeError);
  });

  it('lists the reversals of a transfer, also those made in the dashboard', async () => {
    fake.on('GET', '/v1/transfers/tr_test_1/reversals', () => ({
      status: 200,
      body: list('/v1/transfers/tr_test_1/reversals', [
        v1TransferReversal({ id: 'trr_a', recoveryId: RECOVERY }),
        v1TransferReversal({ id: 'trr_b' }),
      ]),
    }));
    const found = await all(provider.listTransferReversals('tr_test_1'));
    expect(found.map((reversal) => [reversal.id, reversal.recoveryId])).toEqual([
      ['trr_a', RECOVERY],
      ['trr_b', null],
    ]);
    const expanded = {
      ...v1TransferReversal({}),
      transfer: { id: 'tr_test_9', object: 'transfer' },
    } as unknown as Stripe.TransferReversal;
    expect(toReversal(expanded).transferId).toBe('tr_test_9');
  });
});
