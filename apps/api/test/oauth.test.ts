import { generateKeyPairSync, verify } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { ApiConfig, AppleConfig } from '@aera/config';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { authCookies } from '../src/auth/cookies.js';
import {
  appleClient,
  appleClientSecret,
  createOAuthClients,
  googleClient,
  identityFromClaims,
  type OAuthClients,
} from '../src/auth/oauth.js';
import { authConfig, createTestApp, testConfig, type TestApp } from './helpers.js';
import {
  APPLE_CLIENT,
  GOOGLE_CLIENT,
  answerAtProvider,
  startIssuer,
  type TestIssuer,
} from './oidc-issuer.js';
import { as, cookieNames, signIn, type Identity } from './sign-in.js';

/**
 * Sign-in with Apple and Google (PRD F-1) against a local OpenID provider:
 * the same discovery, PKCE, state, nonce, code exchange and signed ID token
 * as at Apple and Google. Real Postgres and Redis.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let issuer: TestIssuer;
let test: TestApp;
let clock: Date;

const web = testConfig().webOrigin;
const unique = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;
const subject = () => `sub-${crypto.randomUUID()}`;

function clients(only: readonly ('google' | 'apple')[] = ['google', 'apple']): OAuthClients {
  const apple: AppleConfig = {
    issuer: issuer.issuer,
    clientId: APPLE_CLIENT.id,
    teamId: 'TEAM123456',
    keyId: 'KEY1234567',
    privateKey: '',
  };
  return {
    ...(only.includes('google')
      ? {
          google: googleClient({
            issuer: issuer.issuer,
            clientId: GOOGLE_CLIENT.id,
            clientSecret: GOOGLE_CLIENT.secret,
          }),
        }
      : {}),
    // The local provider knows a fixed secret; the JWT Apple wants is tested below.
    ...(only.includes('apple')
      ? { apple: appleClient(apple, { now: () => clock, clientSecret: () => APPLE_CLIENT.secret }) }
      : {}),
  };
}

async function app(
  overrides: Partial<ApiConfig> = {},
  options: { oauth?: OAuthClients; logStream?: { write(line: string): void } } = {},
): Promise<TestApp> {
  return createTestApp(overrides, {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
    now: () => clock,
    oauth: options.oauth ?? clients(),
    ...(options.logStream ? { logStream: options.logStream } : {}),
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  issuer = await startIssuer(web);
});

afterAll(async () => {
  await issuer.close();
  await client.$disconnect();
  await testDb.drop();
});

beforeEach(async () => {
  clock = new Date();
  test = await app();
});

afterEach(async () => {
  await test.close();
});

const oauthCookie = () => authCookies(test.config).oauth.name;
const ANONYMOUS_BROWSER: Identity = { name: 'no cookie', cookies: {}, headers: {} };

/** Clicks «Mit Google/Apple anmelden»: the browser's cookie and the provider's address. */
async function start(
  provider: 'google' | 'apple',
  browser?: string,
  on: TestApp = test,
  intent?: 'start' | 'sign_in',
): Promise<{ statusCode: number; location: string; browser: string | undefined }> {
  const response = await on.app.inject({
    method: 'GET',
    url: `/v1/auth/oauth/${provider}?locale=en${intent === undefined ? '' : `&intent=${intent}`}`,
    ...(browser === undefined ? {} : { cookies: { [oauthCookie()]: browser } }),
  });
  return {
    statusCode: response.statusCode,
    location: String(response.headers.location),
    browser: response.cookies.find((cookie) => cookie.name === oauthCookie())?.value ?? browser,
  };
}

/** The path and query of a URL on the web origin, as the API receives it. */
const onWeb = (url: URL) => {
  expect(url.origin).toBe(new URL(web).origin);
  return `${url.pathname}${url.search}`;
};

/** Returns from the provider to the callback, as the browser does. */
async function callback(
  answer: Awaited<ReturnType<typeof answerAtProvider>>,
  identity: Identity,
  on: TestApp = test,
) {
  let url: string;
  if (answer.kind === 'form_post') {
    const posted = await on.app.inject({
      method: 'POST',
      url: onWeb(answer.action),
      headers: {
        origin: issuer.issuer,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: new URLSearchParams(answer.fields).toString(),
    });
    expect(posted.statusCode).toBe(303);
    expect(posted.cookies).toEqual([]);
    url = onWeb(new URL(String(posted.headers.location)));
  } else {
    url = onWeb(answer.url);
  }
  return on.app.inject(as(identity, { method: 'GET', url }));
}

/** Signs in with a provider as `sub` from start to the redirect to the web. */
async function signInWith(
  provider: 'google' | 'apple',
  sub: string,
  options: { identity?: Identity; on?: TestApp; intent?: 'start' | 'sign_in' } = {},
) {
  const on = options.on ?? test;
  const begun = await start(provider, undefined, on, options.intent);
  expect(begun.statusCode).toBe(302);
  const answer = await answerAtProvider(begun.location, { subject: sub });
  const identity = options.identity ?? { name: 'browser', cookies: {}, headers: {} };
  const response = await callback(
    answer,
    {
      ...identity,
      cookies: { ...identity.cookies, [authCookies(on.config).oauth.name]: begun.browser ?? '' },
    },
    on,
  );
  return { response, answer };
}

const redirectOf = (response: { headers: Record<string, unknown> }) =>
  new URL(String(response.headers.location));

/** The browser after the sign-in: its session cookie. */
function sessionOf(response: { cookies: { name: string; value: string }[] }): Identity {
  const name = cookieNames(test).session;
  const value = response.cookies.find((cookie) => cookie.name === name)?.value;
  if (value === undefined) throw new Error('no session cookie');
  return { name: 'signed in', cookies: { [name]: value }, headers: {} };
}

const sessionInfo = async (identity: Identity) =>
  (await test.app.inject(as(identity, { method: 'GET', url: '/v1/auth/session' }))).json();

describe('starting a sign-in', () => {
  it('sends the browser to the provider with PKCE, state and nonce', async () => {
    const begun = await start('google');
    expect(begun.statusCode).toBe(302);
    const target = new URL(begun.location);
    expect(target.origin).toBe(issuer.issuer);
    expect(target.searchParams.get('client_id')).toBe(GOOGLE_CLIENT.id);
    expect(target.searchParams.get('redirect_uri')).toBe(`${web}/v1/auth/oauth/google/callback`);
    expect(target.searchParams.get('scope')).toBe('openid email');
    expect(target.searchParams.get('code_challenge_method')).toBe('S256');
    for (const name of ['state', 'nonce', 'code_challenge']) {
      expect(target.searchParams.get(name)).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    }
    expect(target.searchParams.has('response_mode')).toBe(false);
  });

  it('asks Apple to answer with a form post', async () => {
    const target = new URL((await start('apple')).location);
    expect(target.searchParams.get('response_mode')).toBe('form_post');
    expect(target.searchParams.get('client_id')).toBe(APPLE_CLIENT.id);
  });

  it('binds the sign-in to the browser with an HttpOnly cookie on the OAuth path', async () => {
    const response = await test.app.inject({
      method: 'GET',
      url: '/v1/auth/oauth/google?locale=en',
    });
    const cookie = response.cookies.find((entry) => entry.name === oauthCookie());
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/v1/auth/oauth' });
    expect(cookie?.maxAge).toBe(600);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('keeps the cookie of a browser that already has one', async () => {
    const first = await start('google');
    const second = await start('google', first.browser);
    expect(second.browser).toBe(first.browser);
  });

  it('sends the browser back when the provider is switched off', async () => {
    const other = await app({}, { oauth: clients(['google']) });
    try {
      const begun = await start('apple', undefined, other);
      expect(begun.statusCode).toBe(303);
      expect(begun.location).toBe(`${web}/anmelden?error=provider_unavailable`);
      expect(begun.browser).toBeUndefined();
      const answer = await other.app.inject({
        method: 'GET',
        url: '/v1/auth/oauth/apple/callback?state=x&code=y',
      });
      expect(answer.headers.location).toBe(`${web}/anmelden?error=provider_unavailable`);
    } finally {
      await other.close();
    }
  });

  it('tells the sign-in page which providers are switched on', async () => {
    const both = await test.app.inject({ method: 'GET', url: '/v1/auth/providers' });
    expect(both.json()).toEqual({ apple: true, google: true });
    const other = await app({}, { oauth: clients(['google']) });
    try {
      const one = await other.app.inject({ method: 'GET', url: '/v1/auth/providers' });
      expect(one.json()).toEqual({ apple: false, google: true });
    } finally {
      await other.close();
    }
  });

  it('switches on only the providers that are configured', () => {
    expect(createOAuthClients({ google: null, apple: null }, () => clock)).toEqual({});
    const both = createOAuthClients(
      {
        google: { issuer: issuer.issuer, clientId: 'g', clientSecret: 's' },
        apple: {
          issuer: issuer.issuer,
          clientId: 'a',
          teamId: 't',
          keyId: 'k',
          privateKey: '',
        },
      },
      () => clock,
    );
    expect(both.google?.formPost).toBe(false);
    expect(both.apple?.formPost).toBe(true);
  });

  it('counts starts per address and sends the browser back when there are too many', async () => {
    const other = await app({
      auth: authConfig({ limits: { ...authConfig().limits, requestsPerIpPerHour: 1 } }),
    });
    try {
      expect((await start('google', undefined, other)).statusCode).toBe(302);
      const refused = await start('google', undefined, other);
      expect(refused.statusCode).toBe(303);
      expect(refused.location).toBe(`${web}/anmelden?error=rate_limited`);
    } finally {
      await other.close();
    }
  });

  it('fails when the counter cannot be reached, rather than letting starts through', async () => {
    const other = await createTestApp(
      {},
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
        oauth: clients(),
        limiter: { hit: () => Promise.reject(new Error('counter unreachable')) },
      },
    );
    try {
      expect((await start('google', undefined, other)).statusCode).toBe(500);
    } finally {
      await other.close();
    }
  });

  it('refuses an unknown provider or locale', async () => {
    const unknown = await test.app.inject({
      method: 'GET',
      url: '/v1/auth/oauth/github?locale=en',
    });
    expect(unknown.statusCode).toBe(400);
    const locale = await test.app.inject({ method: 'GET', url: '/v1/auth/oauth/google?locale=fr' });
    expect(locale.statusCode).toBe(400);
  });

  it('answers a start when the provider cannot be reached with an error, and retries later', async () => {
    const down = googleClient({ issuer: 'http://127.0.0.1:1', clientId: 'g', clientSecret: 's' });
    const input = { redirectUri: `${web}/cb`, state: 's', nonce: 'n', codeChallenge: 'c' };
    await expect(down.authorizationUrl(input)).rejects.toThrow();
    // The failed discovery is not kept: the next attempt asks again.
    await expect(down.authorizationUrl(input)).rejects.toThrow();
    const https = googleClient({ issuer: 'https://127.0.0.1:1', clientId: 'g', clientSecret: 's' });
    await expect(https.authorizationUrl(input)).rejects.toThrow();
  });
});

describe('signing in with Google', () => {
  it('creates an account with a confirmed address and signs in', async () => {
    const sub = subject();
    const email = unique('google');
    issuer.accounts.set(sub, { email, emailVerified: true });
    const { response } = await signInWith('google', sub);
    expect(response.statusCode).toBe(303);
    expect(redirectOf(response).href).toBe(`${web}/anmelden/weiter?neu=1`);
    expect(response.headers['cache-control']).toBe('no-store');

    const session = await sessionInfo(sessionOf(response));
    expect(session).toMatchObject({
      signedIn: true,
      user: { email, locale: 'en', platformRole: null },
      session: { method: 'google', secondFactor: 'not_set_up' },
    });
  });

  it('signs the same provider account in again without creating another', async () => {
    const sub = subject();
    issuer.accounts.set(sub, { email: unique('again'), emailVerified: true });
    const first = await signInWith('google', sub);
    const firstUser = (await sessionInfo(sessionOf(first.response))).user.id;
    // The provider's address may change; the subject stays.
    issuer.accounts.set(sub, { email: unique('changed'), emailVerified: true });
    const second = await signInWith('google', sub);
    expect(redirectOf(second.response).href).toBe(`${web}/anmelden/weiter`);
    expect((await sessionInfo(sessionOf(second.response))).user.id).toBe(firstUser);
    // From «/anmelden»: the web may lead a fan into the library (F-50).
    const third = await signInWith('google', sub, { intent: 'sign_in' });
    expect(redirectOf(third.response).href).toBe(`${web}/anmelden/weiter?ziel=bibliothek`);
  });

  it('joins an existing account by its confirmed address and records it', async () => {
    const email = unique('linked');
    const existing = await signIn(test, email);
    const before = await sessionInfo(existing);
    const sub = subject();
    issuer.accounts.set(sub, { email: email.toUpperCase(), emailVerified: true });

    const { response } = await signInWith('google', sub);
    expect(redirectOf(response).href).toBe(`${web}/anmelden/weiter`);
    expect((await sessionInfo(sessionOf(response))).user.id).toBe(before.user.id);
    const audit = await client.auditLog.findMany({
      where: { action: 'account.oauth_linked', targetId: before.user.id },
    });
    expect(audit).toHaveLength(1);
  });

  it('does not join an account by an address the provider has not confirmed', async () => {
    const email = unique('unverified');
    await signIn(test, email);
    const sub = subject();
    issuer.accounts.set(sub, { email, emailVerified: false });
    const { response } = await signInWith('google', sub);
    expect(redirectOf(response).href).toBe(`${web}/anmelden?error=email_unverified`);
    expect(
      response.cookies.find((cookie) => cookie.name === cookieNames(test).session),
    ).toBeUndefined();
    expect(await client.oAuthIdentity.count({ where: { subject: sub } })).toBe(0);
  });

  it('needs an address for a new account', async () => {
    const sub = subject();
    issuer.accounts.set(sub, {});
    const { response } = await signInWith('google', sub);
    expect(redirectOf(response).href).toBe(`${web}/anmelden?error=email_missing`);
  });

  it('ends the session the browser held before', async () => {
    const before = await signIn(test, unique('before'));
    const sub = subject();
    issuer.accounts.set(sub, { email: unique('after'), emailVerified: true });
    const { response } = await signInWith('google', sub, { identity: before });
    expect(response.statusCode).toBe(303);
    expect((await sessionInfo(before)).signedIn).toBe(false);
  });

  it('does not count as a second factor', async () => {
    const sub = subject();
    issuer.accounts.set(sub, { email: unique('admin'), emailVerified: true });
    const first = await signInWith('google', sub);
    const id = (await sessionInfo(sessionOf(first.response))).user.id;
    await client.user.update({ where: { id }, data: { platformRole: 'admin' } });
    const second = await signInWith('google', sub);
    expect((await sessionInfo(sessionOf(second.response))).session.secondFactor).toBe(
      'setup_required',
    );
  });
});

describe('signing in with Apple', () => {
  it('takes the form post, turns it into a GET and signs in', async () => {
    const sub = subject();
    const email = unique('apple');
    issuer.accounts.set(sub, { email, emailVerified: 'true' });
    const { response, answer } = await signInWith('apple', sub);
    expect(answer.kind).toBe('form_post');
    expect(redirectOf(response).href).toBe(`${web}/anmelden/weiter?neu=1`);
    const session = await sessionInfo(sessionOf(response));
    expect(session).toMatchObject({ user: { email }, session: { method: 'apple' } });
  });

  it('passes only the answer on, and reads no session from the form post', async () => {
    const signedIn = await signIn(test, unique('post'));
    // Without the CSRF token: this route checks none, because it changes nothing.
    const posted = await test.app.inject(
      as(
        { ...signedIn, headers: {} },
        {
          method: 'POST',
          url: '/v1/auth/oauth/apple/callback',
          headers: {
            origin: 'https://appleid.apple.com',
            'sec-fetch-site': 'cross-site',
            'content-type': 'application/x-www-form-urlencoded',
          },
          payload: 'code=c1&state=s1&iss=https%3A%2F%2Fappleid.apple.com&user=%7B%7D&id_token=t',
        },
      ),
    );
    expect(posted.statusCode).toBe(303);
    const target = redirectOf(posted);
    expect(target.pathname).toBe('/v1/auth/oauth/apple/callback');
    expect([...target.searchParams.keys()]).toEqual(['code', 'state', 'iss']);
    // The session was neither read nor ended.
    expect((await sessionInfo(signedIn)).signedIn).toBe(true);
  });

  it('still refuses cross-site posts and form bodies everywhere else', async () => {
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      headers: { origin: 'https://appleid.apple.com' },
      payload: { email: unique('x'), locale: 'en' },
    });
    expect(response.json().error.code).toBe('origin_not_allowed');
    const form = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'email=a%40example.test&locale=en',
    });
    expect(form.statusCode).toBe(415);
  });
});

describe('answers that sign nobody in', () => {
  it('sends a cancelled sign-in back to the sign-in page', async () => {
    const begun = await start('google');
    const answer = await answerAtProvider(begun.location, { subject: subject(), cancel: true });
    const response = await callback(answer, {
      name: 'browser',
      cookies: { [oauthCookie()]: begun.browser ?? '' },
      headers: {},
    });
    expect(redirectOf(response).href).toBe(`${web}/anmelden?error=oauth_cancelled`);
  });

  it('refuses an answer in another browser (login CSRF)', async () => {
    const sub = subject();
    issuer.accounts.set(sub, { email: unique('csrf'), emailVerified: true });
    const begun = await start('google');
    const answer = await answerAtProvider(begun.location, { subject: sub });
    const other = await start('google');
    const response = await callback(answer, {
      name: 'victim',
      cookies: { [oauthCookie()]: other.browser ?? '' },
      headers: {},
    });
    expect(redirectOf(response).href).toBe(`${web}/anmelden?error=oauth_other_browser`);
    const none = await callback(answer, ANONYMOUS_BROWSER);
    // The answer was used up by the first attempt.
    expect(redirectOf(none).href).toBe(`${web}/anmelden?error=oauth_expired`);
  });

  it('refuses an answer without the browser cookie', async () => {
    const begun = await start('google');
    const answer = await answerAtProvider(begun.location, { subject: subject() });
    const response = await callback(answer, ANONYMOUS_BROWSER);
    expect(redirectOf(response).href).toBe(`${web}/anmelden?error=oauth_other_browser`);
  });

  it('uses an answer once', async () => {
    const sub = subject();
    issuer.accounts.set(sub, { email: unique('once'), emailVerified: true });
    const begun = await start('google');
    const answer = await answerAtProvider(begun.location, { subject: sub });
    const browser = {
      name: 'browser',
      cookies: { [oauthCookie()]: begun.browser ?? '' },
      headers: {},
    };
    expect(redirectOf(await callback(answer, browser)).pathname).toBe('/anmelden/weiter');
    expect(redirectOf(await callback(answer, browser)).href).toBe(
      `${web}/anmelden?error=oauth_expired`,
    );
  });

  it('refuses an answer without state, or for the other provider', async () => {
    const missing = await test.app.inject({
      method: 'GET',
      url: '/v1/auth/oauth/google/callback?code=x',
    });
    expect(redirectOf(missing).href).toBe(`${web}/anmelden?error=oauth_expired`);

    const begun = await start('google');
    const state = new URL(begun.location).searchParams.get('state') ?? '';
    const crossed = await test.app.inject({
      method: 'GET',
      url: `/v1/auth/oauth/apple/callback?code=x&state=${state}`,
      cookies: { [oauthCookie()]: begun.browser ?? '' },
    });
    expect(redirectOf(crossed).href).toBe(`${web}/anmelden?error=oauth_expired`);
  });

  it('refuses a code the provider does not accept, and logs no code', async () => {
    const lines: string[] = [];
    const logged = await app(
      { logLevel: 'info' },
      { logStream: { write: (line) => void lines.push(line) } },
    );
    try {
      const sub = subject();
      issuer.accounts.set(sub, { email: unique('forged'), emailVerified: true });
      const begun = await start('google', undefined, logged);
      const answer = await answerAtProvider(begun.location, { subject: sub });
      if (answer.kind !== 'redirect') throw new Error('expected a redirect');
      const code = answer.url.searchParams.get('code') ?? '';
      answer.url.searchParams.set('code', 'forged-code');
      const response = await logged.app.inject({
        method: 'GET',
        url: onWeb(answer.url),
        cookies: { [authCookies(logged.config).oauth.name]: begun.browser ?? '' },
      });
      expect(redirectOf(response).href).toBe(`${web}/anmelden?error=oauth_failed`);
      const log = lines.join('');
      expect(log).toContain('oauth exchange failed');
      expect(log).toContain('"url":"/v1/auth/oauth/google/callback"');
      expect(log).not.toContain('forged-code');
      expect(log).not.toContain(code);
    } finally {
      await logged.close();
    }
  });
});

describe('the ID token', () => {
  const token = (claims: Record<string, unknown>) => ({
    iss: issuer.issuer,
    aud: GOOGLE_CLIENT.id,
    iat: 0,
    exp: 0,
    sub: 's',
    ...claims,
  });

  it('reads the subject and a confirmed address', () => {
    expect(identityFromClaims(token({ email: 'a@example.test', email_verified: true }))).toEqual({
      subject: 's',
      email: 'a@example.test',
      emailVerified: true,
    });
    // Apple sends the confirmation as a string.
    expect(identityFromClaims(token({ email: 'a@example.test', email_verified: 'true' }))).toEqual({
      subject: 's',
      email: 'a@example.test',
      emailVerified: true,
    });
    expect(identityFromClaims(token({ email: '', email_verified: 'false' }))).toEqual({
      subject: 's',
      email: null,
      emailVerified: false,
    });
    expect(() => identityFromClaims(undefined)).toThrow('no ID token');
  });
});

describe("Apple's client secret", () => {
  it('is a JWT signed with the team key (ES256) for five minutes', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const apple: AppleConfig = {
      issuer: 'https://appleid.apple.com',
      clientId: 'ch.aera.signin',
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    };
    const at = new Date('2026-12-11T09:00:00.000Z');
    const jwt = appleClientSecret(apple, at);
    const [header = '', payload = '', signature = ''] = jwt.split('.');
    const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());
    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
    const issuedAt = at.getTime() / 1000;
    expect(decode(payload)).toEqual({
      iss: 'TEAM123456',
      iat: issuedAt,
      exp: issuedAt + 300,
      aud: 'https://appleid.apple.com',
      sub: 'ch.aera.signin',
    });
    const valid = verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
    expect(valid).toBe(true);
  });
});
