import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StripeConfig } from '@aera/config';
import { ProviderError, ProviderSignatureError, type PaymentProvider } from '../src/index.js';
import {
  createStripeProvider,
  feeInPaymentCurrency,
  providerError,
  toCheckout,
  toProviderAccount,
} from '../src/stripe.js';
import {
  list,
  startFakeStripe,
  stripeError,
  v1Payout,
  v1Transfer,
  v2Account,
  v1CheckoutSession,
  type FakeStripe,
} from './fake-stripe.js';

const SECRET = `whsec_${'ab12'.repeat(8)}`;
const config: StripeConfig = {
  secretKey: `sk_test_${'x1'.repeat(12)}`,
  webhookSecret: SECRET,
  connectedWebhookSecret: null,
  livemode: false,
  endpoint: null,
  testClocks: false,
};
const CREATOR = '0193b5a0-0000-7000-8000-000000000001';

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

/** Stripe sends a list in a query as name[0]=…&name[1]=… . */
const indexed = (query: URLSearchParams, name: string) =>
  [...query.entries()].filter(([key]) => key.startsWith(`${name}[`)).map(([, value]) => value);

const last = () => {
  const request = fake.requests.at(-1);
  if (request === undefined) throw new Error('No request');
  return request;
};

const ORDER = '0193b5a0-0000-7000-8000-0000000000a1';
const session = (overrides: Parameters<typeof v1CheckoutSession>[0]) =>
  v1CheckoutSession(overrides) as unknown as Stripe.Checkout.Session;

describe('the checkout (section 19)', () => {
  const checkout = {
    orderId: ORDER,
    creatorId: CREATOR,
    description: 'Sample-Paket Vol. 1 – Mara',
    amount: 1500,
    currency: 'CHF',
    email: 'fan@example.test',
    locale: 'de-CH',
    returnUrl: 'https://mara.aera.test/kauf?session={CHECKOUT_SESSION_ID}',
    expiresAt: new Date('2026-12-12T10:00:00.000Z'),
    automaticTax: false,
    idempotencyKey: `checkout/${ORDER}`,
  } as const;

  it('opens an embedded checkout for the final price, with Aera’s ids and no list of methods', async () => {
    fake.on('POST', '/v1/checkout/sessions', () => ({
      status: 200,
      body: v1CheckoutSession({ orderId: ORDER, creatorId: CREATOR }),
    }));
    const opened = await provider.createCheckout(checkout);
    expect(opened).toEqual({
      id: 'cs_test_1',
      clientSecret: 'cs_test_1_secret_abc',
      status: 'open',
      paid: false,
      orderId: ORDER,
      subscriptionId: null,
      creatorId: CREATOR,
      providerSubscriptionId: null,
      amount: 1500,
      currency: 'CHF',
      expiresAt: new Date(1_765_533_600_000),
      payment: null,
      recoveryId: null,
      setup: null,
    });
    const metadata = { aera_order_id: ORDER, aera_creator_id: CREATOR };
    expect(last().body).toEqual({
      mode: 'payment',
      ui_mode: 'embedded_page',
      redirect_on_completion: 'if_required',
      return_url: checkout.returnUrl,
      line_items: [
        {
          quantity: '1',
          price_data: {
            currency: 'chf',
            unit_amount: '1500',
            tax_behavior: 'inclusive',
            product_data: { name: 'Sample-Paket Vol. 1 – Mara' },
          },
        },
      ],
      customer_email: 'fan@example.test',
      client_reference_id: ORDER,
      metadata,
      payment_intent_data: { metadata },
      locale: 'de',
      expires_at: String(Date.parse('2026-12-12T10:00:00.000Z') / 1000),
      adaptive_pricing: { enabled: 'false' },
      automatic_tax: { enabled: 'false' },
      integration_identifier: 'aera_einzelkauf_qzmwtrkx',
    });
    expect(last().headers['idempotency-key']).toBe(`checkout/${ORDER}`);
    expect(last().headers['stripe-version']).toBe('2026-11-18.endive');
  });

  it('asks Stripe Tax and English pages when told to', async () => {
    fake.on('POST', '/v1/checkout/sessions', () => ({
      status: 200,
      body: v1CheckoutSession({}),
    }));
    await provider.createCheckout({ ...checkout, locale: 'en', automaticTax: true });
    expect(last().body).toMatchObject({ locale: 'en', automatic_tax: { enabled: 'true' } });
  });

  it('refuses an amount that is no positive whole number, before asking Stripe', async () => {
    for (const amount of [0, -100, 12.5, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(provider.createCheckout({ ...checkout, amount })).rejects.toThrow(RangeError);
    }
    expect(fake.requests).toEqual([]);
  });

  it('reads a paid checkout with the charge, the method and the fee Stripe booked', async () => {
    fake.on('GET', '/v1/checkout/sessions/cs_test_1', () => ({
      status: 200,
      body: v1CheckoutSession({
        status: 'complete',
        orderId: ORDER,
        creatorId: CREATOR,
        tax: 112,
        paid: { method: 'twint', fee: 75 },
      }),
    }));
    expect(await provider.retrieveCheckout('cs_test_1')).toEqual({
      id: 'cs_test_1',
      clientSecret: null,
      status: 'complete',
      paid: true,
      orderId: ORDER,
      subscriptionId: null,
      creatorId: CREATOR,
      providerSubscriptionId: null,
      amount: 1500,
      currency: 'CHF',
      expiresAt: new Date(1_765_533_600_000),
      payment: {
        paymentId: 'pi_test_1',
        chargeId: 'ch_test_1',
        method: 'twint',
        tax: 112,
        fee: 75,
        paidAt: new Date(1_765_530_000_000),
      },
      recoveryId: null,
      setup: null,
    });
    expect(indexed(last().query, 'expand')).toEqual([
      'payment_intent.latest_charge.balance_transaction',
      'setup_intent',
    ]);
  });

  it('knows a payment still on its way, one not booked yet and an expired checkout', () => {
    // Completed, but the money takes days, or failed: the event tells which.
    expect(toCheckout(session({ status: 'complete' }))).toMatchObject({
      status: 'complete',
      paid: false,
      payment: null,
    });
    expect(toCheckout(session({ status: 'complete', paid: { booked: false } }))).toMatchObject({
      paid: true,
      payment: null,
    });
    expect(
      toCheckout(session({ status: 'complete', paid: { chargeStatus: 'pending' } })),
    ).toMatchObject({ paid: true, payment: null });
    expect(
      toCheckout(session({ status: 'complete', paid: { intentAsId: true } })).payment,
    ).toBeNull();
    expect(
      toCheckout(session({ status: 'complete', paid: { chargeAsId: true } })).payment,
    ).toBeNull();
    expect(
      toCheckout(session({ status: 'complete', paymentStatus: 'unpaid', paid: { method: 'card' } }))
        .payment,
    ).toBeNull();
    expect(toCheckout(session({ status: 'expired' }))).toMatchObject({
      status: 'expired',
      clientSecret: null,
      paid: false,
    });
  });

  it('takes the order from the reference without metadata, and tolerates missing details', () => {
    expect(
      toCheckout(
        session({
          orderId: null,
          reference: ORDER,
          amount: null,
          currency: null,
          tax: null,
          status: 'complete',
          paid: { method: null },
        }),
      ),
    ).toMatchObject({
      orderId: ORDER,
      creatorId: null,
      amount: null,
      currency: null,
      payment: { method: null, tax: 0 },
    });
    expect(toCheckout(session({ orderId: null, reference: null })).orderId).toBeNull();
  });

  it('refuses a status it does not know', () => {
    for (const status of [null, 'archived']) {
      expect(() => toCheckout(session({ status }))).toThrow(ProviderError);
    }
  });

  it('gives the fee in the payment’s currency when Stripe settles in another one', () => {
    expect(feeInPaymentCurrency({ fee: 75, currency: 'chf', exchange_rate: null }, 'CHF')).toBe(75);
    // 1 EUR was 0.94 CHF: a fee of CHF 0.70 is EUR 0.74.
    expect(feeInPaymentCurrency({ fee: 70, currency: 'chf', exchange_rate: 0.94 }, 'EUR')).toBe(74);
    expect(
      toCheckout(
        session({
          status: 'complete',
          currency: 'eur',
          paid: { fee: 70, settledIn: 'chf', exchangeRate: 0.94 },
        }),
      ).payment?.fee,
    ).toBe(74);
    for (const exchange_rate of [null, 0]) {
      expect(() =>
        feeInPaymentCurrency({ fee: 70, currency: 'chf', exchange_rate }, 'EUR'),
      ).toThrow(ProviderError);
    }
  });

  it('ends an open checkout, keeps an expired one, and refuses a completed one', async () => {
    fake.on('GET', '/v1/checkout/sessions/cs_test_1', () => ({
      status: 200,
      body: v1CheckoutSession({ orderId: ORDER, creatorId: CREATOR }),
    }));
    fake.on('POST', '/v1/checkout/sessions/cs_test_1/expire', () => ({
      status: 200,
      body: v1CheckoutSession({ status: 'expired', orderId: ORDER, creatorId: CREATOR }),
    }));
    expect(await provider.expireCheckout('cs_test_1')).toMatchObject({
      id: 'cs_test_1',
      status: 'expired',
      clientSecret: null,
      paid: false,
    });
    expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      'GET /v1/checkout/sessions/cs_test_1',
      'POST /v1/checkout/sessions/cs_test_1/expire',
    ]);

    fake.requests.length = 0;
    fake.on('GET', '/v1/checkout/sessions/cs_gone', () => ({
      status: 200,
      body: v1CheckoutSession({ id: 'cs_gone', status: 'expired', orderId: ORDER }),
    }));
    expect((await provider.expireCheckout('cs_gone')).status).toBe('expired');
    expect(fake.requests).toHaveLength(1);

    fake.on('GET', '/v1/checkout/sessions/cs_paid', () => ({
      status: 200,
      body: v1CheckoutSession({ id: 'cs_paid', status: 'complete', orderId: ORDER }),
    }));
    fake.on('POST', '/v1/checkout/sessions/cs_paid/expire', () =>
      stripeError(400, 'invalid_request_error', 'checkout_session_complete'),
    );
    await expect(provider.expireCheckout('cs_paid')).rejects.toMatchObject({
      kind: 'rejected',
      code: 'checkout_session_complete',
    });
  });

  it('turns Stripe’s refusal of a checkout into a provider error', async () => {
    fake.on('GET', '/v1/checkout/sessions/cs_missing', () =>
      stripeError(404, 'invalid_request_error', 'resource_missing'),
    );
    await expect(provider.retrieveCheckout('cs_missing')).rejects.toMatchObject({
      kind: 'rejected',
      code: 'resource_missing',
    });
  });
});

describe('accounts', () => {
  it('opens a recipient account with the platform carrying fees and losses', async () => {
    fake.on('POST', '/v2/core/accounts', () => ({
      status: 200,
      body: v2Account({ creatorId: CREATOR, transfers: 'pending', payouts: 'pending' }),
    }));
    const account = await provider.createAccount({
      creatorId: CREATOR,
      holder: 'creator',
      country: 'CH',
      email: 'mara@example.test',
      displayName: 'Mara',
      locale: 'de-CH',
      idempotencyKey: 'payout-account/1',
    });
    expect(account).toEqual({
      id: 'acct_test_1',
      creatorId: CREATOR,
      transfers: 'pending',
      payouts: 'pending',
      actionNeeded: false,
      deadline: null,
      reasons: [],
      closed: false,
    });
    const request = last();
    expect(request.headers['idempotency-key']).toBe('payout-account/1');
    expect(request.headers['stripe-version']).toBe('2026-11-18.endive');
    expect(request.headers.authorization).toBe(`Bearer ${config.secretKey}`);
    expect(request.body).toMatchObject({
      contact_email: 'mara@example.test',
      display_name: 'Mara',
      dashboard: 'express',
      identity: { country: 'ch' },
      configuration: {
        recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
      },
      defaults: {
        locales: ['de'],
        responsibilities: { fees_collector: 'application', losses_collector: 'application' },
      },
      metadata: { aera_creator_id: CREATOR, aera_holder: 'creator' },
      include: ['configuration.recipient', 'requirements'],
    });
    expect((request.body as { identity: object }).identity).not.toHaveProperty('entity_type');
  });

  it('opens an account held by a guardian as a person, in English when asked', async () => {
    await provider.createAccount({
      creatorId: CREATOR,
      holder: 'guardian',
      country: 'DE',
      email: 'eltern@example.test',
      displayName: 'Mara',
      locale: 'en',
      idempotencyKey: 'payout-account/2',
    });
    expect(last().body).toMatchObject({
      identity: { country: 'de', entity_type: 'individual' },
      defaults: { locales: ['en'] },
      metadata: { aera_holder: 'guardian' },
    });
  });

  it('reads an account again with what it needs', async () => {
    fake.on('GET', '/v2/core/accounts/acct_test_1', () => ({
      status: 200,
      body: v2Account({ transfers: 'active', payouts: 'active' }),
    }));
    const account = await provider.retrieveAccount('acct_test_1');
    expect(account.transfers).toBe('active');
    expect(account.creatorId).toBeNull();
    expect(indexed(last().query, 'include')).toEqual(['configuration.recipient', 'requirements']);
  });

  it('lists the accounts of the platform with the recipient configuration', async () => {
    fake.on('GET', '/v2/core/accounts', () => ({
      status: 200,
      body: {
        data: [v2Account({ id: 'acct_a' }), v2Account({ id: 'acct_b', closed: true })],
        next_page_url: null,
        previous_page_url: null,
      },
    }));
    const ids: string[] = [];
    for await (const account of provider.listAccounts()) ids.push(account.id);
    expect(ids).toEqual(['acct_a', 'acct_b']);
    expect(indexed(last().query, 'applied_configurations')).toEqual(['recipient']);
  });
});

describe('the state of an account', () => {
  it('waits for the holder while a requirement is due now or past due', () => {
    const due = toProviderAccount(
      v2Account({
        transfers: 'pending',
        entries: [{ awaiting_action_from: 'user', deadline: 'currently_due' }],
        deadline: '2026-12-20T00:00:00.000Z',
      }) as unknown as Stripe.V2.Core.Account,
    );
    expect(due.actionNeeded).toBe(true);
    expect(due.deadline).toEqual(new Date('2026-12-20T00:00:00.000Z'));

    const later = toProviderAccount(
      v2Account({
        transfers: 'active',
        entries: [
          { awaiting_action_from: 'user', deadline: 'eventually_due' },
          { awaiting_action_from: 'stripe', deadline: 'past_due' },
        ],
      }) as unknown as Stripe.V2.Core.Account,
    );
    expect(later.actionNeeded).toBe(false);
  });

  it('keeps no date when Stripe names none for a past-due requirement', () => {
    // As Stripe answered for a new account on the preview: past due, `time: null`.
    const overdue = toProviderAccount(
      v2Account({
        transfers: 'restricted',
        transfersDetails: [{ code: 'requirements_past_due', resolution: 'provide_info' }],
        entries: [{ awaiting_action_from: 'user', deadline: 'past_due' }],
        deadline: null,
      }) as unknown as Stripe.V2.Core.Account,
    );
    expect(overdue.actionNeeded).toBe(true);
    expect(overdue.deadline).toBeNull();
  });

  it('takes Stripe asking for information as action needed and keeps the reasons', () => {
    const account = toProviderAccount(
      v2Account({
        transfers: 'restricted',
        transfersDetails: [
          { code: 'requirements_past_due', resolution: 'provide_info' },
          { code: 'requirements_past_due', resolution: 'provide_info' },
        ],
        payouts: 'restricted',
      }) as unknown as Stripe.V2.Core.Account,
    );
    expect(account.actionNeeded).toBe(true);
    expect(account.reasons).toEqual(['requirements_past_due']);
  });

  it('knows nothing of capabilities Stripe has not reported and statuses it does not know', () => {
    const bare = toProviderAccount({
      id: 'acct_bare',
      object: 'v2.core.account',
    } as unknown as Stripe.V2.Core.Account);
    expect(bare).toMatchObject({ transfers: null, payouts: null, actionNeeded: false });
    const odd = toProviderAccount(
      v2Account({ transfers: 'something_new' }) as unknown as Stripe.V2.Core.Account,
    );
    expect(odd.transfers).toBeNull();
  });
});

describe('links into Stripe', () => {
  beforeEach(() => {
    fake.on('POST', '/v2/core/account_links', () => ({
      status: 200,
      body: {
        object: 'v2.core.account_link',
        account: 'acct_test_1',
        created: '2026-12-12T10:00:00.000Z',
        expires_at: '2026-12-12T10:05:00.000Z',
        livemode: false,
        url: 'https://connect.stripe.com/setup/e/acct_test_1/abc',
        use_case: { type: 'account_onboarding' },
      },
    }));
  });

  const request = {
    accountId: 'acct_test_1',
    refreshUrl: 'https://aera.localhost/studio/auszahlung/neu',
    returnUrl: 'https://aera.localhost/studio/einnahmen?auszahlung=zurueck',
    idempotencyKey: 'link/1',
  };

  it('collects everything at once when the account is new', async () => {
    const link = await provider.link({ ...request, purpose: 'onboarding' });
    expect(link).toEqual({
      url: 'https://connect.stripe.com/setup/e/acct_test_1/abc',
      expiresAt: new Date('2026-12-12T10:05:00.000Z'),
    });
    expect(last().body).toEqual({
      account: 'acct_test_1',
      use_case: {
        type: 'account_onboarding',
        account_onboarding: {
          refresh_url: request.refreshUrl,
          return_url: request.returnUrl,
          collection_options: { fields: 'eventually_due' },
        },
      },
    });
    expect(last().headers['idempotency-key']).toBe('link/1');
  });

  it('opens the dashboard', async () => {
    await provider.link({ ...request, purpose: 'dashboard' });
    expect(last().body).toEqual({
      account: 'acct_test_1',
      use_case: {
        type: 'account_dashboard',
        account_dashboard: { refresh_url: request.refreshUrl },
      },
    });
  });
});

describe('the payout rhythm', () => {
  const settings = (interval: string | null) => ({
    status: 200,
    body: {
      object: 'balance_settings',
      payments: {
        debit_negative_balances: true,
        payouts:
          interval === null
            ? null
            : { schedule: { interval }, status: 'enabled', statement_descriptor: null },
        settlement_timing: { delay_days: 7 },
      },
    },
  });

  it('reads the rhythm of the connected account', async () => {
    fake.on('GET', '/v1/balance_settings', () => settings('weekly'));
    expect(await provider.payoutInterval('acct_test_1')).toBe('weekly');
    expect(last().headers['stripe-account']).toBe('acct_test_1');
    fake.on('GET', '/v1/balance_settings', () => settings('manual'));
    expect(await provider.payoutInterval('acct_test_1')).toBeNull();
    fake.on('GET', '/v1/balance_settings', () => settings(null));
    expect(await provider.payoutInterval('acct_test_1')).toBeNull();
  });

  it('sets weekly on Mondays, monthly on the 1st and daily', async () => {
    fake.on('POST', '/v1/balance_settings', (request) => {
      const body = request.body as { payments: { payouts: { schedule: { interval: string } } } };
      return settings(body.payments.payouts.schedule.interval);
    });
    expect(await provider.setPayoutInterval('acct_test_1', 'weekly', 'rhythm/1')).toBe('weekly');
    expect(last().body).toEqual({
      payments: { payouts: { schedule: { interval: 'weekly', weekly_payout_days: ['monday'] } } },
    });
    expect(last().headers['stripe-account']).toBe('acct_test_1');
    expect(last().headers['idempotency-key']).toBe('rhythm/1');
    expect(await provider.setPayoutInterval('acct_test_1', 'monthly', 'rhythm/2')).toBe('monthly');
    expect(last().body).toEqual({
      payments: { payouts: { schedule: { interval: 'monthly', monthly_payout_days: ['1'] } } },
    });
    expect(await provider.setPayoutInterval('acct_test_1', 'daily', 'rhythm/3')).toBe('daily');
    expect(last().body).toEqual({ payments: { payouts: { schedule: { interval: 'daily' } } } });
  });
});

describe('transfers', () => {
  it('moves the share from the charge to the account, once per key', async () => {
    fake.on('POST', '/v1/transfers', () => ({
      status: 200,
      body: v1Transfer({ transferId: 'aera-tr-1' }),
    }));
    const transfer = await provider.createTransfer({
      amount: 889n,
      currency: 'CHF',
      destination: 'acct_test_1',
      sourceCharge: 'ch_test_1',
      transferId: 'aera-tr-1',
      creatorId: CREATOR,
      idempotencyKey: 'transfer/aera-tr-1',
    });
    expect(transfer).toEqual({
      id: 'tr_test_1',
      amount: 889n,
      currency: 'CHF',
      destination: 'acct_test_1',
      amountReversed: 0n,
      transferId: 'aera-tr-1',
      createdAt: new Date(1_765_530_000_000),
    });
    expect(last().body).toEqual({
      amount: '889',
      currency: 'chf',
      destination: 'acct_test_1',
      source_transaction: 'ch_test_1',
      metadata: { aera_transfer_id: 'aera-tr-1', aera_creator_id: CREATOR },
    });
    expect(last().headers['idempotency-key']).toBe('transfer/aera-tr-1');
  });

  it('sends no source without a charge and refuses amounts Stripe cannot carry', async () => {
    await provider.createTransfer({
      amount: 100n,
      currency: 'EUR',
      destination: 'acct_test_1',
      sourceCharge: null,
      transferId: 'aera-tr-2',
      creatorId: CREATOR,
      idempotencyKey: 'transfer/aera-tr-2',
    });
    expect(last().body).not.toHaveProperty('source_transaction');
    const base = {
      currency: 'CHF',
      destination: 'acct_test_1',
      sourceCharge: null,
      transferId: 'x',
      creatorId: CREATOR,
      idempotencyKey: 'x',
    };
    await expect(provider.createTransfer({ ...base, amount: 0n })).rejects.toThrow(RangeError);
    await expect(
      provider.createTransfer({ ...base, amount: BigInt(Number.MAX_SAFE_INTEGER) + 1n }),
    ).rejects.toThrow(RangeError);
  });

  it('reads one transfer and lists them since a time', async () => {
    fake.on('GET', '/v1/transfers/tr_test_2', () => ({
      status: 200,
      body: v1Transfer({ id: 'tr_test_2', destination: null, reversed: 100 }),
    }));
    expect(await provider.retrieveTransfer('tr_test_2')).toMatchObject({
      id: 'tr_test_2',
      destination: null,
      amountReversed: 100n,
      transferId: null,
    });
    fake.on('GET', '/v1/transfers', () => ({
      status: 200,
      body: list('/v1/transfers', [
        v1Transfer({ id: 'tr_a' }),
        { ...v1Transfer({ id: 'tr_b' }), destination: { id: 'acct_x', object: 'account' } },
      ]),
    }));
    const found = [];
    for await (const transfer of provider.listTransfers(new Date(1_765_500_000_000))) {
      found.push(transfer);
    }
    expect(found.map((transfer) => [transfer.id, transfer.destination])).toEqual([
      ['tr_a', 'acct_test_1'],
      ['tr_b', 'acct_x'],
    ]);
    expect(last().query.get('created[gte]')).toBe('1765500000');
    expect(last().query.has('destination')).toBe(false);

    for await (const transfer of provider.listTransfers(new Date(1_765_500_000_000), 'acct_x')) {
      found.push(transfer);
    }
    expect(last().query.get('destination')).toBe('acct_x');
  });
});

describe('payouts', () => {
  it('reads a payout of the connected account', async () => {
    fake.on('GET', '/v1/payouts/po_test_1', () => ({
      status: 200,
      body: v1Payout({ status: 'failed', failureCode: 'account_closed' }),
    }));
    expect(await provider.retrievePayout('acct_test_1', 'po_test_1')).toEqual({
      id: 'po_test_1',
      amount: 4_500n,
      currency: 'CHF',
      status: 'failed',
      arrivalAt: new Date(1_765_843_200_000),
      failureCode: 'account_closed',
      createdAt: new Date(1_765_756_800_000),
    });
    expect(last().headers['stripe-account']).toBe('acct_test_1');
  });

  it('lists the payouts of an account and refuses a status it does not know', async () => {
    fake.on('GET', '/v1/payouts', () => ({
      status: 200,
      body: list('/v1/payouts', [v1Payout({ id: 'po_a', amount: -300 })]),
    }));
    const found = [];
    for await (const payout of provider.listPayouts('acct_test_1', new Date(0))) found.push(payout);
    expect(found.map((payout) => payout.amount)).toEqual([-300n]);
    expect(last().headers['stripe-account']).toBe('acct_test_1');

    fake.on('GET', '/v1/payouts', () => ({
      status: 200,
      body: list('/v1/payouts', [v1Payout({ status: 'teleported' })]),
    }));
    const iterate = async () => {
      const seen = [];
      for await (const payout of provider.listPayouts('acct_test_1', new Date(0)))
        seen.push(payout);
      return seen;
    };
    await expect(iterate()).rejects.toThrow(/Unknown payout status/);
  });
});

describe('the balance of a connected account', () => {
  it('reads what is available and pending, by currency', async () => {
    fake.on('GET', '/v1/balance', () => ({
      status: 200,
      body: {
        object: 'balance',
        livemode: false,
        available: [
          { amount: 1_250, currency: 'eur', source_types: { card: 1_250 } },
          { amount: -300, currency: 'chf', source_types: { card: -300 } },
        ],
        pending: [{ amount: 4_500, currency: 'chf', source_types: { card: 4_500 } }],
      },
    }));
    expect(await provider.retrieveBalance('acct_test_1')).toEqual({
      available: [
        { currency: 'CHF', amount: -300n },
        { currency: 'EUR', amount: 1_250n },
      ],
      pending: [{ currency: 'CHF', amount: 4_500n }],
    });
    expect(last().headers['stripe-account']).toBe('acct_test_1');
  });
});

describe('errors', () => {
  const failWith = (reply: ReturnType<typeof stripeError>) => {
    fake.on('GET', '/v1/transfers/tr_fail', () => reply);
    return provider.retrieveTransfer('tr_fail');
  };

  it('tells refusals, outages, keys and idempotency apart', async () => {
    const rejected = await failWith(
      stripeError(400, 'invalid_request_error', 'balance_insufficient'),
    ).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(ProviderError);
    expect(rejected).toMatchObject({
      kind: 'rejected',
      code: 'balance_insufficient',
      retryable: false,
    });

    await expect(failWith(stripeError(500, 'api_error'))).rejects.toMatchObject({
      kind: 'unavailable',
      retryable: true,
    });
    await expect(
      failWith(stripeError(429, 'invalid_request_error', 'rate_limit')),
    ).rejects.toMatchObject({
      kind: 'unavailable',
    });
    await expect(failWith(stripeError(401, 'invalid_request_error'))).rejects.toMatchObject({
      kind: 'auth',
    });
    await expect(failWith(stripeError(403, 'invalid_request_error'))).rejects.toMatchObject({
      kind: 'auth',
    });
    await expect(failWith(stripeError(400, 'idempotency_error'))).rejects.toMatchObject({
      kind: 'idempotency',
    });
    await expect(failWith(stripeError(502, 'invalid_request_error'))).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('passes errors that are not Stripe’s through unchanged', () => {
    const error = new TypeError('boom');
    expect(providerError(error)).toBe(error);
  });

  it('turns failures while paging into provider errors', async () => {
    fake.on('GET', '/v1/transfers', () => stripeError(500, 'api_error'));
    const iterate = async () => {
      const seen = [];
      for await (const transfer of provider.listTransfers(new Date(0))) seen.push(transfer);
      return seen;
    };
    await expect(iterate()).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('events', () => {
  const sign = (payload: string, secret = SECRET, timestamp?: number) =>
    Stripe.webhooks.generateTestHeaderString({
      payload,
      secret,
      ...(timestamp === undefined ? {} : { timestamp }),
    });

  const accountEvent = JSON.stringify({
    id: 'evt_test_account',
    object: 'v2.core.event',
    type: 'v2.core.account[configuration.recipient].capability_status_updated',
    created: '2026-12-12T10:00:00.000Z',
    livemode: false,
    related_object: {
      id: 'acct_test_1',
      type: 'v2.core.account',
      url: '/v2/core/accounts/acct_test_1',
    },
  });

  it('reads a thin event about an account of the platform', () => {
    expect(provider.parseEvent(Buffer.from(accountEvent), sign(accountEvent))).toEqual({
      id: 'evt_test_account',
      type: 'v2.core.account[configuration.recipient].capability_status_updated',
      livemode: false,
      accountId: null,
      relatedObject: { id: 'acct_test_1', type: 'v2.core.account' },
      occurredAt: new Date('2026-12-12T10:00:00.000Z'),
    });
  });

  it('reads the connected account of a payout event, and singletons without an id', () => {
    const payout = JSON.stringify({
      id: 'evt_test_payout',
      object: 'v2.core.event',
      type: 'v1.payout.paid',
      created: '2026-12-12T11:00:00.000Z',
      livemode: false,
      context: 'acct_test_1',
      related_object: { id: 'po_test_1', type: 'payout', url: '/v1/payouts/po_test_1' },
    });
    expect(provider.parseEvent(Buffer.from(payout), sign(payout))).toMatchObject({
      accountId: 'acct_test_1',
      relatedObject: { id: 'po_test_1', type: 'payout' },
    });
    const balance = JSON.stringify({
      id: 'evt_test_balance',
      object: 'v2.core.event',
      type: 'v1.balance.available',
      created: '2026-12-12T11:00:00.000Z',
      livemode: false,
      related_object: { type: 'balance', url: '/v1/balance' },
    });
    expect(provider.parseEvent(Buffer.from(balance), sign(balance)).relatedObject).toBeNull();
    const ping = JSON.stringify({
      id: 'evt_test_ping',
      object: 'v2.core.event',
      type: 'v2.core.event_destination.ping',
      created: '2026-12-12T11:00:00.000Z',
      livemode: false,
    });
    expect(provider.parseEvent(Buffer.from(ping), sign(ping)).relatedObject).toBeNull();
  });

  it('refuses a wrong signature, a changed payload and an old one', () => {
    const payload = Buffer.from(accountEvent);
    expect(() =>
      provider.parseEvent(payload, sign(accountEvent, `whsec_${'cd34'.repeat(8)}`)),
    ).toThrow(ProviderSignatureError);
    expect(() =>
      provider.parseEvent(
        Buffer.from(accountEvent.replace('acct_test_1', 'acct_evil')),
        sign(accountEvent),
      ),
    ).toThrow(ProviderSignatureError);
    const old = Math.floor(Date.now() / 1000) - 3_600;
    expect(() => provider.parseEvent(payload, sign(accountEvent, SECRET, old))).toThrow(
      ProviderSignatureError,
    );
    expect(() => provider.parseEvent(payload, 'kaputt')).toThrow(ProviderSignatureError);
  });

  it('takes events of a second destination for connected accounts with its own secret', () => {
    const connected = `whsec_${'ef78'.repeat(8)}`;
    const stranger = `whsec_${'9a9a'.repeat(8)}`;
    const both = createStripeProvider({ ...config, connectedWebhookSecret: connected });
    const payout = JSON.stringify({
      id: 'evt_test_connected_payout',
      object: 'v2.core.event',
      type: 'v1.payout.failed',
      created: '2026-12-13T09:00:00.000Z',
      livemode: false,
      context: 'acct_test_2',
      related_object: { id: 'po_test_2', type: 'payout', url: '/v1/payouts/po_test_2' },
    });
    // Signed by either destination: the platform's or the connected accounts'.
    expect(both.parseEvent(Buffer.from(payout), sign(payout, connected))).toMatchObject({
      id: 'evt_test_connected_payout',
      accountId: 'acct_test_2',
    });
    expect(both.parseEvent(Buffer.from(accountEvent), sign(accountEvent))).toMatchObject({
      id: 'evt_test_account',
    });
    // A third secret, a changed payload or bad JSON stays refused.
    expect(() => both.parseEvent(Buffer.from(payout), sign(payout, stranger))).toThrow(
      /does not match/,
    );
    expect(() =>
      both.parseEvent(
        Buffer.from(payout.replace('acct_test_2', 'acct_evil')),
        sign(payout, connected),
      ),
    ).toThrow(ProviderSignatureError);
    expect(() => both.parseEvent(Buffer.from('{kein json'), sign('{kein json', connected))).toThrow(
      /no JSON/,
    );
    // Without the second secret, its events are not taken.
    expect(() => provider.parseEvent(Buffer.from(payout), sign(payout, connected))).toThrow(
      ProviderSignatureError,
    );
  });

  it('refuses a signed payload that is no JSON, and every event without a secret', () => {
    expect(() => provider.parseEvent(Buffer.from('{kein json'), sign('{kein json'))).toThrow(
      ProviderSignatureError,
    );
    const withoutSecret = createStripeProvider({ ...config, webhookSecret: null });
    expect(() => withoutSecret.parseEvent(Buffer.from(accountEvent), sign(accountEvent))).toThrow(
      /No signing secret/,
    );
    expect(withoutSecret.livemode).toBe(false);
  });
});
