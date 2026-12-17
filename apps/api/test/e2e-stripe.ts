import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createBilling, type Method } from './e2e-stripe-billing.js';
import { createReversals, type PaidCharge } from './e2e-stripe-reversals.js';
import {
  createOutbox,
  emptyList,
  expandsOf,
  fieldsUnder,
  id,
  json,
  missing,
  nestedForm,
  part,
  readBody,
  seconds,
  stringsOf,
  stripeError,
  testFee,
  type Call,
  type Reply,
} from './e2e-stripe-kit.js';

/**
 * A local stand-in for Stripe's API, for the browser tests of apps/web: the
 * sandbox at api.stripe.com is not reachable from every test machine, and a
 * browser test must not depend on Stripe's own pages. It keeps recipient
 * accounts in memory and answers the calls the payout flow makes, in the
 * shapes Stripe uses (Accounts v2 as JSON, v1 as form data). Its setup page
 * stands in for Stripe's onboarding: one button marks the account active and
 * sends the browser back to the return URL, as Stripe does; a second one
 * activates it only a few seconds after the way back, as Stripe too may.
 *
 * It keeps checkout sessions too (section 19). The browser tests swap
 * Stripe.js for a small stand-in (apps/web/e2e/support/stripe-js.ts) whose
 * button pays through /e2e/checkout/pay: the session completes and the
 * stand-in sends the signed thin event to the API's webhook, as Stripe does.
 *
 * Memberships (section 20) live in e2e-stripe-billing.ts: customers, prices,
 * subscriptions, invoices, schedules with pauses, and a clock per customer.
 * A checkout in subscription mode is paid here and starts its subscription
 * there. A checkout in setup mode (section 21) saves a payment method there
 * for its customer; its setup intent tells which.
 *
 * Refunds and disputes (section 22) live in e2e-stripe-reversals.ts.
 *
 * Anything else gets Stripe's error shape and a 404, so a test notices a call
 * it does not cover. The adapter itself is tested against recorded requests in
 * packages/payments/test.
 *
 *   E2E_STRIPE_PORT=4466 E2E_STRIPE_KEY=sk_test_… \
 *   E2E_STRIPE_WEBHOOK_URL=http://127.0.0.1:4000/webhooks/stripe \
 *   E2E_STRIPE_WEBHOOK_SECRET=whsec_… tsx test/e2e-stripe.ts
 */
const port = Number(process.env.E2E_STRIPE_PORT ?? '4466');
const secretKey = process.env.E2E_STRIPE_KEY ?? '';
if (!secretKey.startsWith('sk_test_')) {
  throw new Error('E2E_STRIPE_KEY must be a test key (sk_test_…)');
}
const webhookUrl = process.env.E2E_STRIPE_WEBHOOK_URL ?? '';
const webhookSecret = process.env.E2E_STRIPE_WEBHOOK_SECRET ?? '';
if (webhookUrl === '' || !webhookSecret.startsWith('whsec_')) {
  throw new Error('E2E_STRIPE_WEBHOOK_URL and E2E_STRIPE_WEBHOOK_SECRET (whsec_…) are needed');
}
const origin = `http://127.0.0.1:${port}`;

type Interval = 'daily' | 'weekly' | 'monthly' | 'manual';

interface Account {
  readonly id: string;
  readonly created: string;
  readonly email: string;
  readonly displayName: string;
  readonly country: string;
  readonly metadata: Record<string, string>;
  active: boolean;
  interval: Interval;
  weeklyDays: string[];
  monthlyDays: number[];
  /** Closed once its owner deleted their Aera account (F-54); never again open. */
  closed: boolean;
}

interface Link {
  readonly id: string;
  readonly account: string;
  readonly type: 'account_onboarding' | 'account_update' | 'account_dashboard';
  readonly refreshUrl: string;
  readonly returnUrl: string | null;
  used: boolean;
}

interface Session {
  readonly id: string;
  readonly mode: 'payment' | 'subscription' | 'setup';
  readonly clientSecret: string;
  readonly created: number;
  readonly expiresAt: number;
  readonly returnUrl: string;
  readonly amount: number;
  readonly currency: string;
  readonly metadata: Record<string, string>;
  readonly clientReference: string | null;
  readonly email: string | null;
  /** A checkout in subscription mode: what it subscribes to, and the subscription once paid. */
  readonly membership: {
    readonly customer: string;
    readonly price: string;
    readonly metadata: Record<string, string>;
    readonly excludeTwint: boolean;
    /** A promo code's coupon (F-92). */
    readonly coupon: string | null;
    /** A trial code's free days (F-92, point 3). */
    readonly trialDays: number | null;
    subscription: string | null;
  } | null;
  /** A checkout in setup mode: whose method it saves, and its setup intent. */
  readonly setup: {
    readonly customer: string;
    readonly excludeTwint: boolean;
    readonly intent: string;
    succeeded: boolean;
    paymentMethod: string | null;
    mandate: string | null;
  } | null;
  status: 'open' | 'complete' | 'expired';
  paid: boolean;
  payment: {
    readonly intent: string;
    readonly charge: string;
    readonly method: Method;
    readonly at: number;
    readonly fee: number;
  } | null;
}

const accounts = new Map<string, Account>();
const links = new Map<string, Link>();
const sessions = new Map<string, Session>();
/** Replies to writes by idempotency key, as Stripe keeps them for 24 hours. */
const replies = new Map<string, Reply>();
const outbox = createOutbox({ url: webhookUrl, secret: webhookSecret });
const billing = createBilling(outbox);

/** A payment the stand-in took, by its intent or charge: a checkout's or an invoice's. */
function paidCharge(
  of: { readonly intent: string } | { readonly charge: string },
): PaidCharge | null {
  for (const session of sessions.values()) {
    const payment = session.payment;
    if (payment === null || !session.paid) continue;
    if ('intent' in of ? payment.intent !== of.intent : payment.charge !== of.charge) continue;
    return {
      intent: payment.intent,
      charge: payment.charge,
      amount: session.amount,
      currency: session.currency,
    };
  }
  return billing.paidCharge(of);
}

const reversals = createReversals(outbox, paidCharge);

/** A v2 account as Stripe returns it with the recipient configuration and requirements. */
function v2Account(account: Account): Record<string, unknown> {
  const status = account.active ? 'active' : 'pending';
  return {
    id: account.id,
    object: 'v2.core.account',
    applied_configurations: ['recipient'],
    closed: account.closed,
    contact_email: account.email,
    created: account.created,
    dashboard: 'express',
    display_name: account.displayName,
    identity: { country: account.country },
    livemode: false,
    metadata: account.metadata,
    configuration: {
      recipient: {
        applied: true,
        capabilities: {
          stripe_balance: {
            stripe_transfers: { requested: true, status, status_details: [] },
            payouts: { requested: true, status, status_details: [] },
          },
        },
      },
    },
    requirements: {
      // Until the setup page was sent, Stripe still needs the holder's details.
      entries: account.active
        ? []
        : [
            {
              awaiting_action_from: 'user',
              description: 'individual.verification.document',
              errors: [],
              impact: { restricts_capabilities: [] },
              minimum_deadline: { status: 'currently_due' },
              reference: null,
              requested_reasons: [{ code: 'routine_onboarding' }],
            },
          ],
    },
  };
}

function balanceSettings(account: Account): Record<string, unknown> {
  return {
    object: 'balance_settings',
    payments: {
      debit_negative_balances: true,
      payouts: {
        minimum_balance_by_currency: null,
        schedule: {
          interval: account.interval,
          ...(account.interval === 'weekly' ? { weekly_payout_days: account.weeklyDays } : {}),
          ...(account.interval === 'monthly' ? { monthly_payout_days: account.monthlyDays } : {}),
        },
        statement_descriptor: null,
        status: 'enabled',
      },
      settlement_timing: { delay_days: 7 },
    },
  };
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ??
      character,
  );
}

function html(response: ServerResponse, status: number, title: string, body: string): void {
  response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  response.end(
    `<!doctype html><html lang="de"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1">` +
      `<title>${escapeHtml(title)}</title></head>` +
      `<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem">` +
      `<main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
  );
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(303, { location });
  response.end();
}

function createAccount(call: Call): Reply {
  const body = call.json as {
    contact_email?: string;
    display_name?: string;
    identity?: { country?: string };
    metadata?: Record<string, string>;
    configuration?: { recipient?: unknown };
  };
  if (body.configuration?.recipient === undefined || body.identity?.country === undefined) {
    return stripeError(400, 'invalid_request_error', 'A recipient account needs a country');
  }
  const account: Account = {
    id: id('acct'),
    created: new Date().toISOString(),
    email: body.contact_email ?? '',
    displayName: body.display_name ?? '',
    country: body.identity.country,
    metadata: body.metadata ?? {},
    active: false,
    interval: 'daily',
    weeklyDays: [],
    monthlyDays: [],
    closed: false,
  };
  accounts.set(account.id, account);
  return { status: 200, body: v2Account(account) };
}

/**
 * Closes an account, as Stripe does once every configuration is named. The
 * stand-in moves no money on, so an account never holds any that stops it.
 */
function closeAccount(call: Call, accountId: string): Reply {
  const account = accounts.get(accountId);
  if (account === undefined) return missing('account');
  const body = call.json as { applied_configurations?: string[] };
  const named = [...(body.applied_configurations ?? [])].sort().join(',');
  if (named !== 'recipient') {
    return stripeError(400, 'invalid_request_error', 'configs_must_match_to_close');
  }
  account.closed = true;
  return { status: 200, body: v2Account(account) };
}

function createLink(call: Call): Reply {
  const body = call.json as {
    account?: string;
    use_case?: {
      type?: Link['type'];
      account_onboarding?: { refresh_url: string; return_url: string };
      account_update?: { refresh_url: string; return_url: string };
      account_dashboard?: { refresh_url: string };
    };
  };
  const account = accounts.get(body.account ?? '');
  if (account === undefined) return missing('account');
  const type = body.use_case?.type;
  const urls =
    type === 'account_onboarding'
      ? body.use_case?.account_onboarding
      : type === 'account_update'
        ? body.use_case?.account_update
        : type === 'account_dashboard'
          ? { ...body.use_case?.account_dashboard, return_url: null }
          : undefined;
  if (type === undefined || urls?.refresh_url === undefined) {
    return stripeError(400, 'invalid_request_error', 'Unknown use case');
  }
  const link: Link = {
    id: id('acctlink'),
    account: account.id,
    type,
    refreshUrl: urls.refresh_url,
    returnUrl: urls.return_url,
    used: false,
  };
  links.set(link.id, link);
  const created = new Date();
  return {
    status: 200,
    body: {
      object: 'v2.core.account_link',
      account: account.id,
      created: created.toISOString(),
      expires_at: new Date(created.getTime() + 5 * 60_000).toISOString(),
      livemode: false,
      url: `${origin}/${type === 'account_dashboard' ? 'dashboard' : 'setup'}/${link.id}`,
      use_case: body.use_case,
    },
  };
}

function updateBalanceSettings(call: Call): Reply {
  const account = accounts.get(String(call.headers['stripe-account'] ?? ''));
  if (account === undefined) return missing('account');
  const interval = call.form.get('payments[payouts][schedule][interval]');
  if (interval !== 'daily' && interval !== 'weekly' && interval !== 'monthly') {
    return stripeError(400, 'invalid_request_error', 'Unknown payout interval');
  }
  const days = (name: string) =>
    [...call.form.entries()]
      .filter(([key]) => key.startsWith(`payments[payouts][schedule][${name}][`))
      .map(([, value]) => value);
  account.interval = interval;
  account.weeklyDays = days('weekly_payout_days');
  account.monthlyDays = days('monthly_payout_days').map(Number);
  return { status: 200, body: balanceSettings(account) };
}

/** The setup intent of a checkout in setup mode, as Stripe returns it expanded. */
function setupIntentJson(setup: NonNullable<Session['setup']>): Record<string, unknown> {
  return {
    id: setup.intent,
    object: 'setup_intent',
    status: setup.succeeded ? 'succeeded' : 'requires_payment_method',
    customer: setup.customer,
    payment_method: setup.paymentMethod,
    mandate: setup.mandate,
    usage: 'off_session',
    livemode: false,
  };
}

/** A session as Stripe returns it; expanded down to the balance transaction when asked. */
function sessionJson(
  session: Session,
  expanded: boolean,
  expandSetup = false,
): Record<string, unknown> {
  const payment = session.payment;
  const intent =
    payment === null
      ? null
      : expanded
        ? {
            id: payment.intent,
            object: 'payment_intent',
            amount: session.amount,
            currency: session.currency,
            status: 'succeeded',
            metadata: session.metadata,
            latest_charge: {
              id: payment.charge,
              object: 'charge',
              amount: session.amount,
              currency: session.currency,
              created: payment.at,
              status: 'succeeded',
              paid: true,
              payment_method_details: { type: payment.method },
              balance_transaction: {
                id: id('txn'),
                object: 'balance_transaction',
                amount: session.amount,
                currency: session.currency,
                exchange_rate: null,
                fee: payment.fee,
                net: session.amount - payment.fee,
              },
            },
          }
        : payment.intent;
  return {
    id: session.id,
    object: 'checkout.session',
    livemode: false,
    mode: session.mode,
    ui_mode: 'embedded_page',
    status: session.status,
    payment_status:
      session.mode === 'setup' ? 'no_payment_required' : session.paid ? 'paid' : 'unpaid',
    client_secret: session.status === 'open' ? session.clientSecret : null,
    amount_subtotal: session.mode === 'setup' ? null : session.amount,
    amount_total: session.mode === 'setup' ? null : session.amount,
    currency: session.currency,
    client_reference_id: session.clientReference,
    customer_email: session.email,
    metadata: session.metadata,
    created: session.created,
    expires_at: session.expiresAt,
    return_url: session.returnUrl,
    total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
    payment_intent: intent,
    customer: session.membership?.customer ?? session.setup?.customer ?? null,
    subscription: session.membership?.subscription ?? null,
    setup_intent:
      session.setup === null
        ? null
        : expandSetup
          ? setupIntentJson(session.setup)
          : session.setup.intent,
  };
}

const excludesTwint = (form: URLSearchParams) =>
  [...form.entries()].some(
    ([key, value]) => key.startsWith('excluded_payment_method_types[') && value === 'twint',
  );

/**
 * What a checkout sells: a price of its own (payment), a price of Stripe
 * Billing (subscription), or nothing but a saved payment method (setup).
 */
function lineOf(
  form: URLSearchParams,
): Pick<Session, 'mode' | 'amount' | 'currency' | 'membership' | 'setup'> | Reply {
  const mode = form.get('mode');
  if (mode === 'setup') {
    const customer = form.get('customer') ?? '';
    if (!billing.hasCustomer(customer)) return missing('customer');
    const currency = form.get('currency');
    if (currency === null) {
      return stripeError(400, 'invalid_request_error', 'The stand-in needs the setup currency');
    }
    return {
      mode,
      amount: 0,
      currency,
      membership: null,
      setup: {
        customer,
        excludeTwint: excludesTwint(form),
        intent: id('seti'),
        succeeded: false,
        paymentMethod: null,
        mandate: null,
      },
    };
  }
  if (mode === 'subscription') {
    const priceId = form.get('line_items[0][price]') ?? '';
    const price = billing.price(priceId);
    if (price === undefined) return missing('price');
    const customer = form.get('customer') ?? '';
    if (!billing.hasCustomer(customer)) return missing('customer');
    if (form.get('subscription_data[billing_mode][type]') !== 'flexible') {
      return stripeError(400, 'invalid_request_error', 'The stand-in bills in flexible mode only');
    }
    const coupon = form.get('discounts[0][coupon]');
    const percent = coupon === null ? 0 : billing.couponPercent(coupon);
    if (percent === undefined) return missing('coupon');
    if (coupon !== null && form.get('payment_method_collection') !== 'always') {
      return stripeError(400, 'invalid_request_error', 'A discounted checkout collects a method');
    }
    const trial = form.get('subscription_data[trial_period_days]');
    const trialDays = trial === null ? null : Number(trial);
    if (trialDays !== null) {
      if (!Number.isSafeInteger(trialDays) || trialDays < 1) {
        return stripeError(400, 'invalid_request_error', 'Invalid trial_period_days');
      }
      if (
        form.get('payment_method_collection') !== 'always' ||
        form.get('subscription_data[trial_settings][end_behavior][missing_payment_method]') !==
          'cancel'
      ) {
        return stripeError(400, 'invalid_request_error', 'A trial checkout collects a method');
      }
    }
    return {
      mode,
      amount: trialDays !== null ? 0 : price.amount - Math.round((price.amount * percent) / 100),
      currency: price.currency,
      membership: {
        customer,
        price: priceId,
        metadata: stringsOf(part(nestedForm(form), 'subscription_data', 'metadata')),
        excludeTwint: excludesTwint(form),
        coupon,
        trialDays,
        subscription: null,
      },
      setup: null,
    };
  }
  const amount = Number(form.get('line_items[0][price_data][unit_amount]'));
  const quantity = Number(form.get('line_items[0][quantity]') ?? '1');
  const currency = form.get('line_items[0][price_data][currency]');
  if (mode !== 'payment') {
    return stripeError(
      400,
      'invalid_request_error',
      'The stand-in knows payments and subscriptions',
    );
  }
  if (!Number.isSafeInteger(amount) || amount <= 0 || currency === null) {
    return stripeError(400, 'invalid_request_error', 'A line item is needed');
  }
  return { mode, amount: amount * quantity, currency, membership: null, setup: null };
}

function createSession(call: Call): Reply {
  const form = call.form;
  const returnUrl = form.get('return_url');
  const expiresAt = Number(form.get('expires_at'));
  if (form.get('ui_mode') !== 'embedded_page') {
    return stripeError(400, 'invalid_request_error', 'The stand-in knows embedded checkouts only');
  }
  if (returnUrl === null) {
    return stripeError(400, 'invalid_request_error', 'A return URL is needed');
  }
  const line = lineOf(form);
  if ('status' in line) return line;
  const now = seconds(new Date());
  if (!Number.isSafeInteger(expiresAt) || expiresAt < now + 30 * 60 || expiresAt > now + 86_400) {
    return stripeError(400, 'invalid_request_error', 'expires_at must be 30 min to 24 h ahead');
  }
  const sessionId = id('cs_test');
  const session: Session = {
    id: sessionId,
    ...line,
    clientSecret: `${sessionId}_secret_${randomBytes(12).toString('hex')}`,
    created: now,
    expiresAt,
    returnUrl,
    metadata: fieldsUnder(form, 'metadata'),
    clientReference: form.get('client_reference_id'),
    email: form.get('customer_email'),
    status: 'open',
    paid: false,
    payment: null,
  };
  sessions.set(session.id, session);
  return {
    status: 200,
    body: sessionJson(session, false, expandsOf(call).has('setup_intent')),
  };
}

/** Stripe ends an open session at once; one that is no longer open it refuses. */
function expireSession(sessionId: string): Reply {
  const session = sessions.get(sessionId);
  if (session === undefined) return missing('checkout.session');
  if (session.status !== 'open') {
    return stripeError(400, 'invalid_request_error', 'Only an open session can be expired');
  }
  session.status = 'expired';
  outbox.queue('v1.checkout.session.expired', { id: session.id, type: 'checkout.session' });
  return { status: 200, body: sessionJson(session, false) };
}

function retrieveSession(call: Call, sessionId: string): Reply {
  const session = sessions.get(sessionId);
  if (session === undefined) return missing('checkout.session');
  const expands = expandsOf(call);
  return {
    status: 200,
    body: sessionJson(
      session,
      expands.has('payment_intent.latest_charge.balance_transaction'),
      expands.has('setup_intent'),
    ),
  };
}

/** The API calls; the path is without its query. */
function answer(call: Call): Reply {
  const account = /^\/v2\/core\/accounts\/([^/]+)$/.exec(call.path);
  const session = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(call.path);
  const expiring = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(call.path);
  const billed = billing.answer(call);
  if (billed !== null) return billed;
  const reversed = reversals.answer(call);
  if (reversed !== null) return reversed;
  if (call.method === 'POST' && call.path === '/v1/checkout/sessions') return createSession(call);
  if (call.method === 'POST' && expiring !== null) return expireSession(expiring[1] ?? '');
  if (call.method === 'GET' && session !== null) return retrieveSession(call, session[1] ?? '');
  if (call.method === 'POST' && call.path === '/v2/core/accounts') return createAccount(call);
  if (call.method === 'GET' && call.path === '/v2/core/accounts') {
    return {
      status: 200,
      body: {
        data: [...accounts.values()].map(v2Account),
        next_page_url: null,
        previous_page_url: null,
      },
    };
  }
  if (call.method === 'GET' && account !== null) {
    const found = accounts.get(account[1] ?? '');
    return found === undefined ? missing('account') : { status: 200, body: v2Account(found) };
  }
  const closing = /^\/v2\/core\/accounts\/([^/]+)\/close$/.exec(call.path);
  if (call.method === 'POST' && closing !== null) return closeAccount(call, closing[1] ?? '');
  if (call.method === 'POST' && call.path === '/v2/core/account_links') return createLink(call);
  if (call.path === '/v1/balance_settings') {
    if (call.method === 'POST') return updateBalanceSettings(call);
    const found = accounts.get(String(call.headers['stripe-account'] ?? ''));
    return found === undefined ? missing('account') : { status: 200, body: balanceSettings(found) };
  }
  // The stand-in moves no money on from its charges, so there are no transfers or payouts,
  // and a connected account holds nothing.
  if (call.method === 'GET' && call.path === '/v1/balance') {
    const found = accounts.get(String(call.headers['stripe-account'] ?? ''));
    return found === undefined
      ? missing('account')
      : { status: 200, body: { object: 'balance', livemode: false, available: [], pending: [] } };
  }
  if (call.method === 'GET' && call.path === '/v1/transfers') {
    return { status: 200, body: emptyList('/v1/transfers') };
  }
  if (call.method === 'GET' && call.path === '/v1/payouts') {
    return { status: 200, body: emptyList('/v1/payouts') };
  }
  return stripeError(
    404,
    'invalid_request_error',
    `The stand-in does not answer ${call.method} ${call.path}`,
  );
}

async function api(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
  const text = await readBody(request);
  const method = request.method ?? 'GET';
  const send = (reply: Reply) => {
    response.writeHead(reply.status, {
      'content-type': 'application/json',
      'request-id': id('req'),
    });
    response.end(JSON.stringify(reply.body));
  };
  if (request.headers.authorization !== `Bearer ${secretKey}`) {
    send(stripeError(401, 'invalid_request_error', 'Invalid API Key provided'));
    return;
  }
  const isJson = (request.headers['content-type'] ?? '').includes('json');
  const call: Call = {
    method,
    path: url.pathname,
    query: url.searchParams,
    headers: request.headers,
    json: isJson && text !== '' ? (JSON.parse(text) as Record<string, unknown>) : {},
    form: new URLSearchParams(isJson ? '' : text),
  };
  const key = request.headers['idempotency-key'];
  const idempotent = method === 'POST' && typeof key === 'string' ? `${url.pathname} ${key}` : null;
  const kept = idempotent === null ? undefined : replies.get(idempotent);
  if (kept !== undefined) {
    send(kept);
    return;
  }
  const reply = answer(call);
  if (idempotent !== null && reply.status < 500) replies.set(idempotent, reply);
  send(reply);
  // Stripe tells of a change after it answered the call that made it.
  outbox.flush().catch((error: unknown) => {
    process.stderr.write(`stripe stand-in: ${String(error)}\n`);
  });
}

/** How long after the way back «Stripe braucht einen Moment» activates the account. */
const ACTIVATES_LATER_MS = 6000;

/** Stripe's hosted pages, reduced to what a browser test does on them. */
async function pages(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
  const form = new URLSearchParams(await readBody(request));
  const setup = /^\/setup\/([^/]+)$/.exec(url.pathname);
  const dashboard = /^\/dashboard\/([^/]+)$/.exec(url.pathname);
  const link = links.get((setup ?? dashboard)?.[1] ?? '');
  if (link === undefined) {
    html(response, 404, 'Link unbekannt', '<p>Diesen Link gibt es nicht.</p>');
    return;
  }
  const account = accounts.get(link.account);
  if (account === undefined) {
    html(response, 404, 'Konto unbekannt', '<p>Dieses Konto gibt es nicht.</p>');
    return;
  }
  if (dashboard !== null) {
    html(
      response,
      200,
      'Stripe-Übersicht (Testersatz)',
      `<p>Konto ${escapeHtml(account.id)} von ${escapeHtml(account.displayName)}.</p>` +
        `<p>Auszahlungsrhythmus: ${escapeHtml(account.interval)}</p>`,
    );
    return;
  }
  // A link is used once; Stripe sends whoever opens it again to the refresh URL.
  if (link.used || link.returnUrl === null) {
    redirect(response, link.refreshUrl);
    return;
  }
  if (request.method === 'POST') {
    link.used = true;
    if (form.get('stripe') === 'later') {
      // As on the preview (14.12.2026): Stripe takes in the details only
      // seconds after sending the holder back.
      setTimeout(() => {
        account.active = true;
      }, ACTIVATES_LATER_MS);
    } else {
      account.active = true;
    }
    redirect(response, link.returnUrl);
    return;
  }
  html(
    response,
    200,
    'Stripe-Einrichtung (Testersatz)',
    `<p>Konto ${escapeHtml(account.id)} für ${escapeHtml(account.displayName)} ` +
      `(${escapeHtml(account.country.toUpperCase())}).</p>` +
      `<form method="post"><button type="submit">Angaben bestätigen</button></form>` +
      `<form method="post"><input type="hidden" name="stripe" value="later">` +
      `<button type="submit">Stripe braucht einen Moment</button></form>` +
      `<p><a href="${escapeHtml(link.refreshUrl)}">Link ist abgelaufen</a></p>`,
  );
}

/** For the tests: what Stripe knows about a creator's accounts. */
function state(response: ServerResponse, url: URL): void {
  const creator = url.searchParams.get('creator');
  const found = [...accounts.values()]
    .filter((account) => account.metadata.aera_creator_id === creator)
    .map((account) => ({
      id: account.id,
      country: account.country,
      active: account.active,
      interval: account.interval,
      weeklyDays: account.weeklyDays,
      monthlyDays: account.monthlyDays,
      holder: account.metadata.aera_holder ?? null,
      closed: account.closed,
    }));
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(found));
}

/** Sends Stripe's thin event about a session, with what was queued before it. */
async function announce(session: Session, type: string): Promise<void> {
  outbox.queue(`v1.checkout.session.${type}`, { id: session.id, type: 'checkout.session' });
  await outbox.flush();
}

function paidWith(session: Session, method: Method): void {
  session.paid = true;
  session.payment = {
    intent: id('pi'),
    charge: id('ch'),
    method,
    at: seconds(new Date()),
    fee: testFee(session.amount),
  };
}

/**
 * What the tests and the stand-in's Stripe.js do to a checkout:
 * - POST pay {clientSecret, method, outcome}: the fan pays; «pending» stands
 *   for a payment whose money is still on its way, «authenticate» for a card
 *   that asks for 3-D Secure on each later payment. TWINT answers with the
 *   return URL, as Stripe sends the browser back after the app.
 * - POST settle {session}: that money arrives.
 * - POST expire {session}: the session runs out unpaid.
 * - GET sessions?order=…: what Stripe knows about an order's sessions.
 */
async function testCheckout(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<void> {
  const text = await readBody(request);
  const action = url.pathname.slice('/e2e/checkout/'.length);
  if (request.method === 'GET' && action === 'sessions') {
    const order = url.searchParams.get('order');
    json(
      response,
      200,
      [...sessions.values()]
        .filter((session) => session.metadata.aera_order_id === order)
        .map((session) => ({
          id: session.id,
          status: session.status,
          paid: session.paid,
          amount: session.amount,
          currency: session.currency,
          email: session.email,
          method: session.payment?.method ?? null,
        })),
    );
    return;
  }
  if (request.method !== 'POST') {
    json(response, 405, { error: 'POST only' });
    return;
  }
  const body = (text === '' ? {} : JSON.parse(text)) as {
    clientSecret?: string;
    session?: string;
    method?: string;
    outcome?: string;
  };
  const session =
    action === 'pay'
      ? [...sessions.values()].find((candidate) => candidate.clientSecret === body.clientSecret)
      : sessions.get(body.session ?? '');
  if (session === undefined) {
    json(response, 404, { error: 'No such checkout session' });
    return;
  }
  if (action === 'pay') {
    const method: Method = body.method === 'twint' ? 'twint' : 'card';
    if (session.status !== 'open' || session.expiresAt <= seconds(new Date())) {
      json(response, 409, { error: 'The session is not open' });
      return;
    }
    const setup = session.setup;
    if (setup !== null) {
      if (method === 'twint' && setup.excludeTwint) {
        json(response, 409, { error: 'The checkout does not offer TWINT' });
        return;
      }
      if (body.outcome === 'pending') {
        json(response, 409, { error: 'The stand-in saves cards and TWINT only' });
        return;
      }
      const saved = billing.saveMethod(setup.customer, method, body.outcome === 'authenticate');
      setup.succeeded = true;
      setup.paymentMethod = saved.id;
      setup.mandate = saved.mandate;
      session.status = 'complete';
      await announce(session, 'completed');
      json(response, 200, { redirect: method === 'twint' ? session.returnUrl : null });
      return;
    }
    const membership = session.membership;
    if (membership !== null) {
      if (method === 'twint' && membership.excludeTwint) {
        json(response, 409, { error: 'The checkout does not offer TWINT' });
        return;
      }
      if (body.outcome === 'pending') {
        json(response, 409, { error: 'The stand-in pays memberships by card or TWINT' });
        return;
      }
      // Stripe tells of the checkout first, then of the subscription and its invoice.
      session.status = 'complete';
      session.paid = true;
      outbox.queue('v1.checkout.session.completed', { id: session.id, type: 'checkout.session' });
      membership.subscription = billing.subscribeInCheckout({
        customer: membership.customer,
        price: membership.price,
        metadata: membership.metadata,
        method,
        authenticate: body.outcome === 'authenticate',
        coupon: membership.coupon,
        trialDays: membership.trialDays,
      });
      await outbox.flush();
      json(response, 200, { redirect: method === 'twint' ? session.returnUrl : null });
      return;
    }
    session.status = 'complete';
    if (body.outcome === 'pending') {
      session.payment = null;
    } else {
      paidWith(session, method);
    }
    await announce(session, 'completed');
    json(response, 200, { redirect: method === 'twint' ? session.returnUrl : null });
    return;
  }
  if (action === 'settle') {
    if (session.status !== 'complete' || session.paid) {
      json(response, 409, { error: 'Nothing is on its way' });
      return;
    }
    paidWith(session, 'card');
    await announce(session, 'async_payment_succeeded');
    json(response, 200, {});
    return;
  }
  if (action === 'expire') {
    if (session.status !== 'open') {
      json(response, 409, { error: 'The session is not open' });
      return;
    }
    session.status = 'expired';
    await announce(session, 'expired');
    json(response, 200, {});
    return;
  }
  json(response, 404, { error: `Unknown action ${action}` });
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', origin);
  if (url.pathname === '/health') {
    response.end('ok');
    return;
  }
  if (url.pathname === '/e2e/accounts') {
    state(response, url);
    return;
  }
  const isApi = url.pathname.startsWith('/v1/') || url.pathname.startsWith('/v2/');
  const work = url.pathname.startsWith('/e2e/checkout/')
    ? testCheckout(request, response, url)
    : url.pathname.startsWith('/e2e/billing/')
      ? billing.testRoute(request, response, url)
      : url.pathname.startsWith('/e2e/reversals/')
        ? reversals.testRoute(request, response, url)
        : isApi
          ? api(request, response, url)
          : pages(request, response, url);
  work.catch((error: unknown) => {
    process.stderr.write(`stripe stand-in: ${String(error)}\n`);
    if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { type: 'api_error', message: 'stand-in failed' } }));
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`stripe stand-in listening at ${origin}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
  });
}
