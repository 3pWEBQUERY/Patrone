import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A local server that answers like Stripe's API for the calls the adapter
 * makes. It records every request, so tests can check what was sent (the
 * idempotency key, the connected account, the API version, the body).
 */

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: IncomingMessage['headers'];
  /** JSON for v2, decoded form data for v1. */
  readonly body: unknown;
}

export interface Reply {
  readonly status: number;
  readonly body: unknown;
}

type Handler = (request: RecordedRequest) => Reply;

export interface FakeStripe {
  readonly port: number;
  readonly requests: RecordedRequest[];
  /** Answers `METHOD /path` (path without query) with `handler`. */
  on(method: string, path: string, handler: Handler): void;
  close(): Promise<void>;
}

/** Objects whose keys are 0, 1, 2 … become arrays, as Stripe means them. */
function arrays(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value as Record<string, unknown>).map(
    ([key, inner]) => [key, arrays(inner)] as const,
  );
  const numeric = entries.length > 0 && entries.every(([key], index) => key === String(index));
  return numeric ? entries.map(([, inner]) => inner) : Object.fromEntries(entries);
}

/** Decodes Stripe's form encoding (a[b][0]=1) into nested objects and arrays. */
export function decodeForm(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of new URLSearchParams(text)) {
    const parts = key.split(/\[|\]\[|\]/).filter((part) => part !== '');
    let node: Record<string, unknown> = root;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) {
        node[part] = value;
        return;
      }
      node[part] = (node[part] as Record<string, unknown> | undefined) ?? {};
      node = node[part] as Record<string, unknown>;
    });
  }
  return arrays(root) as Record<string, unknown>;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startFakeStripe(): Promise<FakeStripe> {
  const handlers = new Map<string, Handler>();
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const text = await readBody(request);
      const isJson = (request.headers['content-type'] ?? '').includes('json');
      const body: unknown = text === '' ? null : isJson ? JSON.parse(text) : decodeForm(text);
      const recorded: RecordedRequest = {
        method: request.method ?? 'GET',
        path: url.pathname,
        query: url.searchParams,
        headers: request.headers,
        body,
      };
      requests.push(recorded);
      const handler = handlers.get(`${recorded.method} ${recorded.path}`);
      const reply: Reply = handler
        ? handler(recorded)
        : {
            status: 404,
            body: {
              error: {
                type: 'invalid_request_error',
                message: `No fake for ${recorded.method} ${recorded.path}`,
              },
            },
          };
      response.writeHead(reply.status, {
        'content-type': 'application/json',
        'request-id': `req_fake_${requests.length}`,
      });
      response.end(JSON.stringify(reply.body));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    on(method, path, handler) {
      handlers.set(`${method} ${path}`, handler);
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

/** A v2 account as Stripe returns it with the recipient configuration. */
export function v2Account(overrides: {
  id?: string;
  creatorId?: string;
  transfers?: string;
  transfersDetails?: { code: string; resolution: string }[];
  payouts?: string;
  entries?: { awaiting_action_from: string; deadline: string }[];
  /** null: past due without a date, as Stripe answers it. */
  deadline?: string | null;
  closed?: boolean;
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 'acct_test_1',
    object: 'v2.core.account',
    applied_configurations: ['recipient'],
    closed: overrides.closed ?? false,
    contact_email: 'kontakt@example.test',
    created: '2026-12-12T09:00:00.000Z',
    dashboard: 'express',
    display_name: 'Mara',
    livemode: false,
    metadata: overrides.creatorId === undefined ? {} : { aera_creator_id: overrides.creatorId },
    configuration: {
      recipient: {
        applied: true,
        capabilities: {
          stripe_balance: {
            ...(overrides.transfers === undefined
              ? {}
              : {
                  stripe_transfers: {
                    status: overrides.transfers,
                    status_details: overrides.transfersDetails ?? [],
                  },
                }),
            ...(overrides.payouts === undefined
              ? {}
              : { payouts: { status: overrides.payouts, status_details: [] } }),
          },
        },
      },
    },
    requirements: {
      entries: (overrides.entries ?? []).map((entry) => ({
        awaiting_action_from: entry.awaiting_action_from,
        description: 'individual.id_number',
        errors: [],
        impact: {},
        minimum_deadline: { status: entry.deadline },
        requested_reasons: [],
      })),
      ...(overrides.deadline === undefined
        ? {}
        : {
            summary: {
              minimum_deadline:
                overrides.deadline === null
                  ? { status: 'past_due', time: null }
                  : { status: 'currently_due', time: overrides.deadline },
            },
          }),
    },
  };
}

export function v1Transfer(overrides: {
  id?: string;
  amount?: number;
  transferId?: string;
  destination?: string | null;
  reversed?: number;
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 'tr_test_1',
    object: 'transfer',
    amount: overrides.amount ?? 889,
    amount_reversed: overrides.reversed ?? 0,
    created: 1_765_530_000,
    currency: 'chf',
    destination: overrides.destination === undefined ? 'acct_test_1' : overrides.destination,
    livemode: false,
    metadata: overrides.transferId === undefined ? {} : { aera_transfer_id: overrides.transferId },
    reversals: { object: 'list', data: [], has_more: false, url: '/v1/transfers/x/reversals' },
    reversed: false,
  };
}

export function v1Payout(overrides: {
  id?: string;
  status?: string;
  amount?: number;
  failureCode?: string | null;
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 'po_test_1',
    object: 'payout',
    amount: overrides.amount ?? 4_500,
    arrival_date: 1_765_843_200,
    created: 1_765_756_800,
    currency: 'chf',
    failure_code: overrides.failureCode ?? null,
    livemode: false,
    status: overrides.status ?? 'paid',
  };
}

export function list(url: string, data: unknown[]): Record<string, unknown> {
  return { object: 'list', data, has_more: false, url };
}

export function stripeError(status: number, type: string, code?: string): Reply {
  return {
    status,
    body: { error: { type, message: `fake ${type}`, ...(code === undefined ? {} : { code }) } },
  };
}

/**
 * A checkout session as Stripe returns it. `paid` expands the payment as
 * the adapter asks for it; `booked: false` leaves the balance transaction
 * unexpanded, as before Stripe has booked the charge.
 */
export function v1CheckoutSession(overrides: {
  id?: string;
  status?: string | null;
  paymentStatus?: string;
  orderId?: string | null;
  creatorId?: string;
  reference?: string | null;
  amount?: number | null;
  currency?: string | null;
  tax?: number | null;
  /** A checkout for a membership (section 20) or for a new payment method (section 21). */
  mode?: 'payment' | 'subscription' | 'setup';
  recoveryId?: string;
  /** The setup intent of a setup checkout; a string leaves it unexpanded. */
  setupIntent?:
    string | { status?: string; paymentMethod?: string | null; mandate?: string | null } | null;
  subscriptionId?: string;
  subscription?: string | null;
  paid?: {
    method?: string | null;
    chargeStatus?: string;
    fee?: number;
    settledIn?: string;
    exchangeRate?: number | null;
    booked?: boolean;
    intentAsId?: boolean;
    chargeAsId?: boolean;
  };
}): Record<string, unknown> {
  const id = overrides.id ?? 'cs_test_1';
  const status = overrides.status === undefined ? 'open' : overrides.status;
  const currency = overrides.currency === undefined ? 'chf' : overrides.currency;
  const paid = overrides.paid;
  const transaction =
    paid?.booked === false
      ? 'txn_test_1'
      : {
          id: 'txn_test_1',
          object: 'balance_transaction',
          amount: overrides.amount ?? 1500,
          currency: paid?.settledIn ?? currency ?? 'chf',
          exchange_rate: paid?.exchangeRate ?? null,
          fee: paid?.fee ?? 75,
          net: (overrides.amount ?? 1500) - (paid?.fee ?? 75),
        };
  const charge = {
    id: 'ch_test_1',
    object: 'charge',
    amount: overrides.amount ?? 1500,
    balance_transaction: transaction,
    created: 1_765_530_000,
    currency: currency ?? 'chf',
    payment_method_details:
      paid?.method === null ? null : { type: paid?.method ?? 'twint', twint: {} },
    status: paid?.chargeStatus ?? 'succeeded',
  };
  const intent =
    paid === undefined
      ? null
      : paid.intentAsId === true
        ? 'pi_test_1'
        : {
            id: 'pi_test_1',
            object: 'payment_intent',
            latest_charge: paid.chargeAsId === true ? 'ch_test_1' : charge,
            status: 'succeeded',
          };
  const metadata: Record<string, string> = {};
  if (overrides.orderId !== null) metadata.aera_order_id = overrides.orderId ?? 'order-1';
  if (overrides.creatorId !== undefined) metadata.aera_creator_id = overrides.creatorId;
  if (overrides.subscriptionId !== undefined) {
    metadata.aera_subscription_id = overrides.subscriptionId;
  }
  if (overrides.recoveryId !== undefined) metadata.aera_recovery_id = overrides.recoveryId;
  const setup = overrides.setupIntent;
  return {
    id,
    object: 'checkout.session',
    amount_total: overrides.amount === undefined ? 1500 : overrides.amount,
    client_reference_id: overrides.reference === undefined ? 'order-1' : overrides.reference,
    client_secret: `${id}_secret_abc`,
    currency,
    expires_at: 1_765_533_600,
    livemode: false,
    metadata,
    mode: overrides.mode ?? 'payment',
    payment_intent: intent,
    subscription: overrides.subscription ?? null,
    setup_intent:
      setup === undefined || setup === null || typeof setup === 'string'
        ? (setup ?? null)
        : {
            id: 'seti_1',
            object: 'setup_intent',
            status: setup.status ?? 'succeeded',
            payment_method: setup.paymentMethod === undefined ? 'pm_new' : setup.paymentMethod,
            mandate: setup.mandate ?? null,
          },
    payment_status: overrides.paymentStatus ?? (paid === undefined ? 'unpaid' : 'paid'),
    status,
    total_details:
      overrides.tax === null
        ? null
        : { amount_discount: 0, amount_shipping: 0, amount_tax: overrides.tax ?? 0 },
    ui_mode: 'embedded_page',
  };
}

/** A subscription schedule with an optional pause and phases. */
export function v1Schedule(overrides: {
  id?: string;
  status?: string;
  pause?: {
    key?: string;
    pauseAt?: number;
    pauseStatus?: string;
    resume?: { at: number; status: string } | null;
  } | null;
  /** Phases as [start, end, price, discounts]; the first is the current one. */
  phases?: { start: number; end: number; price: string; discounts?: unknown[] }[];
  currentPhase?: { start: number; end: number } | null;
}): Record<string, unknown> {
  const phases = overrides.phases ?? [
    { start: 1_765_530_000, end: 1_768_208_400, price: 'price_month' },
  ];
  const first = phases[0];
  const pause = overrides.pause ?? null;
  return {
    id: overrides.id ?? 'sub_sched_1',
    object: 'subscription_schedule',
    status: overrides.status ?? 'active',
    current_phase:
      overrides.currentPhase === undefined
        ? first === undefined
          ? null
          : { start_date: first.start, end_date: first.end }
        : overrides.currentPhase === null
          ? null
          : { start_date: overrides.currentPhase.start, end_date: overrides.currentPhase.end },
    end_behavior: 'release',
    pause_schedules:
      pause === null
        ? []
        : [
            {
              key: pause.key ?? 'ps_1',
              pause: {
                pause_at: pause.pauseAt ?? 1_768_208_400,
                settings: null,
                status: { type: pause.pauseStatus ?? 'scheduled' },
              },
              resume:
                pause.resume === null
                  ? null
                  : {
                      resume_at: pause.resume?.at ?? 1_770_886_800,
                      settings: {},
                      status: { type: pause.resume?.status ?? 'scheduled' },
                    },
            },
          ],
    phases: phases.map((phase) => ({
      start_date: phase.start,
      end_date: phase.end,
      items: [{ price: phase.price, quantity: 1 }],
      discounts: phase.discounts ?? [],
    })),
    subscription: 'sub_1',
  };
}

/** A subscription as the adapter reads it, with schedule and discounts expanded. */
export function v1Subscription(overrides: {
  id?: string;
  status?: string;
  price?: string;
  items?: boolean;
  cancelAt?: number | null;
  endedAt?: number | null;
  paymentMethod?: string | null;
  pendingPrice?: string | null;
  coupons?: (string | null)[];
  discountsAsIds?: boolean;
  schedule?: Record<string, unknown> | string | null;
  subscriptionId?: string;
  creatorId?: string;
  customerExpanded?: boolean;
  trialEnd?: number | null;
  periodEnd?: number;
  /** The raw value of `aera_gift_until`. */
  giftUntil?: string;
}): Record<string, unknown> {
  const metadata: Record<string, string> = {};
  if (overrides.giftUntil !== undefined) metadata.aera_gift_until = overrides.giftUntil;
  if (overrides.subscriptionId !== undefined) {
    metadata.aera_subscription_id = overrides.subscriptionId;
  }
  if (overrides.creatorId !== undefined) metadata.aera_creator_id = overrides.creatorId;
  return {
    id: overrides.id ?? 'sub_1',
    object: 'subscription',
    status: overrides.status ?? 'active',
    customer: overrides.customerExpanded === true ? { id: 'cus_1', object: 'customer' } : 'cus_1',
    metadata,
    items: {
      object: 'list',
      data:
        overrides.items === false
          ? []
          : [
              {
                id: 'si_1',
                object: 'subscription_item',
                current_period_start: 1_765_530_000,
                current_period_end: overrides.periodEnd ?? 1_768_208_400,
                price: { id: overrides.price ?? 'price_month', object: 'price' },
              },
            ],
      has_more: false,
      url: '/v1/subscription_items',
    },
    cancel_at: overrides.cancelAt ?? null,
    cancel_at_period_end: false,
    trial_end: overrides.trialEnd ?? null,
    ended_at: overrides.endedAt ?? null,
    default_payment_method:
      overrides.paymentMethod === undefined ? 'pm_1' : overrides.paymentMethod,
    pending_update:
      overrides.pendingPrice === undefined
        ? null
        : {
            expires_at: 1_765_616_400,
            subscription_items:
              overrides.pendingPrice === null
                ? null
                : [{ id: 'si_1', price: { id: overrides.pendingPrice } }],
          },
    discounts: (overrides.coupons ?? []).map((coupon, index) =>
      overrides.discountsAsIds === true
        ? `di_${String(index)}`
        : { id: `di_${String(index)}`, object: 'discount', source: { type: 'coupon', coupon } },
    ),
    latest_invoice: 'in_1',
    schedule: overrides.schedule ?? null,
  };
}

/** An invoice with its lines; `paid` adds an invoice payment for pi_1. */
export function v1Invoice(overrides: {
  id?: string;
  status?: string | null;
  paid?: boolean;
  subscription?: string | null;
  subscriptionId?: string;
  lines?: { start: number; end: number; price: string; proration: boolean }[];
  taxes?: number[] | null;
  secret?: string | null;
  customer?: string | null;
  attempts?: number;
  nextAttempt?: number | null;
  /** Open payment intents of an unpaid invoice, by id and creation time. */
  openPayments?: { intent: string; created: number }[];
}): Record<string, unknown> {
  const status = overrides.status === undefined ? 'paid' : overrides.status;
  const paid = overrides.paid ?? status === 'paid';
  const lines = overrides.lines ?? [
    { start: 1_765_530_000, end: 1_768_208_400, price: 'price_month', proration: false },
  ];
  return {
    id: overrides.id ?? 'in_1',
    object: 'invoice',
    status,
    billing_reason: 'subscription_create',
    number: 'AERA-0001',
    currency: 'chf',
    customer: overrides.customer === undefined ? 'cus_1' : overrides.customer,
    total: 500,
    amount_paid: paid ? 500 : 0,
    attempt_count: overrides.attempts ?? 1,
    next_payment_attempt: overrides.nextAttempt ?? null,
    total_taxes:
      overrides.taxes === null
        ? null
        : (overrides.taxes ?? []).map((amount) => ({ amount, tax_behavior: 'inclusive' })),
    parent:
      overrides.subscription === null
        ? null
        : {
            type: 'subscription_details',
            subscription_details: {
              subscription: overrides.subscription ?? 'sub_1',
              metadata:
                overrides.subscriptionId === undefined
                  ? {}
                  : { aera_subscription_id: overrides.subscriptionId },
            },
          },
    lines: {
      object: 'list',
      data: lines.map((line, index) => ({
        id: `il_${String(index)}`,
        object: 'line_item',
        period: { start: line.start, end: line.end },
        parent: {
          type: 'subscription_item_details',
          subscription_item_details: { proration: line.proration, subscription_item: 'si_1' },
        },
        pricing: { type: 'price_details', price_details: { price: line.price, product: 'prod_1' } },
      })),
      has_more: false,
      url: '/v1/invoices/in_1/lines',
    },
    confirmation_secret:
      overrides.secret === null
        ? null
        : { client_secret: overrides.secret ?? 'in_1_secret_abc', type: 'payment_intent' },
    payments: {
      object: 'list',
      data: paid
        ? [
            {
              id: 'inpay_0',
              object: 'invoice_payment',
              status: 'canceled',
              payment: { type: 'payment_intent', payment_intent: 'pi_0' },
            },
            {
              id: 'inpay_1',
              object: 'invoice_payment',
              status: 'paid',
              payment: { type: 'payment_intent', payment_intent: 'pi_1' },
            },
          ]
        : (overrides.openPayments ?? []).map((entry, index) => ({
            id: `inpay_open_${String(index)}`,
            object: 'invoice_payment',
            status: 'open',
            created: entry.created,
            payment: { type: 'payment_intent', payment_intent: entry.intent },
          })),
      has_more: false,
      url: '/v1/invoice_payments',
    },
  };
}

/** A succeeded payment intent with its charge and balance transaction expanded. */
export function v1PaymentIntent(overrides: {
  method?: string;
  mandate?: string;
  fee?: number;
}): Record<string, unknown> {
  const method = overrides.method ?? 'twint';
  return {
    id: 'pi_1',
    object: 'payment_intent',
    status: 'succeeded',
    latest_charge: {
      id: 'ch_1',
      object: 'charge',
      amount: 500,
      balance_transaction: {
        id: 'txn_1',
        object: 'balance_transaction',
        amount: 500,
        currency: 'chf',
        exchange_rate: null,
        fee: overrides.fee ?? 45,
      },
      created: 1_765_530_100,
      currency: 'chf',
      payment_method: 'pm_1',
      payment_method_details:
        method === 'twint'
          ? {
              type: 'twint',
              twint: overrides.mandate === undefined ? {} : { mandate: overrides.mandate },
            }
          : { type: method },
      status: 'succeeded',
    },
  };
}

/** The payment intent of an unpaid invoice, as a failed or waiting attempt leaves it. */
export function v1OpenIntent(overrides: {
  id?: string;
  status?: string;
  error?: { code?: string; decline_code?: string } | null;
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 'pi_open',
    object: 'payment_intent',
    status: overrides.status ?? 'requires_payment_method',
    last_payment_error:
      overrides.error === null
        ? null
        : {
            type: 'card_error',
            ...(overrides.error ?? { code: 'card_declined', decline_code: 'insufficient_funds' }),
          },
    latest_charge: null,
  };
}

export function v1Mandate(overrides: {
  status?: string;
  paymentMethodExpanded?: boolean;
}): Record<string, unknown> {
  return {
    id: 'mandate_1',
    object: 'mandate',
    status: overrides.status ?? 'active',
    payment_method:
      overrides.paymentMethodExpanded === true ? { id: 'pm_1', object: 'payment_method' } : 'pm_1',
    payment_method_details: { type: 'twint', twint: {} },
    type: 'multi_use',
  };
}

export function v1Refund(overrides: {
  id?: string;
  amount?: number;
  status?: string | null;
  refundId?: string;
  paymentIntent?: string | null;
  failureReason?: string;
  currency?: string;
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 're_test_1',
    object: 'refund',
    amount: overrides.amount ?? 1000,
    charge: 'ch_test_1',
    created: 1_765_530_000,
    currency: overrides.currency ?? 'chf',
    metadata: overrides.refundId === undefined ? {} : { aera_refund_id: overrides.refundId },
    payment_intent: overrides.paymentIntent === undefined ? 'pi_test_1' : overrides.paymentIntent,
    status: overrides.status === undefined ? 'pending' : overrides.status,
    ...(overrides.failureReason === undefined ? {} : { failure_reason: overrides.failureReason }),
  };
}

/** A balance transaction of a dispute: negative amounts withdraw, positive reinstate. */
export function v1DisputeTransaction(overrides: {
  amount: number;
  fee?: number;
  created?: number;
  currency?: string;
  exchangeRate?: number | null;
}): Record<string, unknown> {
  return {
    id: `txn_${String(overrides.amount)}_${String(overrides.fee ?? 0)}`,
    object: 'balance_transaction',
    amount: overrides.amount,
    created: overrides.created ?? 1_765_600_000,
    currency: overrides.currency ?? 'chf',
    exchange_rate: overrides.exchangeRate ?? null,
    fee: overrides.fee ?? 0,
    net: overrides.amount - (overrides.fee ?? 0),
    reporting_category: overrides.amount < 0 ? 'dispute' : 'dispute_reversal',
    type: 'adjustment',
  };
}

export function v1Dispute(overrides: {
  id?: string;
  amount?: number;
  status?: string;
  reason?: string;
  dueBy?: number | null;
  paymentIntent?: string | null;
  currency?: string;
  transactions?: Record<string, unknown>[];
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 'dp_test_1',
    object: 'dispute',
    amount: overrides.amount ?? 1000,
    balance_transactions: overrides.transactions ?? [],
    charge: 'ch_test_1',
    created: 1_765_590_000,
    currency: overrides.currency ?? 'chf',
    evidence_details: {
      due_by: overrides.dueBy === undefined ? 1_766_800_000 : overrides.dueBy,
      has_evidence: false,
      past_due: false,
      submission_count: 0,
    },
    is_charge_refundable: false,
    livemode: false,
    metadata: {},
    payment_intent: overrides.paymentIntent === undefined ? 'pi_test_1' : overrides.paymentIntent,
    reason: overrides.reason ?? 'fraudulent',
    status: overrides.status ?? 'needs_response',
  };
}

/** An early fraud warning of Radar; `charge` may be given expanded, as `expand[]=charge` returns it. */
export function v1EarlyFraudWarning(overrides: {
  id?: string;
  actionable?: boolean;
  fraudType?: string;
  paymentIntent?: string | null;
  charge?: string | Record<string, unknown>;
}): Record<string, unknown> {
  const warning: Record<string, unknown> = {
    id: overrides.id ?? 'issfr_test_1',
    object: 'radar.early_fraud_warning',
    actionable: overrides.actionable ?? true,
    charge: overrides.charge ?? 'ch_test_1',
    created: 1_765_595_000,
    fraud_type: overrides.fraudType ?? 'made_with_stolen_card',
    livemode: false,
  };
  // Stripe leaves `payment_intent` out where the warning names none.
  if (overrides.paymentIntent !== null) {
    warning.payment_intent = overrides.paymentIntent ?? 'pi_test_1';
  }
  return warning;
}

export function v1TransferReversal(overrides: {
  id?: string;
  amount?: number;
  transfer?: string;
  recoveryId?: string;
}): Record<string, unknown> {
  return {
    id: overrides.id ?? 'trr_test_1',
    object: 'transfer_reversal',
    amount: overrides.amount ?? 500,
    created: 1_765_600_000,
    currency: 'chf',
    metadata:
      overrides.recoveryId === undefined ? {} : { aera_share_recovery_id: overrides.recoveryId },
    transfer: overrides.transfer ?? 'tr_test_1',
  };
}
