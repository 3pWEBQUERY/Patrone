import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

/**
 * A local stand-in for Stripe's API, for the browser tests of apps/web: the
 * sandbox at api.stripe.com is not reachable from every test machine, and a
 * browser test must not depend on Stripe's own pages. It keeps recipient
 * accounts in memory and answers the calls the payout flow makes, in the
 * shapes Stripe uses (Accounts v2 as JSON, v1 as form data). Its setup page
 * stands in for Stripe's onboarding: one button marks the account active and
 * sends the browser back to the return URL, as Stripe does.
 *
 * Anything else gets Stripe's error shape and a 404, so a test notices a call
 * it does not cover. The adapter itself is tested against recorded requests in
 * packages/payments/test.
 *
 *   E2E_STRIPE_PORT=4466 E2E_STRIPE_KEY=sk_test_… tsx test/e2e-stripe.ts
 */
const port = Number(process.env.E2E_STRIPE_PORT ?? '4466');
const secretKey = process.env.E2E_STRIPE_KEY ?? '';
if (!secretKey.startsWith('sk_test_')) {
  throw new Error('E2E_STRIPE_KEY must be a test key (sk_test_…)');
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
}

interface Link {
  readonly id: string;
  readonly account: string;
  readonly type: 'account_onboarding' | 'account_update' | 'account_dashboard';
  readonly refreshUrl: string;
  readonly returnUrl: string | null;
  used: boolean;
}

const accounts = new Map<string, Account>();
const links = new Map<string, Link>();
/** Replies to writes by idempotency key, as Stripe keeps them for 24 hours. */
const replies = new Map<string, { status: number; body: unknown }>();

const id = (prefix: string) => `${prefix}_e2e${randomBytes(8).toString('hex')}`;

/** A v2 account as Stripe returns it with the recipient configuration and requirements. */
function v2Account(account: Account): Record<string, unknown> {
  const status = account.active ? 'active' : 'pending';
  return {
    id: account.id,
    object: 'v2.core.account',
    applied_configurations: ['recipient'],
    closed: false,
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

const emptyList = (url: string) => ({ object: 'list', data: [], has_more: false, url });

function stripeError(status: number, type: string, message: string, code?: string) {
  return { status, body: { error: { type, message, ...(code === undefined ? {} : { code }) } } };
}

const missing = (what: string) =>
  stripeError(404, 'invalid_request_error', `No such ${what}`, 'resource_missing');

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

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingMessage['headers'];
  readonly json: Record<string, unknown>;
  readonly form: URLSearchParams;
}

type Reply = { status: number; body: unknown };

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
  };
  accounts.set(account.id, account);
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

/** The API calls; the path is without its query. */
function answer(call: Call): Reply {
  const account = /^\/v2\/core\/accounts\/([^/]+)$/.exec(call.path);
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
  if (call.method === 'POST' && call.path === '/v2/core/account_links') return createLink(call);
  if (call.path === '/v1/balance_settings') {
    if (call.method === 'POST') return updateBalanceSettings(call);
    const found = accounts.get(String(call.headers['stripe-account'] ?? ''));
    return found === undefined ? missing('account') : { status: 200, body: balanceSettings(found) };
  }
  // No charges run through the stand-in, so there are no transfers or payouts.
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
}

/** Stripe's hosted pages, reduced to what a browser test does on them. */
async function pages(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
  await readBody(request);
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
    account.active = true;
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
    }));
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(found));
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
  const work = isApi ? api(request, response, url) : pages(request, response, url);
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
