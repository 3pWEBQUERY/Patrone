import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { authCookies } from '../src/auth/cookies.js';
import { hashToken, newToken } from '../src/auth/tokens.js';
import type { ApiConfig } from '@aera/config';
import { authConfig, createTestApp, unreachableRedis, type TestApp } from './helpers.js';
import {
  ANONYMOUS,
  as,
  cookieNames,
  lastMailTo,
  requestLink,
  signIn,
  tokenOf,
  type Identity,
} from './sign-in.js';

/**
 * Sign-in with an e-mail link, sessions, CSRF and the sign-in limits
 * (PRD F-1 and section 12) against the real Postgres and Redis.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock: Date;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const unique = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;

async function app(overrides: Partial<ApiConfig> = {}): Promise<TestApp> {
  return createTestApp(overrides, {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
    now: () => clock,
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

beforeEach(async () => {
  clock = new Date('2026-12-11T09:00:00.000Z');
  test = await app();
});

afterEach(async () => {
  await test.close();
});

const session = (identity: Identity) =>
  test.app.inject(as(identity, { method: 'GET', url: '/v1/auth/session' }));

function setCookie(response: { cookies: { name: string }[] }, name: string) {
  return response.cookies.find((cookie) => cookie.name === name) as
    | {
        name: string;
        value: string;
        httpOnly?: boolean;
        secure?: boolean;
        sameSite?: string;
        path?: string;
        domain?: string;
        maxAge?: number;
        expires?: Date;
      }
    | undefined;
}

describe('asking for a sign-in link', () => {
  it('marks a link asked for on «/anmelden» for the library (F-50)', async () => {
    const email = unique('fan');
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email, locale: 'de-CH', intent: 'sign_in' },
    });
    expect(response.statusCode).toBe(202);
    const hash = new URLSearchParams(new URL(lastMailTo(test, email).url).hash.slice(1));
    expect(hash.get('ziel')).toBe('bibliothek');
    expect(hash.get('token')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const odd = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email, locale: 'de-CH', intent: 'elsewhere' },
    });
    expect(odd.statusCode).toBe(400);
  });

  it('sends a link to the address and binds it to this browser', async () => {
    const email = unique('lea');
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email, locale: 'en' },
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ validMinutes: test.config.auth.signInLinkTtlMinutes });
    expect(response.headers['cache-control']).toBe('no-store');

    const mail = lastMailTo(test, email);
    expect(mail).toMatchObject({ kind: 'sign_in_link', to: email, locale: 'en' });
    expect(mail.validMinutes).toBe(test.config.auth.signInLinkTtlMinutes);
    expect(mail.url.startsWith(`${test.config.webOrigin}/anmelden/link#token=`)).toBe(true);

    // From «/start» the link leads on to the onboarding, without a target.
    expect(new URL(mail.url).hash).not.toContain('ziel');

    const cookie = setCookie(response, cookieNames(test).link);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/v1/auth/link' });
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Only hashes are stored, and the account does not exist before the link is used.
    const stored = await client.signInLink.findFirstOrThrow({ where: { email } });
    expect(Buffer.from(stored.tokenHash)).toEqual(Buffer.from(hashToken(tokenOf(mail))));
    expect(Buffer.from(stored.browserHash)).toEqual(Buffer.from(hashToken(cookie?.value ?? '')));
    expect(stored.expiresAt.getTime() - clock.getTime()).toBe(
      test.config.auth.signInLinkTtlMinutes * MINUTE,
    );
    expect(await client.user.count({ where: { email } })).toBe(0);
  });

  it('writes the address in lower case without spaces', async () => {
    const email = unique('Noah').toUpperCase();
    await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email: `  ${email} `, locale: 'de-CH' },
    });
    expect(lastMailTo(test, email.toLowerCase()).to).toBe(email.toLowerCase());
  });

  it('refuses what the form of the template refuses, and sends nothing', async () => {
    for (const email of ['', 'lea', 'lea@beispiel', 'lea@beispiel.c', 'le a@beispiel.ch']) {
      const response = await test.app.inject({
        method: 'POST',
        url: '/v1/auth/link',
        payload: { email, locale: 'de-CH' },
      });
      expect(response.statusCode, email).toBe(400);
      expect(response.json().error.code).toBe('validation_failed');
    }
    const unknownLocale = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email: unique('lea'), locale: 'fr' },
    });
    expect(unknownLocale.statusCode).toBe(400);
    expect(test.emails.sent).toEqual([]);
  });

  it('answers alike whether an account exists or not', async () => {
    const known = await signIn(test, unique('bekannt'));
    const answers = await Promise.all(
      [known.name, unique('unbekannt')].map((email) =>
        test.app.inject({
          method: 'POST',
          url: '/v1/auth/link',
          payload: { email, locale: 'de-CH' },
        }),
      ),
    );
    expect(answers.map((answer) => answer.statusCode)).toEqual([202, 202]);
    expect(answers[0]?.body).toBe(answers[1]?.body);
  });

  it('keeps the browser’s link cookie when it asks again', async () => {
    const email = unique('lea');
    const first = await requestLink(test, email);
    const second = await requestLink(test, email, { nonce: first.nonce });
    expect(second.nonce).toBe(first.nonce);
    expect(second.token).not.toBe(first.token);
  });

  it('limits the links per address, also across browsers', async () => {
    test = await (async () => {
      await test.close();
      return app({
        auth: authConfig({ limits: { ...authConfig().limits, linksPerAddressPerHour: 2 } }),
      });
    })();
    const email = unique('lea');
    await requestLink(test, email);
    await requestLink(test, email, { remoteAddress: '192.0.2.10' });
    const third = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email, locale: 'de-CH' },
    });
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('rate_limited');
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(third.headers['retry-after'])).toBeLessThanOrEqual(3600);
    expect(test.emails.sent.filter((mail) => mail.to === email)).toHaveLength(2);
    // Another address is not affected.
    expect((await requestLink(test, unique('noah'))).statusCode).toBe(202);
  });

  it('limits sign-in requests per IP address', async () => {
    await test.close();
    test = await app({
      auth: authConfig({ limits: { ...authConfig().limits, requestsPerIpPerHour: 3 } }),
    });
    const ip = '198.51.100.7';
    for (let i = 0; i < 3; i += 1) await requestLink(test, unique('lea'), { remoteAddress: ip });
    const blocked = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      remoteAddress: ip,
      payload: { token: newToken() },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    // Another address still gets through.
    expect(
      (await requestLink(test, unique('lea'), { remoteAddress: '198.51.100.8' })).statusCode,
    ).toBe(202);
  });

  it('refuses to count blindly: without Redis no link goes out', async () => {
    await test.close();
    const offline = unreachableRedis();
    test = await createTestApp(
      {},
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
        now: () => clock,
        limiter: (await import('../src/auth/limiter.js')).createLimiter(offline, 'aera:test:'),
      },
    );
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      payload: { email: unique('lea'), locale: 'de-CH' },
    });
    expect(response.statusCode).toBe(500);
    expect(test.emails.sent).toEqual([]);
    offline.disconnect();
  });
});

describe('signing in with the link', () => {
  it('creates the account on first use and signs the browser in', async () => {
    const email = unique('lea');
    const { nonce, token } = await requestLink(test, email);
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      cookies: { [cookieNames(test).link]: nonce },
      headers: { 'user-agent': 'Testbrowser/1.0' },
      payload: { token },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({ status: 'signed_in', created: true, secondFactor: 'not_set_up' });
    expect(response.headers['cache-control']).toBe('no-store');

    const cookie = setCookie(response, cookieNames(test).session);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      domain: test.config.domain,
      maxAge: test.config.auth.sessionMaxAgeDays * 24 * 60 * 60,
    });
    // The local origin is plain http; on https the cookie is Secure (see below).
    expect(cookie?.secure).toBeUndefined();

    const user = await client.user.findUniqueOrThrow({ where: { email } });
    const stored = await client.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(Buffer.from(stored.tokenHash)).toEqual(Buffer.from(hashToken(cookie?.value ?? '')));
    expect(stored).toMatchObject({ method: 'email_link', userAgent: 'Testbrowser/1.0' });
    expect(stored.expiresAt.getTime() - clock.getTime()).toBe(
      test.config.auth.sessionMaxAgeDays * DAY,
    );

    const me = await session({
      name: email,
      cookies: { [cookieNames(test).session]: cookie?.value ?? '' },
      headers: {},
    });
    expect(me.json()).toEqual({
      signedIn: true,
      user: { id: user.id, email, locale: 'de-CH', platformRole: null },
      session: { method: 'email_link', secondFactor: 'not_set_up' },
      factors: { passkeys: 0, authenticatorApp: false },
      csrfToken: body.csrfToken,
    });
  });

  it('signs an existing account in without creating another', async () => {
    const email = unique('lea');
    expect((await signIn(test, email)).created).toBe(true);
    expect((await signIn(test, email)).created).toBe(false);
    expect(await client.user.count({ where: { email } })).toBe(1);
  });

  it('works only once', async () => {
    const email = unique('lea');
    const { nonce, token } = await requestLink(test, email);
    const verify = () =>
      test.app.inject({
        method: 'POST',
        url: '/v1/auth/link/verify',
        cookies: { [cookieNames(test).link]: nonce },
        payload: { token },
      });
    expect((await verify()).statusCode).toBe(200);
    const again = await verify();
    expect(again.statusCode).toBe(410);
    expect(again.json().error.code).toBe('link_used');
    expect(setCookie(again, cookieNames(test).session)).toBeUndefined();
  });

  it('expires after its lifetime', async () => {
    const { nonce, token } = await requestLink(test, unique('lea'));
    advance(test.config.auth.signInLinkTtlMinutes * MINUTE);
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      cookies: { [cookieNames(test).link]: nonce },
      payload: { token },
    });
    expect(response.statusCode).toBe(410);
    expect(response.json().error.code).toBe('link_expired');
  });

  it('refuses forged and malformed tokens', async () => {
    const { nonce, token } = await requestLink(test, unique('lea'));
    const changed = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    for (const attempt of [newToken(), changed, 'kurz', `${token}x`, '']) {
      const response = await test.app.inject({
        method: 'POST',
        url: '/v1/auth/link/verify',
        cookies: { [cookieNames(test).link]: nonce },
        payload: { token: attempt },
      });
      expect(response.statusCode, attempt).toBe(400);
      expect(response.json().error.code).toBe('link_invalid');
    }
  });

  it('asks first in another browser, and stays usable in the right one (F-33)', async () => {
    const email = unique('lea');
    const { nonce, token } = await requestLink(test, email);
    for (const cookies of [{}, { [cookieNames(test).link]: newToken() }]) {
      const response = await test.app.inject({
        method: 'POST',
        url: '/v1/auth/link/verify',
        cookies,
        payload: { token },
      });
      // Nothing happened yet: the page asks «Als … anmelden?».
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'confirm', email });
      expect(response.cookies.some((cookie) => cookie.name === cookieNames(test).session)).toBe(
        false,
      );
    }
    const right = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      cookies: { [cookieNames(test).link]: nonce },
      payload: { token },
    });
    expect(right.statusCode).toBe(200);
    expect(right.json()).toMatchObject({ status: 'signed_in' });
  });

  it('signs in in another browser once the person confirms, and only once (F-33)', async () => {
    const email = unique('mia');
    const { token } = await requestLink(test, email);
    const confirmed = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      payload: { token, confirm: true },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({ status: 'signed_in', created: true });
    expect(confirmed.cookies.some((cookie) => cookie.name === cookieNames(test).session)).toBe(
      true,
    );
    const again = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      payload: { token, confirm: true },
    });
    expect(again.statusCode).toBe(410);
    expect(again.json().error.code).toBe('link_used');
    // A wrong token reveals no address, confirmed or not.
    const forged = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      payload: { token: newToken(), confirm: true },
    });
    expect(forged.statusCode).toBe(400);
    expect(forged.body).not.toContain(email);
  });

  it('ends the session the browser held before', async () => {
    const before = await signIn(test, unique('alt'));
    const { nonce, token } = await requestLink(test, unique('neu'));
    const response = await test.app.inject(
      as(before, {
        method: 'POST',
        url: '/v1/auth/link/verify',
        cookies: { [cookieNames(test).link]: nonce },
        payload: { token },
      }),
    );
    expect(response.statusCode).toBe(200);
    expect((await session(before)).json()).toEqual({ signedIn: false });
  });

  it('replaces a stale cookie with exactly one new session cookie', async () => {
    const { nonce, token } = await requestLink(test, unique('lea'));
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link/verify',
      cookies: { [cookieNames(test).link]: nonce, [cookieNames(test).session]: newToken() },
      payload: { token },
    });
    expect(response.statusCode).toBe(200);
    const sessionCookies = response.cookies.filter(
      (cookie) => cookie.name === cookieNames(test).session,
    );
    expect(sessionCookies).toHaveLength(1);
    expect(sessionCookies[0]?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('asks for the second factor when the account has one', async () => {
    const email = unique('lea');
    const first = await signIn(test, email);
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    await db.accounts.startTotp(user.id, new Uint8Array(40).fill(1), clock);
    await db.accounts.confirmTotp(user.id, 1n, clock);
    // The session that set up the factor is not affected here; a new sign-in is.
    expect(first.secondFactor).toBe('not_set_up');
    const second = await signIn(test, email);
    expect(second.secondFactor).toBe('pending');
    expect((await session(second)).json().session.secondFactor).toBe('pending');
  });

  it.each(['admin', 'moderator'] as const)(
    'requires a factor of an %s from the first sign-in',
    async (platformRole) => {
      const email = unique(platformRole);
      await client.user.create({ data: { email, platformRole } });
      const admin = await signIn(test, email);
      expect(admin.secondFactor).toBe('setup_required');
      const response = await test.app.inject(
        as(admin, { method: 'GET', url: '/v1/auth/sessions' }),
      );
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('second_factor_setup_required');
    },
  );
});

describe('the sign-in a route asks for', () => {
  const LEVELS = ['public', 'pending_ok', 'signed_in', 'second_factor'] as const;

  async function withLevelRoutes(): Promise<void> {
    for (const level of LEVELS) {
      test.app.get(
        `/v1/test/${level}`,
        { config: { tenancy: { kind: 'none', reason: 'Route of this test only' }, auth: level } },
        async (request) => ({ secondFactor: request.viewer?.secondFactor ?? null }),
      );
    }
  }

  async function statuses(identity: Identity): Promise<Record<string, number | string>> {
    const result: Record<string, number | string> = {};
    for (const level of LEVELS) {
      const response = await test.app.inject(
        as(identity, { method: 'GET', url: `/v1/test/${level}` }),
      );
      result[level] =
        response.statusCode === 200 ? 200 : `${response.statusCode} ${response.json().error.code}`;
    }
    return result;
  }

  async function sessionIdOf(identity: Identity): Promise<string> {
    const token = identity.cookies[cookieNames(test).session] ?? '';
    const row = await client.session.findUniqueOrThrow({
      where: { tokenHash: new Uint8Array(hashToken(token)) },
    });
    return row.id;
  }

  it('lets each second-factor state through exactly where it may go', async () => {
    await withLevelRoutes();

    expect(await statuses(ANONYMOUS)).toEqual({
      public: 200,
      pending_ok: '401 unauthenticated',
      signed_in: '401 unauthenticated',
      second_factor: '401 unauthenticated',
    });

    const plain = await signIn(test, unique('ohne-faktor'));
    expect(await statuses(plain)).toEqual({
      public: 200,
      pending_ok: 200,
      signed_in: 200,
      second_factor: '403 second_factor_setup_required',
    });

    const email = unique('mit-faktor');
    await signIn(test, email);
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    await db.accounts.startTotp(user.id, new Uint8Array(40).fill(2), clock);
    await db.accounts.confirmTotp(user.id, 1n, clock);
    const pending = await signIn(test, email);
    expect(await statuses(pending)).toEqual({
      public: 200,
      pending_ok: 200,
      signed_in: '403 second_factor_required',
      second_factor: '403 second_factor_required',
    });

    await db.accounts.confirmSecondFactor(await sessionIdOf(pending), clock);
    expect(await statuses(pending)).toEqual({
      public: 200,
      pending_ok: 200,
      signed_in: 200,
      second_factor: 200,
    });

    const adminEmail = unique('admin');
    await client.user.create({ data: { email: adminEmail, platformRole: 'admin' } });
    const admin = await signIn(test, adminEmail);
    expect(await statuses(admin)).toEqual({
      public: 200,
      pending_ok: 200,
      signed_in: '403 second_factor_setup_required',
      second_factor: '403 second_factor_setup_required',
    });
  });

  it('reads no session on routes that do not exist', async () => {
    const lea = await signIn(test, unique('lea'));
    const response = await test.app.inject(as(lea, { method: 'POST', url: '/v1/gibt-es-nicht' }));
    expect(response.statusCode).toBe(404);
    expect(response.headers['set-cookie']).toBeUndefined();
  });
});

describe('the session', () => {
  it('is empty without a cookie', async () => {
    const response = await session(ANONYMOUS);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ signedIn: false });
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('drops a forged or unknown cookie from the browser', async () => {
    for (const value of ['abc', newToken()]) {
      const response = await session({
        name: 'forged',
        cookies: { [cookieNames(test).session]: value },
        headers: {},
      });
      expect(response.json()).toEqual({ signedIn: false });
      const cleared = setCookie(response, cookieNames(test).session);
      expect(cleared?.value).toBe('');
      expect(cleared?.expires?.getTime()).toBe(0);
      expect(cleared?.domain).toBe(test.config.domain);
    }
  });

  it('ends after the idle timeout', async () => {
    const lea = await signIn(test, unique('lea'));
    advance(test.config.auth.sessionIdleTimeoutDays * DAY - MINUTE);
    expect((await session(lea)).json().signedIn).toBe(true);
    // That request counted as use; the next idle period starts now.
    advance(test.config.auth.sessionIdleTimeoutDays * DAY - MINUTE);
    expect((await session(lea)).json().signedIn).toBe(true);
    advance(test.config.auth.sessionIdleTimeoutDays * DAY);
    expect((await session(lea)).json().signedIn).toBe(false);
  });

  it('ends after its maximum age, however much it is used', async () => {
    const lea = await signIn(test, unique('lea'));
    const steps = Math.ceil(test.config.auth.sessionMaxAgeDays / 7);
    for (let i = 1; i < steps; i += 1) {
      advance(7 * DAY);
      expect((await session(lea)).json().signedIn, `week ${i}`).toBe(true);
    }
    advance(test.config.auth.sessionMaxAgeDays * DAY - (steps - 1) * 7 * DAY);
    expect((await session(lea)).json().signedIn).toBe(false);
  });

  it('records use at most once an hour', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const lastSeen = async () =>
      (await client.session.findFirstOrThrow({ where: { user: { email } } })).lastSeenAt.getTime();
    const start = await lastSeen();
    advance(30 * MINUTE);
    await session(lea);
    expect(await lastSeen()).toBe(start);
    advance(31 * MINUTE);
    await session(lea);
    expect(await lastSeen()).toBe(clock.getTime());
  });
});

describe('CSRF and origin', () => {
  it('needs the CSRF token of the session for every change', async () => {
    const lea = await signIn(test, unique('lea'));
    const signOut = (headers: Record<string, string>) =>
      test.app.inject({
        method: 'POST',
        url: '/v1/auth/sign-out',
        cookies: lea.cookies,
        headers,
      });
    const missing = await signOut({});
    expect(missing.statusCode).toBe(403);
    expect(missing.json().error.code).toBe('csrf_failed');
    const other = await signIn(test, unique('noah'));
    for (const token of ['falsch', other.headers['x-csrf-token'] ?? '']) {
      const wrong = await signOut({ 'x-csrf-token': token });
      expect(wrong.statusCode).toBe(403);
      expect(wrong.json().error.code).toBe('csrf_failed');
    }
    expect((await session(lea)).json().signedIn).toBe(true);
    expect((await signOut(lea.headers)).statusCode).toBe(204);
  });

  it('reads without a token', async () => {
    const lea = await signIn(test, unique('lea'));
    const response = await test.app.inject({
      method: 'GET',
      url: '/v1/auth/sessions',
      cookies: lea.cookies,
    });
    expect(response.statusCode).toBe(200);
  });

  it('refuses changes from other sites, signed in or not', async () => {
    const lea = await signIn(test, unique('lea'));
    const web = new URL(test.config.webOrigin);
    const foreign = [
      'https://boese.example',
      'null',
      `${web.protocol}//${test.config.domain}.boese.example${web.port ? `:${web.port}` : ''}`,
      `${web.protocol}//lea.${test.config.domain}:1`,
      `${web.protocol === 'https:' ? 'http:' : 'https:'}//lea.${test.config.domain}${web.port ? `:${web.port}` : ''}`,
      'kein origin',
    ];
    for (const origin of foreign) {
      for (const identity of [ANONYMOUS, lea]) {
        const response = await test.app.inject(
          as(identity, {
            method: 'POST',
            url: '/v1/auth/link',
            headers: { origin },
            payload: { email: unique('lea'), locale: 'de-CH' },
          }),
        );
        expect(response.statusCode, origin).toBe(403);
        expect(response.json().error.code).toBe('origin_not_allowed');
      }
    }
    const crossSite = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/sign-out',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(test.emails.sent.filter((mail) => mail.to !== lea.name)).toEqual([]);
  });

  it('refuses form posts, which other sites could send without asking', async () => {
    const response = await test.app.inject({
      method: 'POST',
      url: '/v1/auth/link',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'email=lea%40example.test&locale=de-CH',
    });
    expect(response.statusCode).toBe(415);
    expect(response.json().error.code).toBe('bad_request');
    expect(test.emails.sent).toEqual([]);
  });

  it('accepts the web origin and creator pages on its subdomains', async () => {
    const web = new URL(test.config.webOrigin);
    const creatorPage = `${web.protocol}//lea.${test.config.domain}${web.port ? `:${web.port}` : ''}`;
    for (const origin of [web.origin, creatorPage]) {
      const response = await test.app.inject({
        method: 'POST',
        url: '/v1/auth/link',
        headers: { origin, 'sec-fetch-site': 'same-site' },
        payload: { email: unique('lea'), locale: 'de-CH' },
      });
      expect(response.statusCode, origin).toBe(202);
    }
  });
});

describe('signing out', () => {
  it('ends the session in this browser', async () => {
    const lea = await signIn(test, unique('lea'));
    const response = await test.app.inject(as(lea, { method: 'POST', url: '/v1/auth/sign-out' }));
    expect(response.statusCode).toBe(204);
    expect(setCookie(response, cookieNames(test).session)?.expires?.getTime()).toBe(0);
    expect((await session(lea)).json()).toEqual({ signedIn: false });
  });

  it('answers the same without a session', async () => {
    const response = await test.app.inject({ method: 'POST', url: '/v1/auth/sign-out' });
    expect(response.statusCode).toBe(204);
  });

  it('ends every session of the account, with an audit entry', async () => {
    const email = unique('lea');
    const laptop = await signIn(test, email);
    const phone = await signIn(test, email);
    const other = await signIn(test, unique('noah'));
    const response = await test.app.inject(
      as(phone, { method: 'POST', url: '/v1/auth/sign-out-everywhere' }),
    );
    expect(response.statusCode).toBe(204);
    expect((await session(laptop)).json().signedIn).toBe(false);
    expect((await session(phone)).json().signedIn).toBe(false);
    expect((await session(other)).json().signedIn).toBe(true);
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    const audit = await client.auditLog.findFirstOrThrow({
      where: { action: 'account.sessions_revoked', targetId: user.id },
    });
    expect(audit.metadata).toMatchObject({ count: 2, keptCurrent: false });
  });

  it('on every device needs a session', async () => {
    const response = await test.app.inject({ method: 'POST', url: '/v1/auth/sign-out-everywhere' });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('unauthenticated');
  });
});

describe('the list of devices', () => {
  it('shows the account’s sessions and marks this one', async () => {
    const email = unique('lea');
    const laptop = await signIn(test, email, { headers: { 'user-agent': 'Laptop' } });
    advance(2 * 60 * MINUTE);
    const phone = await signIn(test, email, { headers: { 'user-agent': 'Telefon' } });
    await signIn(test, unique('noah'));
    const response = await test.app.inject(as(phone, { method: 'GET', url: '/v1/auth/sessions' }));
    expect(response.statusCode).toBe(200);
    const { sessions } = response.json();
    expect(
      sessions.map((s: { userAgent: string; current: boolean }) => [s.userAgent, s.current]),
    ).toEqual([
      ['Telefon', true],
      ['Laptop', false],
    ]);
    expect((await session(laptop)).json().signedIn).toBe(true);
  });

  it('signs out another device of the account', async () => {
    const email = unique('lea');
    const laptop = await signIn(test, email);
    const phone = await signIn(test, email);
    const list = await test.app.inject(as(phone, { method: 'GET', url: '/v1/auth/sessions' }));
    const laptopId = list.json().sessions.find((s: { current: boolean }) => !s.current).id;
    const response = await test.app.inject(
      as(phone, { method: 'DELETE', url: `/v1/auth/sessions/${laptopId}` }),
    );
    expect(response.statusCode).toBe(204);
    expect(setCookie(response, cookieNames(test).session)).toBeUndefined();
    expect((await session(laptop)).json().signedIn).toBe(false);
    expect((await session(phone)).json().signedIn).toBe(true);
  });

  it('signs out this device, clearing its cookie', async () => {
    const lea = await signIn(test, unique('lea'));
    const list = await test.app.inject(as(lea, { method: 'GET', url: '/v1/auth/sessions' }));
    const id = list.json().sessions[0].id;
    const response = await test.app.inject(
      as(lea, { method: 'DELETE', url: `/v1/auth/sessions/${id}` }),
    );
    expect(response.statusCode).toBe(204);
    expect(setCookie(response, cookieNames(test).session)?.expires?.getTime()).toBe(0);
  });

  it('cannot reach another account’s session', async () => {
    const lea = await signIn(test, unique('lea'));
    const noah = await signIn(test, unique('noah'));
    const list = await test.app.inject(as(noah, { method: 'GET', url: '/v1/auth/sessions' }));
    const noahSession = list.json().sessions[0].id;
    for (const id of [noahSession, crypto.randomUUID()]) {
      const response = await test.app.inject(
        as(lea, { method: 'DELETE', url: `/v1/auth/sessions/${id}` }),
      );
      expect(response.statusCode).toBe(404);
    }
    expect((await session(noah)).json().signedIn).toBe(true);
    const malformed = await test.app.inject(
      as(lea, { method: 'DELETE', url: '/v1/auth/sessions/123' }),
    );
    expect(malformed.statusCode).toBe(400);
  });
});

describe('cookies on https', () => {
  it('are Secure and carry the __Secure- prefix', () => {
    const cookies = authCookies({
      ...test.config,
      domain: 'aera.example',
      webOrigin: 'https://aera.example',
    });
    expect(cookies.session.name).toBe('__Secure-aera_session');
    expect(cookies.session.options).toMatchObject({ secure: true, domain: 'aera.example' });
    expect(cookies.link.name).toBe('__Secure-aera_link');
    expect(cookies.link.options).toMatchObject({ secure: true, path: '/v1/auth/link' });
    expect(cookies.link.options.domain).toBeUndefined();
  });

  it('are sent that way by the API', async () => {
    await test.close();
    test = await app({ domain: 'aera.example', webOrigin: 'https://aera.example' });
    const lea = await signIn(test, unique('lea'));
    expect(Object.keys(lea.cookies)).toEqual(['__Secure-aera_session']);
    const response = await test.app.inject(
      as(lea, {
        method: 'POST',
        url: '/v1/auth/sign-out',
        headers: { origin: 'https://aera.example' },
      }),
    );
    expect(response.statusCode).toBe(204);
    expect(setCookie(response, '__Secure-aera_session')).toMatchObject({ secure: true, value: '' });
  });
});
