import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Secret, TOTP } from 'otpauth';
import type { ApiConfig } from '@aera/config';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createSecretBox } from '../src/auth/secret-box.js';
import { SoftAuthenticator } from './authenticator.js';
import { authConfig, createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, cookieNames, signIn, type Identity } from './sign-in.js';

/**
 * The second factor (PRD section 12, F-07): passkeys, authenticator apps,
 * signing in with a passkey and confirming a session. Real Postgres and
 * Redis; passkeys answer through a software authenticator.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock: Date;

const unique = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;
const advance = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};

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

const call = (
  identity: Identity,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: object,
) => test.app.inject(as(identity, { method, url, ...(payload === undefined ? {} : { payload }) }));

const stateOf = async (identity: Identity) =>
  (await call(identity, 'GET', '/v1/auth/session')).json().session?.secondFactor;

const authenticator = (overrides: { userVerified?: boolean } = {}) =>
  new SoftAuthenticator({ origin: test.config.webOrigin, rpId: test.config.domain, ...overrides });

/** Adds a passkey to the account of a session, as /konto/sicherheit does. */
async function addPasskey(identity: Identity, key = authenticator()) {
  const options = (await call(identity, 'POST', '/v1/auth/passkeys/options')).json();
  const response = await call(identity, 'POST', '/v1/auth/passkeys', key.create(options));
  return { key, response };
}

/** Sets up an authenticator app; returns a code generator for it. */
async function addApp(identity: Identity): Promise<TOTP> {
  const setup = await call(identity, 'POST', '/v1/auth/totp');
  expect(setup.statusCode).toBe(200);
  const totp = new TOTP({ secret: Secret.fromBase32(setup.json().secret) });
  const confirm = await call(identity, 'POST', '/v1/auth/totp/confirm', {
    code: totp.generate({ timestamp: clock.getTime() }),
  });
  expect(confirm.statusCode).toBe(200);
  return totp;
}

async function passkeySignIn(key: SoftAuthenticator, overrides: { userVerified?: boolean } = {}) {
  const options = (await call(ANONYMOUS, 'POST', '/v1/auth/passkey/options')).json();
  return call(ANONYMOUS, 'POST', '/v1/auth/passkey/verify', key.get(options, overrides));
}

function identityFrom(response: {
  cookies: { name: string; value: string }[];
  json: () => { csrfToken: string };
}): Identity {
  const name = cookieNames(test).session;
  const value = response.cookies.find((cookie) => cookie.name === name)?.value ?? '';
  return {
    name: 'passkey',
    cookies: { [name]: value },
    headers: { 'x-csrf-token': response.json().csrfToken },
  };
}

describe('adding a passkey', () => {
  it('stores a discoverable passkey and confirms the session that added it', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const optionsResponse = await call(lea, 'POST', '/v1/auth/passkeys/options');
    expect(optionsResponse.statusCode).toBe(200);
    const options = optionsResponse.json();
    expect(options).toMatchObject({
      rp: { name: 'Aera', id: test.config.domain },
      user: { name: email },
      attestation: 'none',
      excludeCredentials: [],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });

    const key = authenticator();
    const response = await call(lea, 'POST', '/v1/auth/passkeys', key.create(options));
    expect(response.statusCode).toBe(201);
    expect(await stateOf(lea)).toBe('confirmed');

    const user = await client.user.findUniqueOrThrow({ where: { email } });
    const stored = await client.passkey.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.id).toBe(response.json().id);
    expect(Buffer.from(stored.credentialId)).toEqual(Buffer.from(key.credentialId));
    expect(stored.transports).toEqual(['internal']);
    expect(
      await client.auditLog.count({
        where: { action: 'account.passkey_added', targetId: stored.id },
      }),
    ).toBe(1);

    const factors = (await call(lea, 'GET', '/v1/auth/factors')).json();
    expect(factors.passkeys).toHaveLength(1);
    expect(factors.passkeys[0]).toMatchObject({ id: stored.id, lastUsedAt: null });
    expect(factors.authenticatorApp).toEqual({ set: false, since: null });
  });

  it('refuses the same passkey twice and lists it as excluded', async () => {
    const lea = await signIn(test, unique('lea'));
    const { key } = await addPasskey(lea);
    const options = (await call(lea, 'POST', '/v1/auth/passkeys/options')).json();
    expect(options.excludeCredentials).toEqual([
      { id: key.id, transports: ['internal'], type: 'public-key' },
    ]);
    const again = await call(lea, 'POST', '/v1/auth/passkeys', key.create(options));
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('passkey_exists');
  });

  it('refuses answers to a foreign or used challenge, another origin or no user check', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const key = authenticator();

    const invented = await call(
      lea,
      'POST',
      '/v1/auth/passkeys',
      key.create({ challenge: 'erfunden' }),
    );
    expect(invented.json().error.code).toBe('passkey_failed');

    const options = (await call(lea, 'POST', '/v1/auth/passkeys/options')).json();
    const foreignOrigin = await call(
      lea,
      'POST',
      '/v1/auth/passkeys',
      key.create(options, { origin: 'https://boese.example' }),
    );
    expect(foreignOrigin.statusCode).toBe(400);

    const fresh = (await call(lea, 'POST', '/v1/auth/passkeys/options')).json();
    const unverified = await call(
      lea,
      'POST',
      '/v1/auth/passkeys',
      key.create(fresh, { userVerified: false }),
    );
    expect(unverified.statusCode).toBe(400);
    // The challenge was used up by the failed attempt.
    const replay = await call(lea, 'POST', '/v1/auth/passkeys', key.create(fresh));
    expect(replay.statusCode).toBe(400);

    // A challenge belongs to the session that asked for it.
    const noah = await signIn(test, unique('noah'));
    const forNoah = (await call(noah, 'POST', '/v1/auth/passkeys/options')).json();
    const stolen = await call(lea, 'POST', '/v1/auth/passkeys', key.create(forNoah));
    expect(stolen.statusCode).toBe(400);

    expect(await client.passkey.count({ where: { user: { email } } })).toBe(0);
    expect(await stateOf(lea)).toBe('not_set_up');
  });

  it('is refused while the session still owes its second factor', async () => {
    const email = unique('lea');
    await addApp(await signIn(test, email));
    const pending = await signIn(test, email);
    expect(await stateOf(pending)).toBe('pending');
    for (const [method, url] of [
      ['POST', '/v1/auth/passkeys/options'],
      ['POST', '/v1/auth/totp'],
      ['GET', '/v1/auth/factors'],
    ] as const) {
      const response = await call(pending, method, url);
      expect(response.statusCode, url).toBe(403);
      expect(response.json().error.code).toBe('second_factor_required');
    }
  });

  it('is how an admin without a factor gets in', async () => {
    const email = unique('admin');
    await client.user.create({ data: { email, platformRole: 'admin' } });
    const admin = await signIn(test, email);
    expect(await stateOf(admin)).toBe('setup_required');
    expect((await addPasskey(admin)).response.statusCode).toBe(201);
    expect(await stateOf(admin)).toBe('confirmed');
    expect((await call(admin, 'GET', '/v1/auth/sessions')).statusCode).toBe(200);
  });
});

describe('signing in with a passkey', () => {
  it('signs in with both factors at once', async () => {
    const email = unique('lea');
    const { key } = await addPasskey(await signIn(test, email));
    const options = (await call(ANONYMOUS, 'POST', '/v1/auth/passkey/options')).json();
    expect(options).toMatchObject({ rpId: test.config.domain, userVerification: 'required' });
    advance(60);
    const response = await call(ANONYMOUS, 'POST', '/v1/auth/passkey/verify', key.get(options));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'signed_in',
      created: false,
      secondFactor: 'confirmed',
    });

    const viaPasskey = identityFrom(response);
    const session = (await call(viaPasskey, 'GET', '/v1/auth/session')).json();
    expect(session).toMatchObject({
      user: { email },
      session: { method: 'passkey', secondFactor: 'confirmed' },
    });
    const stored = await client.passkey.findFirstOrThrow({ where: { user: { email } } });
    expect(stored.counter).toBe(1n);
    expect(stored.lastUsedAt).toEqual(clock);
  });

  it('refuses a replayed answer, an unknown passkey and a check without PIN or biometrics', async () => {
    const lea = await signIn(test, unique('lea'));
    const { key } = await addPasskey(lea);
    const options = (await call(ANONYMOUS, 'POST', '/v1/auth/passkey/options')).json();
    const answer = key.get(options);
    expect((await call(ANONYMOUS, 'POST', '/v1/auth/passkey/verify', answer)).statusCode).toBe(200);
    const replay = await call(ANONYMOUS, 'POST', '/v1/auth/passkey/verify', answer);
    expect(replay.statusCode).toBe(400);
    expect(replay.json().error.code).toBe('passkey_failed');

    expect((await passkeySignIn(authenticator())).json().error.code).toBe('passkey_failed');
    expect((await passkeySignIn(key, { userVerified: false })).statusCode).toBe(400);
  });

  it('refuses a cloned passkey whose counter goes back', async () => {
    const lea = await signIn(test, unique('lea'));
    const { key } = await addPasskey(lea);
    expect((await passkeySignIn(key)).statusCode).toBe(200);
    expect((await passkeySignIn(key)).statusCode).toBe(200);
    key.counter = 0;
    expect((await passkeySignIn(key)).statusCode).toBe(400);
  });

  it('ends the session the browser held before', async () => {
    const lea = await signIn(test, unique('lea'));
    const { key } = await addPasskey(lea);
    const options = (await call(ANONYMOUS, 'POST', '/v1/auth/passkey/options')).json();
    const response = await call(lea, 'POST', '/v1/auth/passkey/verify', key.get(options));
    expect(response.statusCode).toBe(200);
    expect((await call(lea, 'GET', '/v1/auth/session')).json().signedIn).toBe(false);
  });
});

describe('confirming a session', () => {
  it('with a passkey of the account', async () => {
    const email = unique('lea');
    const { key } = await addPasskey(await signIn(test, email));
    const pending = await signIn(test, email);
    expect(await stateOf(pending)).toBe('pending');
    expect((await call(pending, 'GET', '/v1/auth/sessions')).json().error.code).toBe(
      'second_factor_required',
    );

    const options = (await call(pending, 'POST', '/v1/auth/second-factor/passkey/options')).json();
    expect(options.allowCredentials).toEqual([
      { id: key.id, transports: ['internal'], type: 'public-key' },
    ]);
    const response = await call(
      pending,
      'POST',
      '/v1/auth/second-factor/passkey',
      key.get(options),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ secondFactor: 'confirmed' });
    expect(await stateOf(pending)).toBe('confirmed');
    expect((await call(pending, 'GET', '/v1/auth/sessions')).statusCode).toBe(200);
  });

  it('not with someone else’s passkey, nor with a sign-in challenge', async () => {
    const email = unique('lea');
    const { key: leasKey } = await addPasskey(await signIn(test, email));
    const { key: noahsKey } = await addPasskey(await signIn(test, unique('noah')));
    const pending = await signIn(test, email);

    const options = (await call(pending, 'POST', '/v1/auth/second-factor/passkey/options')).json();
    const foreign = await call(
      pending,
      'POST',
      '/v1/auth/second-factor/passkey',
      noahsKey.get(options),
    );
    expect(foreign.statusCode).toBe(400);
    const signInChallenge = (await call(ANONYMOUS, 'POST', '/v1/auth/passkey/options')).json();
    const wrongScope = await call(
      pending,
      'POST',
      '/v1/auth/second-factor/passkey',
      leasKey.get(signInChallenge),
    );
    expect(wrongScope.statusCode).toBe(400);
    expect(await stateOf(pending)).toBe('pending');
  });

  it('with a code of the authenticator app, once per code', async () => {
    const email = unique('lea');
    const totp = await addApp(await signIn(test, email));
    advance(30);
    const code = totp.generate({ timestamp: clock.getTime() });

    const laptop = await signIn(test, email);
    const wrong = await call(laptop, 'POST', '/v1/auth/second-factor/totp', {
      code: '000000' === code ? '111111' : '000000',
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe('code_invalid');
    const right = await call(laptop, 'POST', '/v1/auth/second-factor/totp', {
      code: `${code.slice(0, 3)} ${code.slice(3)}`,
    });
    expect(right.statusCode).toBe(200);
    expect(await stateOf(laptop)).toBe('confirmed');

    // The same code, or the one before it, does not work a second time.
    const phone = await signIn(test, email);
    const replay = await call(phone, 'POST', '/v1/auth/second-factor/totp', { code });
    expect(replay.json().error.code).toBe('code_invalid');
    const older = totp.generate({ timestamp: clock.getTime() - 30_000 });
    expect(
      (await call(phone, 'POST', '/v1/auth/second-factor/totp', { code: older })).statusCode,
    ).toBe(400);
    // Codes far from now do not work either.
    const stale = totp.generate({ timestamp: clock.getTime() + 120_000 });
    expect(
      (await call(phone, 'POST', '/v1/auth/second-factor/totp', { code: stale })).statusCode,
    ).toBe(400);
    advance(30);
    const next = totp.generate({ timestamp: clock.getTime() });
    expect(
      (await call(phone, 'POST', '/v1/auth/second-factor/totp', { code: next })).statusCode,
    ).toBe(200);
  });

  it('says when the account has no such factor', async () => {
    const email = unique('lea');
    await addPasskey(await signIn(test, email));
    const pending = await signIn(test, email);
    const app = await call(pending, 'POST', '/v1/auth/second-factor/totp', { code: '123456' });
    expect(app.statusCode).toBe(409);
    expect(app.json().error.code).toBe('no_authenticator_app');

    const appOnly = unique('noah');
    await addApp(await signIn(test, appOnly));
    const noah = await signIn(test, appOnly);
    const passkey = await call(noah, 'POST', '/v1/auth/second-factor/passkey/options');
    expect(passkey.statusCode).toBe(409);
    expect(passkey.json().error.code).toBe('no_passkey');
  });

  it('allows only a few attempts per account and hour', async () => {
    await test.close();
    test = await app({
      auth: authConfig({
        limits: { ...authConfig().limits, secondFactorAttemptsPerAccountPerHour: 3 },
      }),
    });
    const email = unique('lea');
    const totp = await addApp(await signIn(test, email));
    const pending = await signIn(test, email);
    advance(30);
    for (let i = 0; i < 2; i += 1) {
      expect(
        (await call(pending, 'POST', '/v1/auth/second-factor/totp', { code: '00000a' })).statusCode,
      ).toBe(400);
    }
    const blocked = await call(pending, 'POST', '/v1/auth/second-factor/totp', {
      code: totp.generate({ timestamp: clock.getTime() }),
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(await stateOf(pending)).toBe('pending');
  });
});

describe('the authenticator app', () => {
  it('is set up with its first code and stored encrypted', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const setup = await call(lea, 'POST', '/v1/auth/totp');
    const { secret, uri } = setup.json();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(uri).toMatch(/^otpauth:\/\/totp\/Aera:/);
    expect(new URL(uri).searchParams.get('issuer')).toBe('Aera');
    expect(new URL(uri).searchParams.get('secret')).toBe(secret);

    const user = await client.user.findUniqueOrThrow({ where: { email } });
    const row = await client.totpFactor.findUniqueOrThrow({ where: { userId: user.id } });
    const raw = Buffer.from(Secret.fromBase32(secret).buffer);
    expect(Buffer.from(row.secret).includes(raw)).toBe(false);
    expect(row.secret.length).toBe(12 + 16 + raw.length);

    const totp = new TOTP({ secret: Secret.fromBase32(secret) });
    const wrong = await call(lea, 'POST', '/v1/auth/totp/confirm', { code: 'abcdef' });
    expect(wrong.json().error.code).toBe('code_invalid');
    const confirm = await call(lea, 'POST', '/v1/auth/totp/confirm', {
      code: totp.generate({ timestamp: clock.getTime() }),
    });
    // The first factor brings the recovery codes (F-34).
    expect(confirm.json()).toMatchObject({ secondFactor: 'confirmed' });
    expect(confirm.json().recoveryCodes).toHaveLength(10);
    expect(await stateOf(lea)).toBe('confirmed');
    expect((await call(lea, 'GET', '/v1/auth/factors')).json().authenticatorApp).toEqual({
      set: true,
      since: clock.toISOString(),
    });
    expect(
      await client.auditLog.count({ where: { action: 'account.totp_added', targetId: user.id } }),
    ).toBe(1);

    const again = await call(lea, 'POST', '/v1/auth/totp');
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('authenticator_app_exists');
  });

  it('can be set up afresh until it is confirmed', async () => {
    const lea = await signIn(test, unique('lea'));
    const first = (await call(lea, 'POST', '/v1/auth/totp')).json().secret;
    const second = (await call(lea, 'POST', '/v1/auth/totp')).json().secret;
    expect(second).not.toBe(first);
    const old = new TOTP({ secret: Secret.fromBase32(first) }).generate({
      timestamp: clock.getTime(),
    });
    expect((await call(lea, 'POST', '/v1/auth/totp/confirm', { code: old })).statusCode).toBe(400);
  });

  it('needs a started setup to confirm', async () => {
    const lea = await signIn(test, unique('lea'));
    const response = await call(lea, 'POST', '/v1/auth/totp/confirm', { code: '123456' });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('no_setup_started');
  });
});

describe('removing a factor', () => {
  it('needs a confirmed second factor and removes only own passkeys', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const { response } = await addPasskey(lea);
    const id = response.json().id;
    const noah = await signIn(test, unique('noah'));
    await addPasskey(noah);

    const pending = await signIn(test, email);
    expect((await call(pending, 'DELETE', `/v1/auth/passkeys/${id}`)).statusCode).toBe(403);
    expect((await call(noah, 'DELETE', `/v1/auth/passkeys/${id}`)).statusCode).toBe(404);
    expect((await call(lea, 'DELETE', `/v1/auth/passkeys/${crypto.randomUUID()}`)).statusCode).toBe(
      404,
    );

    expect((await call(lea, 'DELETE', `/v1/auth/passkeys/${id}`)).statusCode).toBe(204);
    expect(await client.passkey.count({ where: { id } })).toBe(0);
    expect(
      await client.auditLog.count({ where: { action: 'account.passkey_removed', targetId: id } }),
    ).toBe(1);
  });

  it('removes the authenticator app', async () => {
    const lea = await signIn(test, unique('lea'));
    await addApp(lea);
    expect((await call(lea, 'DELETE', '/v1/auth/totp')).statusCode).toBe(204);
    expect((await call(lea, 'DELETE', '/v1/auth/totp')).statusCode).toBe(404);
    expect((await call(lea, 'GET', '/v1/auth/factors')).json().authenticatorApp.set).toBe(false);
  });

  it.each(['admin', 'moderator'] as const)(
    'never takes an %s’s last factor',
    async (platformRole) => {
      const email = unique(platformRole);
      await client.user.create({ data: { email, platformRole } });
      const admin = await signIn(test, email);
      const { response } = await addPasskey(admin);
      const lastPasskey = await call(admin, 'DELETE', `/v1/auth/passkeys/${response.json().id}`);
      expect(lastPasskey.statusCode).toBe(409);
      expect(lastPasskey.json().error.code).toBe('last_factor');

      await addApp(admin);
      expect(
        (await call(admin, 'DELETE', `/v1/auth/passkeys/${response.json().id}`)).statusCode,
      ).toBe(204);
      const lastApp = await call(admin, 'DELETE', '/v1/auth/totp');
      expect(lastApp.json().error.code).toBe('last_factor');
    },
  );
});

describe('recovery codes (F-34)', () => {
  const CODE = /^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){3}$/;

  it('come once with the first factor, and not with the next one', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const { response } = await addPasskey(lea);
    const codes: string[] = response.json().recoveryCodes;
    expect(codes).toHaveLength(10);
    for (const code of codes) expect(code).toMatch(CODE);
    expect(new Set(codes).size).toBe(10);
    expect((await addPasskey(lea)).response.json().recoveryCodes).toBeNull();
    const app = await call(lea, 'POST', '/v1/auth/totp');
    const totp = new TOTP({ secret: Secret.fromBase32(app.json().secret) });
    const confirm = await call(lea, 'POST', '/v1/auth/totp/confirm', {
      code: totp.generate({ timestamp: clock.getTime() }),
    });
    expect(confirm.json()).toEqual({ secondFactor: 'confirmed', recoveryCodes: null });
    expect((await call(lea, 'GET', '/v1/auth/factors')).json().recoveryCodes).toEqual({
      left: 10,
      total: 10,
      createdAt: clock.toISOString(),
    });
    // Only hashes are stored.
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    const rows = await client.recoveryCode.findMany({ where: { userId: user.id } });
    for (const row of rows) {
      for (const code of codes) expect(Buffer.from(row.codeHash).toString()).not.toContain(code);
    }
  });

  it('confirm a sign-in once each, typed in any way', async () => {
    const email = unique('lea');
    const { response } = await addPasskey(await signIn(test, email));
    const [first, second] = response.json().recoveryCodes as string[];
    if (first === undefined || second === undefined) throw new Error('codes missing');

    const laptop = await signIn(test, email);
    for (const wrong of ['abcd-efgh-jkmn-pqrs', 'kurz', '0000-0000-0000-0000']) {
      const refused = await call(laptop, 'POST', '/v1/auth/second-factor/recovery-code', {
        code: wrong,
      });
      expect(refused.statusCode, wrong).toBe(400);
      expect(refused.json().error.code).toBe('code_invalid');
    }
    const typed = ` ${first.toUpperCase().replaceAll('-', ' ')} `;
    const right = await call(laptop, 'POST', '/v1/auth/second-factor/recovery-code', {
      code: typed,
    });
    expect(right.statusCode).toBe(200);
    expect(right.json()).toEqual({ secondFactor: 'confirmed', left: 9 });
    expect(await stateOf(laptop)).toBe('confirmed');

    const phone = await signIn(test, email);
    const again = await call(phone, 'POST', '/v1/auth/second-factor/recovery-code', {
      code: first,
    });
    expect(again.json().error.code).toBe('code_invalid');
    expect(await stateOf(phone)).toBe('pending');
    // Someone else's code does not work either.
    const other = unique('noah');
    await addPasskey(await signIn(test, other));
    const noah = await signIn(test, other);
    const foreign = await call(noah, 'POST', '/v1/auth/second-factor/recovery-code', {
      code: second,
    });
    expect(foreign.json().error.code).toBe('code_invalid');
  });

  it('count against the attempts per account and hour', async () => {
    await test.close();
    test = await app({
      auth: authConfig({
        limits: { ...authConfig().limits, secondFactorAttemptsPerAccountPerHour: 2 },
      }),
    });
    const email = unique('lea');
    const { response } = await addPasskey(await signIn(test, email));
    const [code] = response.json().recoveryCodes as string[];
    const pending = await signIn(test, email);
    for (let i = 0; i < 2; i += 1) {
      await call(pending, 'POST', '/v1/auth/second-factor/recovery-code', { code: 'falsch' });
    }
    const blocked = await call(pending, 'POST', '/v1/auth/second-factor/recovery-code', { code });
    expect(blocked.statusCode).toBe(429);
    expect(await stateOf(pending)).toBe('pending');
  });

  it('are renewed with a confirmed second factor; the old ones stop working', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const { response } = await addPasskey(lea);
    const [old] = response.json().recoveryCodes as string[];
    const renewed = await call(lea, 'POST', '/v1/auth/recovery-codes');
    expect(renewed.statusCode).toBe(200);
    const fresh: string[] = renewed.json().recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(old);

    const pending = await signIn(test, email);
    expect(
      (await call(pending, 'POST', '/v1/auth/second-factor/recovery-code', { code: old })).json()
        .error.code,
    ).toBe('code_invalid');
    // Not before the session is confirmed, and not without a factor.
    expect((await call(pending, 'POST', '/v1/auth/recovery-codes')).statusCode).toBe(403);
    const none = await signIn(test, unique('noah'));
    expect((await call(none, 'POST', '/v1/auth/recovery-codes')).statusCode).toBe(403);
    expect(
      await client.auditLog.count({ where: { action: 'account.recovery_codes_renewed' } }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('go with the last factor, and a new first factor brings new ones', async () => {
    const email = unique('lea');
    const lea = await signIn(test, email);
    const { response } = await addPasskey(lea);
    expect(response.json().recoveryCodes).toHaveLength(10);
    const removed = await call(lea, 'DELETE', `/v1/auth/passkeys/${response.json().id}`);
    expect(removed.statusCode).toBe(204);
    expect((await call(lea, 'GET', '/v1/auth/factors')).json().recoveryCodes.total).toBe(0);
    expect((await addPasskey(lea)).response.json().recoveryCodes).toHaveLength(10);
  });
});

describe('the sealed secret', () => {
  const key = Buffer.alloc(32, 7);

  it('opens only unchanged and for its owner', () => {
    const box = createSecretBox(key, 'totp');
    const sealed = box.seal(new Uint8Array([1, 2, 3]), 'owner-a');
    expect([...box.open(sealed, 'owner-a')]).toEqual([1, 2, 3]);
    expect(() => box.open(sealed, 'owner-b')).toThrow();
    const changed = new Uint8Array(sealed);
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    expect(() => box.open(changed, 'owner-a')).toThrow();
    expect(() => createSecretBox(key, 'other').open(sealed, 'owner-a')).toThrow();
  });
});
