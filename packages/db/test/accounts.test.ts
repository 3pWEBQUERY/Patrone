import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { NewSession } from '../src/accounts.js';
import { AccountLockedError } from '../src/errors.js';
import { createUser, runSql, someUuid, useDatabase } from './helpers.js';

const ctx = useDatabase();
const at = new Date('2026-12-11T10:00:00.000Z');
const minutes = (n: number) => new Date(at.getTime() + n * 60_000);
const DAY = 24 * 60 * 60_000;
const hash = (value: Buffer | string) =>
  new Uint8Array(createHash('sha256').update(value).digest());
const secret = () => hash(randomBytes(32));

function newSession(overrides: Partial<NewSession> = {}): NewSession {
  return {
    tokenHash: secret(),
    expiresAt: minutes(60 * 24 * 30),
    userAgent: 'Test/1.0',
    ...overrides,
  };
}

let counter = 0;
const address = () => `person-${Date.now().toString(36)}-${counter++}@example.test`;

async function link(
  email = address(),
  options: { expiresAt?: Date; locale?: 'de-CH' | 'en' } = {},
) {
  const token = secret();
  const browser = secret();
  await ctx.db.accounts.createSignInLink({
    email,
    locale: options.locale ?? 'de-CH',
    tokenHash: token,
    browserHash: browser,
    createdAt: at,
    expiresAt: options.expiresAt ?? minutes(15),
  });
  return { email, token, browser };
}

describe('sign-in links', () => {
  it('creates the account on first use, in the language of the request', async () => {
    const { email, token, browser } = await link(undefined, { locale: 'en' });
    const result = await ctx.db.accounts.signInWithLink({
      tokenHash: token,
      browserHash: browser,
      now: minutes(1),
      session: newSession(),
    });
    expect(result).toMatchObject({
      status: 'signed_in',
      created: true,
      user: { email, locale: 'en' },
    });

    const again = await link(email);
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: again.token,
        browserHash: again.browser,
        now: minutes(2),
        session: newSession(),
      }),
    ).toMatchObject({ status: 'signed_in', created: false, user: { email, locale: 'en' } });
  });

  it('works once, before it expires, and only in the requesting browser', async () => {
    const { email, token, browser } = await link();
    const use = (browserHash: Uint8Array | null, now = minutes(1)) =>
      ctx.db.accounts.signInWithLink({ tokenHash: token, browserHash, now, session: newSession() });

    expect(await use(secret())).toEqual({ status: 'other_browser', email });
    expect(await use(null)).toEqual({ status: 'other_browser', email });
    // The other browser did not use it up.
    expect(await use(browser)).toMatchObject({ status: 'signed_in' });
    expect(await use(browser)).toEqual({ status: 'used' });

    const late = await link();
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: late.token,
        browserHash: late.browser,
        now: minutes(15),
        session: newSession(),
      }),
    ).toEqual({ status: 'expired' });
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: secret(),
        browserHash: late.browser,
        now: minutes(1),
        session: newSession(),
      }),
    ).toEqual({ status: 'unknown' });
  });

  it('works in another browser once the person confirmed it, still only once (F-33)', async () => {
    const { email, token, browser } = await link();
    const confirm = (browserHash: Uint8Array | null, now = minutes(1)) =>
      ctx.db.accounts.signInWithLink({
        tokenHash: token,
        browserHash,
        confirmed: true,
        now,
        session: newSession(),
      });

    expect(await confirm(null)).toMatchObject({ status: 'signed_in', user: { email } });
    expect(await confirm(secret())).toEqual({ status: 'used' });
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: token,
        browserHash: browser,
        now: minutes(1),
        session: newSession(),
      }),
    ).toEqual({ status: 'used' });

    const late = await link();
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: late.token,
        browserHash: secret(),
        confirmed: true,
        now: minutes(15),
        session: newSession(),
      }),
    ).toEqual({ status: 'expired' });
  });

  it('signs in exactly once when the same link is opened in parallel', async () => {
    const { token, browser } = await link();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        ctx.db.accounts.signInWithLink({
          tokenHash: token,
          browserHash: browser,
          now: minutes(1),
          session: newSession(),
        }),
      ),
    );
    expect(results.filter((result) => result.status === 'signed_in')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'used')).toHaveLength(4);
  });

  it('creates one account when two links of a new address are used at once', async () => {
    const email = address();
    const [first, second] = [await link(email), await link(email)];
    const results = await Promise.all(
      [first, second].map((l) =>
        ctx.db.accounts.signInWithLink({
          tokenHash: l.token,
          browserHash: l.browser,
          now: minutes(1),
          session: newSession(),
        }),
      ),
    );
    expect(results.every((result) => result.status === 'signed_in')).toBe(true);
    expect(await ctx.client.user.count({ where: { email } })).toBe(1);
  });

  it('stores addresses in lower case', async () => {
    const { token, browser } = await link('  Gross.Klein@Example.TEST ');
    const result = await ctx.db.accounts.signInWithLink({
      tokenHash: token,
      browserHash: browser,
      now: minutes(1),
      session: newSession(),
    });
    expect(result).toMatchObject({ user: { email: 'gross.klein@example.test' } });
    expect(await ctx.db.accounts.findUserByEmail('GROSS.klein@example.test')).toMatchObject({
      email: 'gross.klein@example.test',
    });
  });
});

describe('sessions', () => {
  async function signedIn() {
    const { token, browser } = await link();
    const session = newSession();
    const result = await ctx.db.accounts.signInWithLink({
      tokenHash: token,
      browserHash: browser,
      now: at,
      session,
    });
    if (result.status !== 'signed_in') throw new Error('sign-in failed');
    return { ...result, tokenHash: session.tokenHash };
  }

  it('finds an active session with its user and second factors', async () => {
    const { tokenHash, user, sessionId } = await signedIn();
    const session = await ctx.db.accounts.findActiveSession(tokenHash, minutes(5), DAY);
    expect(session).toMatchObject({
      id: sessionId,
      method: 'email_link',
      secondFactorAt: null,
      user: { id: user.id },
      factors: { passkeys: 0, totp: false },
    });
    expect(await ctx.db.accounts.findActiveSession(secret(), minutes(5), DAY)).toBeNull();
  });

  it('ends after the maximum age, after idling too long and when revoked', async () => {
    const { tokenHash, user, sessionId } = await signedIn();
    expect(
      await ctx.db.accounts.findActiveSession(tokenHash, minutes(60 * 24 * 30), 40 * DAY),
    ).toBeNull();
    expect(await ctx.db.accounts.findActiveSession(tokenHash, minutes(61), 60 * 60_000)).toBeNull();

    await ctx.db.accounts.touchSession(sessionId, minutes(50));
    expect(
      await ctx.db.accounts.findActiveSession(tokenHash, minutes(61), 60 * 60_000),
    ).not.toBeNull();

    const stranger = await createUser(ctx.client);
    expect(await ctx.db.accounts.revokeSession(stranger.id, sessionId, minutes(62))).toBe(false);
    expect(await ctx.db.accounts.revokeSession(user.id, sessionId, minutes(62))).toBe(true);
    expect(await ctx.db.accounts.revokeSession(user.id, sessionId, minutes(63))).toBe(false);
    expect(await ctx.db.accounts.findActiveSession(tokenHash, minutes(63), DAY)).toBeNull();
  });

  it('confirms the second factor once', async () => {
    const { tokenHash, sessionId } = await signedIn();
    await ctx.db.accounts.confirmSecondFactor(sessionId, minutes(1));
    await ctx.db.accounts.confirmSecondFactor(sessionId, minutes(2));
    const session = await ctx.db.accounts.findActiveSession(tokenHash, minutes(3), DAY);
    expect(session?.secondFactorAt).toEqual(minutes(1));
  });

  it('lists the devices and signs out all others, written to the audit log', async () => {
    const first = await signedIn();
    const { token, browser } = await link(first.user.email);
    const second = await ctx.db.accounts.signInWithLink({
      tokenHash: token,
      browserHash: browser,
      now: minutes(1),
      session: newSession({ userAgent: 'x'.repeat(400) }),
    });
    expect(second.status).toBe('signed_in');
    const listed = await ctx.db.accounts.listSessions(first.user.id, minutes(2), DAY);
    expect(listed).toHaveLength(2);
    expect(listed[0]?.userAgent).toHaveLength(300);

    const revoked = await ctx.db.accounts.revokeSessions(first.user.id, {
      keep: first.sessionId,
      now: minutes(3),
      reason: 'Auf allen anderen Geräten abmelden',
      requestId: 'req-revoke',
    });
    expect(revoked).toBe(1);
    expect(
      (await ctx.db.accounts.listSessions(first.user.id, minutes(4), DAY)).map((s) => s.id),
    ).toEqual([first.sessionId]);
    expect(
      await ctx.client.auditLog.findFirst({ where: { requestId: 'req-revoke' } }),
    ).toMatchObject({
      action: 'account.sessions_revoked',
      actorUserId: first.user.id,
      metadata: { count: 1, keptCurrent: true },
    });

    expect(
      await ctx.db.accounts.revokeSessions(first.user.id, {
        keep: null,
        now: minutes(5),
        reason: 'Überall abmelden',
      }),
    ).toBe(1);
    expect(await ctx.db.accounts.listSessions(first.user.id, minutes(6), DAY)).toEqual([]);
  });
});

describe('Apple and Google', () => {
  const oauth = (overrides: Partial<Parameters<typeof ctx.db.accounts.signInWithOAuth>[0]> = {}) =>
    ctx.db.accounts.signInWithOAuth({
      provider: 'google',
      subject: `sub-${someUuid()}`,
      email: address(),
      emailVerified: true,
      locale: 'de-CH',
      now: at,
      session: newSession(),
      ...overrides,
    });

  it('creates an account and finds it again by the provider id', async () => {
    const subject = `sub-${someUuid()}`;
    const first = await oauth({ subject });
    expect(first).toMatchObject({ status: 'signed_in', created: true, linked: false });
    const again = await oauth({ subject, email: 'changed@example.test' });
    expect(again).toMatchObject({ status: 'signed_in', created: false, linked: false });
    if (first.status === 'signed_in' && again.status === 'signed_in') {
      expect(again.user.id).toBe(first.user.id);
    }
  });

  it('joins an existing account only through a confirmed address', async () => {
    const user = await createUser(ctx.client);
    expect(await oauth({ provider: 'apple', email: user.email, emailVerified: false })).toEqual({
      status: 'email_unverified',
    });
    const joined = await oauth({ provider: 'apple', email: user.email.toUpperCase() });
    expect(joined).toMatchObject({
      status: 'signed_in',
      created: false,
      linked: true,
      user: { id: user.id },
    });
    expect(
      await ctx.client.auditLog.findFirst({
        where: { action: 'account.oauth_linked', actorUserId: user.id },
      }),
    ).toMatchObject({ metadata: { provider: 'apple' } });
  });

  it('refuses a provider account without an address', async () => {
    expect(await oauth({ email: null })).toEqual({ status: 'email_missing' });
    expect(await oauth({ email: '  ' })).toEqual({ status: 'email_missing' });
  });

  it('starts sessions without a second factor', async () => {
    const result = await oauth({ provider: 'apple' });
    if (result.status !== 'signed_in') throw new Error('sign-in failed');
    const row = await ctx.client.session.findUniqueOrThrow({ where: { id: result.sessionId } });
    expect(row).toMatchObject({ method: 'apple', secondFactorAt: null });
  });
});

describe('passkeys', () => {
  const passkey = () => ({
    credentialId: secret(),
    publicKey: secret(),
    counter: 0n,
    transports: ['internal', 'hybrid'],
    deviceType: 'multiDevice' as const,
    backedUp: true,
  });

  it('adds, finds, lists and removes passkeys of the own account only', async () => {
    const user = await createUser(ctx.client);
    const stranger = await createUser(ctx.client);
    const input = passkey();
    const added = await ctx.db.accounts.addPasskey(user.id, input, { requestId: 'req-pk' });
    expect(added).toMatchObject({
      userId: user.id,
      counter: 0n,
      transports: ['internal', 'hybrid'],
    });
    expect(await ctx.db.accounts.findPasskey(input.credentialId)).toMatchObject({ id: added.id });
    expect(await ctx.db.accounts.findPasskey(secret())).toBeNull();
    expect(await ctx.db.accounts.factorsOf(user.id)).toEqual({ passkeys: 1, totp: false });
    expect(await ctx.client.auditLog.findFirst({ where: { requestId: 'req-pk' } })).toMatchObject({
      action: 'account.passkey_added',
      targetId: added.id,
    });

    expect(await ctx.db.accounts.removePasskey(stranger.id, added.id)).toBe(false);
    expect(await ctx.db.accounts.listPasskeys(user.id)).toHaveLength(1);
    expect(await ctx.db.accounts.removePasskey(user.id, added.id)).toBe(true);
    expect(await ctx.db.accounts.listPasskeys(user.id)).toEqual([]);
  });

  it('refuses the same credential twice', async () => {
    const user = await createUser(ctx.client);
    const input = passkey();
    await ctx.db.accounts.addPasskey(user.id, input);
    await expect(ctx.db.accounts.addPasskey(user.id, input)).rejects.toThrow();
  });

  it('starts a session that already counts as two factors', async () => {
    const user = await createUser(ctx.client);
    const added = await ctx.db.accounts.addPasskey(user.id, passkey());
    const session = newSession();
    const result = await ctx.db.accounts.createPasskeySession({
      passkeyId: added.id,
      counter: 3n,
      now: at,
      session,
    });
    expect(result.user.id).toBe(user.id);
    expect(
      await ctx.db.accounts.findActiveSession(session.tokenHash, minutes(1), DAY),
    ).toMatchObject({
      method: 'passkey',
      secondFactorAt: at,
    });
    await ctx.db.accounts.recordPasskeyUse(added.id, 4n, minutes(2));
    expect(await ctx.db.accounts.findPasskey(added.credentialId)).toMatchObject({
      counter: 4n,
      lastUsedAt: minutes(2),
    });
  });
});

describe('authenticator app', () => {
  it('counts only once confirmed and accepts each step once', async () => {
    const user = await createUser(ctx.client);
    expect(await ctx.db.accounts.findTotp(user.id)).toBeNull();
    expect(await ctx.db.accounts.startTotp(user.id, secret(), at)).toBe(true);
    // A second start replaces the unconfirmed secret.
    const replaced = secret();
    expect(await ctx.db.accounts.startTotp(user.id, replaced, at)).toBe(true);
    expect(await ctx.db.accounts.findTotp(user.id)).toEqual({
      secret: replaced,
      confirmedAt: null,
      lastStep: null,
    });
    expect(await ctx.db.accounts.useTotpStep(user.id, 100n)).toBe(false);
    expect(await ctx.db.accounts.factorsOf(user.id)).toEqual({ passkeys: 0, totp: false });

    expect(await ctx.db.accounts.confirmTotp(user.id, 100n, at, { requestId: 'req-totp' })).toBe(
      true,
    );
    expect(await ctx.db.accounts.confirmTotp(user.id, 101n, at)).toBe(false);
    expect(await ctx.db.accounts.factorsOf(user.id)).toEqual({ passkeys: 0, totp: true });
    expect(await ctx.db.accounts.startTotp(user.id, secret(), at)).toBe(false);

    expect(await ctx.db.accounts.useTotpStep(user.id, 100n)).toBe(false);
    expect(await ctx.db.accounts.useTotpStep(user.id, 99n)).toBe(false);
    expect(await ctx.db.accounts.useTotpStep(user.id, 101n)).toBe(true);
    expect(await ctx.db.accounts.useTotpStep(user.id, 101n)).toBe(false);

    expect(await ctx.db.accounts.removeTotp(user.id, { requestId: 'req-totp-off' })).toBe(true);
    expect(await ctx.db.accounts.removeTotp(user.id)).toBe(false);
    const actions = await ctx.client.auditLog.findMany({
      where: { actorUserId: user.id },
      orderBy: { occurredAt: 'asc' },
      select: { action: true },
    });
    expect(actions.map((entry) => entry.action)).toEqual([
      'account.totp_added',
      'account.totp_removed',
    ]);
  });

  it('removes an unconfirmed secret without an audit entry', async () => {
    const user = await createUser(ctx.client);
    await ctx.db.accounts.startTotp(user.id, secret(), at);
    expect(await ctx.db.accounts.removeTotp(user.id)).toBe(true);
    expect(await ctx.client.auditLog.count({ where: { actorUserId: user.id } })).toBe(0);
  });
});

describe('recovery codes (F-34)', () => {
  const passkey = () => ({
    credentialId: secret(),
    publicKey: secret(),
    counter: 0n,
    transports: ['internal'],
    deviceType: 'multiDevice' as const,
    backedUp: true,
  });
  const codes = (n = 10) => Array.from({ length: n }, () => secret());

  it('are issued once, used once each and renewed as a whole', async () => {
    const user = await createUser(ctx.client);
    const stranger = await createUser(ctx.client);
    const first = codes();
    expect(await ctx.db.accounts.recoveryCodesOf(user.id)).toEqual({
      left: 0,
      total: 0,
      createdAt: null,
    });
    expect(
      await ctx.db.accounts.issueFirstRecoveryCodes(user.id, first, at, { requestId: 'req-rc' }),
    ).toBe(true);
    // A second factor later brings no new codes.
    expect(await ctx.db.accounts.issueFirstRecoveryCodes(user.id, codes(), minutes(1))).toBe(false);
    expect(await ctx.db.accounts.recoveryCodesOf(user.id)).toEqual({
      left: 10,
      total: 10,
      createdAt: at,
    });

    const [one, two] = first;
    if (one === undefined || two === undefined) throw new Error('codes missing');
    // Only the own account's codes, each once.
    expect(await ctx.db.accounts.useRecoveryCode(stranger.id, one, minutes(2))).toBe(false);
    expect(await ctx.db.accounts.useRecoveryCode(user.id, one, minutes(2))).toBe(true);
    expect(await ctx.db.accounts.useRecoveryCode(user.id, one, minutes(3))).toBe(false);
    expect(await ctx.db.accounts.useRecoveryCode(user.id, secret(), minutes(3))).toBe(false);
    expect(await ctx.db.accounts.recoveryCodesOf(user.id)).toMatchObject({ left: 9, total: 10 });

    const renewed = codes();
    await ctx.db.accounts.renewRecoveryCodes(user.id, renewed, minutes(4));
    expect(await ctx.db.accounts.useRecoveryCode(user.id, two, minutes(5))).toBe(false);
    expect(await ctx.db.accounts.recoveryCodesOf(user.id)).toEqual({
      left: 10,
      total: 10,
      createdAt: minutes(4),
    });
    const actions = await ctx.client.auditLog.findMany({
      where: { actorUserId: user.id },
      orderBy: { occurredAt: 'asc' },
      select: { action: true, metadata: true },
    });
    expect(actions.map((entry) => entry.action)).toEqual([
      'account.recovery_codes_created',
      'account.recovery_code_used',
      'account.recovery_codes_renewed',
    ]);
    expect(actions[1]?.metadata).toEqual({ left: 9 });
  });

  it('confirm one session only when two use the same code at once', async () => {
    const user = await createUser(ctx.client);
    const [code] = codes(1);
    if (code === undefined) throw new Error('code missing');
    await ctx.db.accounts.issueFirstRecoveryCodes(user.id, [code], at);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => ctx.db.accounts.useRecoveryCode(user.id, code, minutes(1))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('go with the last second factor, and stay while one is left', async () => {
    const user = await createUser(ctx.client);
    const key = await ctx.db.accounts.addPasskey(user.id, passkey());
    expect(await ctx.db.accounts.startTotp(user.id, secret(), at)).toBe(true);
    expect(await ctx.db.accounts.confirmTotp(user.id, 1n, at)).toBe(true);
    await ctx.db.accounts.issueFirstRecoveryCodes(user.id, codes(), at);
    await ctx.db.accounts.removeTotp(user.id);
    expect((await ctx.db.accounts.recoveryCodesOf(user.id)).total).toBe(10);
    await ctx.db.accounts.removePasskey(user.id, key.id);
    expect((await ctx.db.accounts.recoveryCodesOf(user.id)).total).toBe(0);
  });

  it('are reset by support with every factor and session, written to the audit log', async () => {
    const user = await createUser(ctx.client);
    const admin = await createUser(ctx.client);
    await ctx.db.accounts.addPasskey(user.id, passkey());
    await ctx.db.accounts.startTotp(user.id, secret(), at);
    await ctx.db.accounts.confirmTotp(user.id, 1n, at);
    await ctx.db.accounts.issueFirstRecoveryCodes(user.id, codes(), at);
    const session = newSession();
    await ctx.client.session.create({
      data: {
        userId: user.id,
        tokenHash: Buffer.from(session.tokenHash),
        method: 'email_link',
        createdAt: at,
        lastSeenAt: at,
        expiresAt: session.expiresAt,
      },
    });

    expect(
      await ctx.db.accounts.resetSecondFactor(user.id, {
        actorUserId: admin.id,
        reason: 'Ausweis per Video geprüft',
        at: minutes(1),
        requestId: 'req-reset',
      }),
    ).toBe(true);
    expect(await ctx.db.accounts.factorsOf(user.id)).toMatchObject({ passkeys: 0, totp: false });
    expect((await ctx.db.accounts.recoveryCodesOf(user.id)).total).toBe(0);
    expect(await ctx.client.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    expect(
      await ctx.client.auditLog.findFirst({ where: { requestId: 'req-reset' } }),
    ).toMatchObject({
      actorUserId: admin.id,
      action: 'support.second_factor_reset',
      reason: 'Ausweis per Video geprüft',
      metadata: { passkeys: 1, totp: 1, recoveryCodes: 10, sessions: 1 },
    });
    expect(
      await ctx.db.accounts.resetSecondFactor(someUuid(), {
        actorUserId: admin.id,
        reason: 'Grund',
        at: minutes(2),
      }),
    ).toBe(false);
  });
});

describe('locked accounts (A-4)', () => {
  const passkey = () => ({
    credentialId: secret(),
    publicKey: secret(),
    counter: 0n,
    transports: ['internal'],
    deviceType: 'multiDevice' as const,
    backedUp: true,
  });

  async function lockUser(userId: string, kind: 'lock' | 'unlock' = 'lock') {
    const moderator = await ctx.client.user.create({
      data: { email: address(), platformRole: 'moderator' },
    });
    const change = kind === 'lock' ? ctx.db.moderation.lock : ctx.db.moderation.unlock;
    const result = await change({
      target: { type: 'user', id: userId },
      reason: 'Betrug mit fremden Zahlungsmitteln',
      actorUserId: moderator.id,
      now: minutes(10),
    });
    expect(result.status).toBe('done');
    return result;
  }

  it('ends every session at once and keeps them ended after an unlock', async () => {
    const { email, token, browser } = await link();
    const first = newSession();
    const signedIn = await ctx.db.accounts.signInWithLink({
      tokenHash: token,
      browserHash: browser,
      now: at,
      session: first,
    });
    if (signedIn.status !== 'signed_in') throw new Error('sign-in failed');
    const second = await link(email);
    const other = newSession();
    await ctx.db.accounts.signInWithLink({
      tokenHash: second.token,
      browserHash: second.browser,
      now: at,
      session: other,
    });
    expect(signedIn.user.lockedAt).toBeNull();

    const locked = await lockUser(signedIn.user.id);
    expect(locked).toMatchObject({ endedSessions: 2, closedReports: 0 });
    expect(await ctx.db.accounts.findActiveSession(first.tokenHash, minutes(11), DAY)).toBeNull();
    expect(await ctx.db.accounts.findActiveSession(other.tokenHash, minutes(11), DAY)).toBeNull();
    expect((await ctx.db.accounts.findUser(signedIn.user.id))?.lockedAt).toEqual(minutes(10));

    await lockUser(signedIn.user.id, 'unlock');
    expect((await ctx.db.accounts.findUser(signedIn.user.id))?.lockedAt).toBeNull();
    // An unlock gives no old session back.
    expect(await ctx.db.accounts.findActiveSession(first.tokenHash, minutes(12), DAY)).toBeNull();
  });

  it('refuses every way of signing in and keeps nothing of it', async () => {
    const email = address();
    const user = await ctx.client.user.create({ data: { email } });
    const key = await ctx.db.accounts.addPasskey(user.id, passkey());
    await lockUser(user.id);

    const fresh = await link(email);
    const session = newSession();
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: fresh.token,
        browserHash: fresh.browser,
        now: minutes(11),
        session,
      }),
    ).toEqual({ status: 'account_locked' });

    const subject = `sub-${someUuid()}`;
    expect(
      await ctx.db.accounts.signInWithOAuth({
        provider: 'apple',
        subject,
        email,
        emailVerified: true,
        locale: 'de-CH',
        now: minutes(11),
        session: newSession(),
      }),
    ).toEqual({ status: 'account_locked' });
    // The provider was not linked, so the refusal is all that happened.
    expect(await ctx.db.accounts.providersOf(user.id)).toEqual([]);

    await expect(
      ctx.db.accounts.createPasskeySession({
        passkeyId: key.id,
        counter: 1n,
        now: minutes(11),
        session: newSession(),
      }),
    ).rejects.toBeInstanceOf(AccountLockedError);
    expect(await ctx.db.accounts.findPasskey(key.credentialId)).toMatchObject({ counter: 0n });
    expect(await ctx.db.accounts.listSessions(user.id, minutes(11), DAY)).toEqual([]);
    expect(await ctx.db.accounts.findActiveSession(session.tokenHash, minutes(11), DAY)).toBeNull();

    // After the unlock the account signs in as before.
    await lockUser(user.id, 'unlock');
    const again = await link(email);
    expect(
      await ctx.db.accounts.signInWithLink({
        tokenHash: again.token,
        browserHash: again.browser,
        now: minutes(13),
        session: newSession(),
      }),
    ).toMatchObject({ status: 'signed_in', user: { id: user.id, lockedAt: null } });
  });

  it('lists the providers of an account', async () => {
    const email = address();
    await ctx.db.accounts.signInWithOAuth({
      provider: 'google',
      subject: `sub-${someUuid()}`,
      email,
      emailVerified: true,
      locale: 'de-CH',
      now: at,
      session: newSession(),
    });
    const result = await ctx.db.accounts.signInWithOAuth({
      provider: 'apple',
      subject: `sub-${someUuid()}`,
      email,
      emailVerified: true,
      locale: 'de-CH',
      now: at,
      session: newSession(),
    });
    if (result.status !== 'signed_in') throw new Error('sign-in failed');
    expect(await ctx.db.accounts.providersOf(result.user.id)).toEqual(['apple', 'google']);
  });
});

describe('platform roles from the command line (F-49)', () => {
  it('gives and takes a role, ends the sessions and writes it to the audit log', async () => {
    const { email, token, browser } = await link();
    const signedIn = await ctx.db.accounts.signInWithLink({
      tokenHash: token,
      browserHash: browser,
      now: minutes(1),
      session: newSession(),
    });
    if (signedIn.status !== 'signed_in') throw new Error(signedIn.status);
    const user = signedIn.user;
    const change = {
      email: email.toUpperCase(),
      reason: 'Neue Moderatorin ab Januar',
      operator: 'cli.staff',
      now: minutes(5),
    };
    const given = await ctx.db.accounts.setPlatformRole({ ...change, role: 'moderator' });
    expect(given).toEqual({
      status: 'changed',
      userId: user.id,
      before: null,
      endedSessions: 1,
    });
    expect((await ctx.db.accounts.findUser(user.id))?.platformRole).toBe('moderator');
    expect(await ctx.db.accounts.setPlatformRole({ ...change, role: 'moderator' })).toEqual({
      status: 'unchanged',
    });
    const taken = await ctx.db.accounts.setPlatformRole({
      ...change,
      role: null,
      reason: 'Hat das Team verlassen',
    });
    expect(taken).toMatchObject({ status: 'changed', before: 'moderator', endedSessions: 0 });
    expect(
      await ctx.db.accounts.setPlatformRole({ ...change, email: address(), role: 'admin' }),
    ).toEqual({ status: 'not_found' });

    const log = await ctx.client.auditLog.findMany({
      where: { action: 'staff.role_set', targetId: user.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(log.map((row) => [row.actorService, row.reason, row.metadata])).toEqual([
      [
        'cli.staff',
        'Neue Moderatorin ab Januar',
        { before: null, after: 'moderator', endedSessions: 1 },
      ],
      [
        'cli.staff',
        'Hat das Team verlassen',
        { before: 'moderator', after: null, endedSessions: 0 },
      ],
    ]);
  });
});

describe('database rules for sign-in records', () => {
  const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

  async function rawSession() {
    const user = await createUser(ctx.client);
    const id = someUuid();
    await sql(
      `INSERT INTO sessions (id, user_id, token_hash, method, expires_at)
       VALUES ($1, $2, $3, 'email_link', now() + interval '1 day')`,
      [id, user.id, Buffer.from(secret())],
    );
    return { id, user };
  }

  it('keeps a used link used and its content fixed (AE006)', async () => {
    const { token } = await link();
    const tokenHash = Buffer.from(token);
    await sql('UPDATE sign_in_links SET used_at = now() WHERE token_hash = $1', [tokenHash]);
    await expect(
      sql('UPDATE sign_in_links SET used_at = NULL WHERE token_hash = $1', [tokenHash]),
    ).rejects.toMatchObject({ code: 'AE006' });
    const fresh = await link();
    await expect(
      sql(
        "UPDATE sign_in_links SET email = 'x@example.test', used_at = now() WHERE token_hash = $1",
        [Buffer.from(fresh.token)],
      ),
    ).rejects.toMatchObject({ code: 'AE006' });
    await expect(
      sql(
        "UPDATE sign_in_links SET expires_at = expires_at + interval '1 day' WHERE token_hash = $1",
        [Buffer.from(fresh.token)],
      ),
    ).rejects.toMatchObject({ code: 'AE006' });
  });

  it('keeps a revoked session revoked and its owner fixed (AE006)', async () => {
    const { id } = await rawSession();
    const other = await createUser(ctx.client);
    await expect(
      sql('UPDATE sessions SET user_id = $2 WHERE id = $1', [id, other.id]),
    ).rejects.toMatchObject({
      code: 'AE006',
    });
    await expect(
      sql("UPDATE sessions SET expires_at = expires_at + interval '1 day' WHERE id = $1", [id]),
    ).rejects.toMatchObject({ code: 'AE006' });
    await sql('UPDATE sessions SET second_factor_at = now() WHERE id = $1', [id]);
    await expect(
      sql('UPDATE sessions SET second_factor_at = NULL WHERE id = $1', [id]),
    ).rejects.toMatchObject({
      code: 'AE006',
    });
    await sql('UPDATE sessions SET revoked_at = now() WHERE id = $1', [id]);
    await expect(
      sql('UPDATE sessions SET revoked_at = NULL WHERE id = $1', [id]),
    ).rejects.toMatchObject({
      code: 'AE006',
    });
    // Shortening and touching are allowed.
    await sql(
      "UPDATE sessions SET expires_at = now() + interval '1 hour', last_seen_at = now() WHERE id = $1",
      [id],
    );
  });

  it('checks formats and sizes', async () => {
    const user = await createUser(ctx.client);
    const cases: [string, unknown[]][] = [
      ["UPDATE users SET locale = 'fr' WHERE id = $1", [user.id]],
      [
        `INSERT INTO sessions (id, user_id, token_hash, method, expires_at)
         VALUES (gen_random_uuid(), $1, '\\x00', 'email_link', now() + interval '1 day')`,
        [user.id],
      ],
      [
        `INSERT INTO sessions (id, user_id, token_hash, method, expires_at)
         VALUES (gen_random_uuid(), $1, $2, 'passkey', now() + interval '1 day')`,
        [user.id, Buffer.from(secret())],
      ],
      [
        `INSERT INTO sessions (id, user_id, token_hash, method, created_at, expires_at)
         VALUES (gen_random_uuid(), $1, $2, 'email_link', now(), now() - interval '1 second')`,
        [user.id, Buffer.from(secret())],
      ],
      [
        `INSERT INTO sign_in_links (id, email, token_hash, browser_hash, locale, expires_at)
         VALUES (gen_random_uuid(), 'Gross@Example.test', $1, $2, 'de-CH', now() + interval '1 hour')`,
        [Buffer.from(secret()), Buffer.from(secret())],
      ],
      [
        `INSERT INTO sign_in_links (id, email, token_hash, browser_hash, locale, expires_at)
         VALUES (gen_random_uuid(), 'a@example.test', $1, $2, 'fr', now() + interval '1 hour')`,
        [Buffer.from(secret()), Buffer.from(secret())],
      ],
      [
        `INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports, device_type, backed_up)
         VALUES (gen_random_uuid(), $1, $2, $3, 0, '{}', 'laptop', false)`,
        [user.id, Buffer.from(secret()), Buffer.from(secret())],
      ],
      [
        `INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports, device_type, backed_up)
         VALUES (gen_random_uuid(), $1, $2, $3, -1, '{}', 'singleDevice', false)`,
        [user.id, Buffer.from(secret()), Buffer.from(secret())],
      ],
      [
        `INSERT INTO oauth_identities (id, user_id, provider, subject) VALUES (gen_random_uuid(), $1, 'google', ' ')`,
        [user.id],
      ],
    ];
    for (const [text, values] of cases) {
      await expect(sql(text, values), text).rejects.toMatchObject({ code: '23514' });
    }
  });
});
