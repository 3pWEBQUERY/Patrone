import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { writeAudit } from './audit.js';
import { isUniqueViolation, translateDbError } from './errors.js';

/**
 * Accounts and sign-in (PRD F-1, section 12). The only module that reads or
 * writes sessions, sign-in links, passkeys, authenticator apps and linked
 * Apple or Google accounts; a test in apps/api checks that.
 *
 * Secrets never reach this module in plain text: tokens arrive as SHA-256
 * hashes, the authenticator secret arrives encrypted. Every function that
 * acts for a user takes that user's id and touches nothing else.
 */

export type Locale = 'de-CH' | 'en';
export type SignInMethod = 'email_link' | 'passkey' | 'apple' | 'google';
export type OAuthProvider = 'apple' | 'google';

export interface AccountUser {
  readonly id: string;
  readonly email: string;
  readonly locale: Locale;
  readonly platformRole: 'admin' | null;
  readonly createdAt: Date;
}

export interface SecondFactors {
  readonly passkeys: number;
  /** An authenticator app whose first code was entered. */
  readonly totp: boolean;
}

export interface NewSession {
  /** SHA-256 of the cookie value. */
  readonly tokenHash: Uint8Array;
  readonly expiresAt: Date;
  readonly userAgent: string | null;
}

export interface ActiveSession {
  readonly id: string;
  readonly method: SignInMethod;
  readonly secondFactorAt: Date | null;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly user: AccountUser;
  readonly factors: SecondFactors;
}

export interface SessionSummary {
  readonly id: string;
  readonly method: SignInMethod;
  readonly userAgent: string | null;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
}

export type LinkSignIn =
  | {
      readonly status: 'signed_in';
      readonly user: AccountUser;
      readonly created: boolean;
      readonly sessionId: string;
    }
  | { readonly status: 'other_browser'; readonly email: string }
  | { readonly status: 'used' | 'expired' | 'unknown' };

export type OAuthSignIn =
  | {
      readonly status: 'signed_in';
      readonly user: AccountUser;
      readonly created: boolean;
      /** The provider account was linked to an existing account by its e-mail address. */
      readonly linked: boolean;
      readonly sessionId: string;
    }
  | { readonly status: 'email_missing' | 'email_unverified' };

export interface StoredPasskey {
  readonly id: string;
  readonly userId: string;
  readonly credentialId: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly counter: bigint;
  readonly transports: readonly string[];
  readonly deviceType: 'singleDevice' | 'multiDevice';
  readonly backedUp: boolean;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
}

export type NewPasskey = Omit<StoredPasskey, 'id' | 'userId' | 'createdAt' | 'lastUsedAt'>;

export interface StoredTotp {
  readonly secret: Uint8Array;
  readonly confirmedAt: Date | null;
  readonly lastStep: bigint | null;
}

/** Context written to the audit log with security changes. */
export interface AuditContext {
  readonly requestId?: string;
}

export interface Accounts {
  findUser(id: string): Promise<AccountUser | null>;
  findUserByEmail(email: string): Promise<AccountUser | null>;
  factorsOf(userId: string): Promise<SecondFactors>;

  createSignInLink(link: {
    email: string;
    locale: Locale;
    tokenHash: Uint8Array;
    browserHash: Uint8Array;
    createdAt: Date;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  /** Uses a link once and signs in, creating the account on first use. */
  signInWithLink(input: {
    tokenHash: Uint8Array;
    browserHash: Uint8Array | null;
    now: Date;
    session: NewSession;
  }): Promise<LinkSignIn>;
  signInWithOAuth(input: {
    provider: OAuthProvider;
    subject: string;
    email: string | null;
    emailVerified: boolean;
    locale: Locale;
    now: Date;
    session: NewSession;
  }): Promise<OAuthSignIn>;
  /** A session after a passkey sign-in; it counts as two factors. */
  createPasskeySession(input: {
    passkeyId: string;
    counter: bigint;
    now: Date;
    session: NewSession;
  }): Promise<{ user: AccountUser; sessionId: string }>;

  /** The session behind a cookie, if it is neither revoked, expired nor idle too long. */
  findActiveSession(
    tokenHash: Uint8Array,
    now: Date,
    idleTimeoutMs: number,
  ): Promise<ActiveSession | null>;
  touchSession(sessionId: string, now: Date): Promise<void>;
  confirmSecondFactor(sessionId: string, now: Date): Promise<void>;
  listSessions(userId: string, now: Date, idleTimeoutMs: number): Promise<SessionSummary[]>;
  revokeSession(userId: string, sessionId: string, now: Date): Promise<boolean>;
  /** Signs out every other device (or all of them); written to the audit log. */
  revokeSessions(
    userId: string,
    input: { keep: string | null; now: Date; reason: string } & AuditContext,
  ): Promise<number>;

  listPasskeys(userId: string): Promise<StoredPasskey[]>;
  findPasskey(credentialId: Uint8Array): Promise<StoredPasskey | null>;
  addPasskey(userId: string, passkey: NewPasskey, context?: AuditContext): Promise<StoredPasskey>;
  /** Records a successful second-factor check with a passkey. */
  recordPasskeyUse(passkeyId: string, counter: bigint, now: Date): Promise<void>;
  removePasskey(userId: string, passkeyId: string, context?: AuditContext): Promise<boolean>;

  findTotp(userId: string): Promise<StoredTotp | null>;
  /** Stores a new, unconfirmed secret; refuses if a confirmed one exists. */
  startTotp(userId: string, encryptedSecret: Uint8Array, now: Date): Promise<boolean>;
  /** Marks the app as set up with its first accepted step. */
  confirmTotp(userId: string, step: bigint, now: Date, context?: AuditContext): Promise<boolean>;
  /** Accepts a step once; false if this or a later step was used before. */
  useTotpStep(userId: string, step: bigint): Promise<boolean>;
  removeTotp(userId: string, context?: AuditContext): Promise<boolean>;
}

const USER_FIELDS = {
  id: true,
  email: true,
  locale: true,
  platformRole: true,
  createdAt: true,
} as const;

interface UserRow {
  id: string;
  email: string;
  locale: string;
  platformRole: 'admin' | null;
  createdAt: Date;
}

function toUser(row: UserRow): AccountUser {
  return {
    id: row.id,
    email: row.email,
    locale: row.locale === 'en' ? 'en' : 'de-CH',
    platformRole: row.platformRole,
    createdAt: row.createdAt,
  };
}

const bytes = (value: Uint8Array) => new Uint8Array(value);

function toPasskey(row: {
  id: string;
  userId: string;
  credentialId: Uint8Array;
  publicKey: Uint8Array;
  counter: bigint;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
}): StoredPasskey {
  return {
    ...row,
    credentialId: bytes(row.credentialId),
    publicKey: bytes(row.publicKey),
    deviceType: row.deviceType === 'multiDevice' ? 'multiDevice' : 'singleDevice',
  };
}

const sessionData = (userId: string, method: SignInMethod, session: NewSession, now: Date) => ({
  userId,
  tokenHash: bytes(session.tokenHash),
  method,
  secondFactorAt: method === 'passkey' ? now : null,
  userAgent: session.userAgent === null ? null : session.userAgent.slice(0, 300),
  createdAt: now,
  lastSeenAt: now,
  expiresAt: session.expiresAt,
});

const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function createAccounts(client: PrismaClient): Accounts {
  /** Finds or creates the account of an address; safe against parallel sign-ups. */
  async function userForEmail(
    tx: Prisma.TransactionClient,
    email: string,
    locale: Locale,
  ): Promise<{ user: UserRow; created: boolean }> {
    const existing = await tx.user.findUnique({ where: { email }, select: USER_FIELDS });
    if (existing) return { user: existing, created: false };
    const user = await tx.user.create({ data: { email, locale }, select: USER_FIELDS });
    return { user, created: true };
  }

  /** Runs a sign-in transaction; a parallel sign-up of the same address is retried once. */
  async function signInTransaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await client.$transaction(work);
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) return client.$transaction(work);
      throw translateDbError(error);
    }
  }

  async function factorsOf(userId: string): Promise<SecondFactors> {
    const [passkeys, totp] = await Promise.all([
      client.passkey.count({ where: { userId } }),
      client.totpFactor.findFirst({
        where: { userId, confirmedAt: { not: null } },
        select: { userId: true },
      }),
    ]);
    return { passkeys, totp: totp !== null };
  }

  return {
    async findUser(id) {
      const row = await client.user.findUnique({ where: { id }, select: USER_FIELDS });
      return row ? toUser(row) : null;
    },

    async findUserByEmail(email) {
      const row = await client.user.findUnique({
        where: { email: normalizeEmail(email) },
        select: USER_FIELDS,
      });
      return row ? toUser(row) : null;
    },

    factorsOf,

    async createSignInLink(link) {
      try {
        return await client.signInLink.create({
          data: {
            email: normalizeEmail(link.email),
            locale: link.locale,
            tokenHash: bytes(link.tokenHash),
            browserHash: bytes(link.browserHash),
            createdAt: link.createdAt,
            expiresAt: link.expiresAt,
          },
          select: { id: true },
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },

    async signInWithLink({ tokenHash, browserHash, now, session }) {
      return signInTransaction(async (tx) => {
        // One statement decides who uses the link, so two clicks cannot both sign in.
        const used =
          browserHash === null
            ? 0
            : (
                await tx.signInLink.updateMany({
                  where: {
                    tokenHash: bytes(tokenHash),
                    browserHash: bytes(browserHash),
                    usedAt: null,
                    expiresAt: { gt: now },
                  },
                  data: { usedAt: now },
                })
              ).count;
        const link = await tx.signInLink.findUnique({
          where: { tokenHash: bytes(tokenHash) },
          select: { email: true, locale: true, usedAt: true, expiresAt: true },
        });
        if (link === null) return { status: 'unknown' } as const;
        if (used === 0) {
          if (link.usedAt !== null) return { status: 'used' } as const;
          if (link.expiresAt <= now) return { status: 'expired' } as const;
          return { status: 'other_browser', email: link.email } as const;
        }
        const { user, created } = await userForEmail(
          tx,
          link.email,
          link.locale === 'en' ? 'en' : 'de-CH',
        );
        const row = await tx.session.create({
          data: sessionData(user.id, 'email_link', session, now),
          select: { id: true },
        });
        return { status: 'signed_in', user: toUser(user), created, sessionId: row.id } as const;
      });
    },

    async signInWithOAuth({ provider, subject, email, emailVerified, locale, now, session }) {
      return signInTransaction(async (tx) => {
        const identity = await tx.oAuthIdentity.findUnique({
          where: { provider_subject: { provider, subject } },
          select: { user: { select: USER_FIELDS } },
        });
        let user: UserRow;
        let created = false;
        let linked = false;
        if (identity) {
          user = identity.user;
        } else {
          if (email === null || email.trim() === '') return { status: 'email_missing' } as const;
          // Only an address the provider has confirmed may join an existing account.
          if (!emailVerified) return { status: 'email_unverified' } as const;
          const found = await userForEmail(tx, normalizeEmail(email), locale);
          user = found.user;
          created = found.created;
          linked = !found.created;
          await tx.oAuthIdentity.create({ data: { userId: user.id, provider, subject } });
          if (linked) {
            await writeAudit(tx, {
              actor: { kind: 'user', userId: user.id },
              action: 'account.oauth_linked',
              target: { type: 'user', id: user.id },
              reason: `Anmeldung mit ${provider === 'apple' ? 'Apple' : 'Google'} über die bestätigte E-Mail-Adresse`,
              metadata: { provider },
            });
          }
        }
        const row = await tx.session.create({
          data: sessionData(user.id, provider, session, now),
          select: { id: true },
        });
        return {
          status: 'signed_in',
          user: toUser(user),
          created,
          linked,
          sessionId: row.id,
        } as const;
      });
    },

    async createPasskeySession({ passkeyId, counter, now, session }) {
      try {
        return await client.$transaction(async (tx) => {
          const passkey = await tx.passkey.update({
            where: { id: passkeyId },
            data: { counter, lastUsedAt: now },
            select: { user: { select: USER_FIELDS } },
          });
          const row = await tx.session.create({
            data: sessionData(passkey.user.id, 'passkey', session, now),
            select: { id: true },
          });
          return { user: toUser(passkey.user), sessionId: row.id };
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },

    async findActiveSession(tokenHash, now, idleTimeoutMs) {
      const row = await client.session.findFirst({
        where: {
          tokenHash: bytes(tokenHash),
          revokedAt: null,
          expiresAt: { gt: now },
          lastSeenAt: { gt: new Date(now.getTime() - idleTimeoutMs) },
        },
        select: {
          id: true,
          method: true,
          secondFactorAt: true,
          createdAt: true,
          lastSeenAt: true,
          expiresAt: true,
          user: { select: USER_FIELDS },
        },
      });
      if (!row) return null;
      return { ...row, user: toUser(row.user), factors: await factorsOf(row.user.id) };
    },

    async touchSession(sessionId, now) {
      await client.session.updateMany({
        where: { id: sessionId, revokedAt: null, lastSeenAt: { lt: now } },
        data: { lastSeenAt: now },
      });
    },

    async confirmSecondFactor(sessionId, now) {
      await client.session.updateMany({
        where: { id: sessionId, revokedAt: null, secondFactorAt: null },
        data: { secondFactorAt: now },
      });
    },

    async listSessions(userId, now, idleTimeoutMs) {
      return client.session.findMany({
        where: {
          userId,
          revokedAt: null,
          expiresAt: { gt: now },
          lastSeenAt: { gt: new Date(now.getTime() - idleTimeoutMs) },
        },
        select: { id: true, method: true, userAgent: true, createdAt: true, lastSeenAt: true },
        orderBy: { lastSeenAt: 'desc' },
      });
    },

    async revokeSession(userId, sessionId, now) {
      const result = await client.session.updateMany({
        where: { id: sessionId, userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return result.count === 1;
    },

    async revokeSessions(userId, { keep, now, reason, requestId }) {
      return client.$transaction(async (tx) => {
        const result = await tx.session.updateMany({
          where: { userId, revokedAt: null, ...(keep === null ? {} : { id: { not: keep } }) },
          data: { revokedAt: now },
        });
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'account.sessions_revoked',
          target: { type: 'user', id: userId },
          reason,
          ...(requestId === undefined ? {} : { requestId }),
          metadata: { count: result.count, keptCurrent: keep !== null },
        });
        return result.count;
      });
    },

    async listPasskeys(userId) {
      const rows = await client.passkey.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      });
      return rows.map(toPasskey);
    },

    async findPasskey(credentialId) {
      const row = await client.passkey.findUnique({ where: { credentialId: bytes(credentialId) } });
      return row ? toPasskey(row) : null;
    },

    async addPasskey(userId, passkey, context = {}) {
      try {
        return await client.$transaction(async (tx) => {
          const row = await tx.passkey.create({
            data: {
              userId,
              credentialId: bytes(passkey.credentialId),
              publicKey: bytes(passkey.publicKey),
              counter: passkey.counter,
              transports: [...passkey.transports],
              deviceType: passkey.deviceType,
              backedUp: passkey.backedUp,
            },
          });
          await writeAudit(tx, {
            actor: { kind: 'user', userId },
            action: 'account.passkey_added',
            target: { type: 'passkey', id: row.id },
            reason: 'Passkey hinzugefügt',
            ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
            metadata: { deviceType: passkey.deviceType, backedUp: passkey.backedUp },
          });
          return toPasskey(row);
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },

    async recordPasskeyUse(passkeyId, counter, now) {
      await client.passkey.update({ where: { id: passkeyId }, data: { counter, lastUsedAt: now } });
    },

    async removePasskey(userId, passkeyId, context = {}) {
      return client.$transaction(async (tx) => {
        const result = await tx.passkey.deleteMany({ where: { id: passkeyId, userId } });
        if (result.count === 0) return false;
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'account.passkey_removed',
          target: { type: 'passkey', id: passkeyId },
          reason: 'Passkey entfernt',
          ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
        });
        return true;
      });
    },

    async findTotp(userId) {
      const row = await client.totpFactor.findUnique({
        where: { userId },
        select: { secret: true, confirmedAt: true, lastStep: true },
      });
      return row ? { ...row, secret: bytes(row.secret) } : null;
    },

    async startTotp(userId, encryptedSecret, now) {
      return client.$transaction(async (tx) => {
        const existing = await tx.totpFactor.findUnique({
          where: { userId },
          select: { confirmedAt: true },
        });
        if (existing?.confirmedAt) return false;
        await tx.totpFactor.upsert({
          where: { userId },
          create: { userId, secret: bytes(encryptedSecret), createdAt: now },
          update: { secret: bytes(encryptedSecret), lastStep: null, createdAt: now },
        });
        return true;
      });
    },

    async confirmTotp(userId, step, now, context = {}) {
      return client.$transaction(async (tx) => {
        const result = await tx.totpFactor.updateMany({
          where: { userId, confirmedAt: null },
          data: { confirmedAt: now, lastStep: step },
        });
        if (result.count === 0) return false;
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'account.totp_added',
          target: { type: 'user', id: userId },
          reason: 'Authenticator-App eingerichtet',
          ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
        });
        return true;
      });
    },

    async useTotpStep(userId, step) {
      const result = await client.totpFactor.updateMany({
        where: {
          userId,
          confirmedAt: { not: null },
          OR: [{ lastStep: null }, { lastStep: { lt: step } }],
        },
        data: { lastStep: step },
      });
      return result.count === 1;
    },

    async removeTotp(userId, context = {}) {
      return client.$transaction(async (tx) => {
        const existing = await tx.totpFactor.findUnique({
          where: { userId },
          select: { confirmedAt: true },
        });
        if (!existing) return false;
        await tx.totpFactor.delete({ where: { userId } });
        if (existing.confirmedAt) {
          await writeAudit(tx, {
            actor: { kind: 'user', userId },
            action: 'account.totp_removed',
            target: { type: 'user', id: userId },
            reason: 'Authenticator-App entfernt',
            ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
          });
        }
        return true;
      });
    },
  };
}
