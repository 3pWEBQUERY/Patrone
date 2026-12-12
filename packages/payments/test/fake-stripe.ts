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
  deadline?: string;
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
        : { summary: { minimum_deadline: { status: 'currently_due', time: overrides.deadline } } }),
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
    mode: 'payment',
    payment_intent: intent,
    payment_status: overrides.paymentStatus ?? (paid === undefined ? 'unpaid' : 'paid'),
    status,
    total_details:
      overrides.tax === null
        ? null
        : { amount_discount: 0, amount_shipping: 0, amount_tax: overrides.tax ?? 0 },
    ui_mode: 'embedded_page',
  };
}
