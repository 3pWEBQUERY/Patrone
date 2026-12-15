import { isDeletedEmail } from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { writeAudit } from './audit.js';
import { AccountLockedError, isUniqueViolation, translateDbError } from './errors.js';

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
  readonly platformRole: 'admin' | 'moderator' | null;
  /** Locked by the platform moderation (A-4): no sign-in and no session. */
  readonly lockedAt: Date | null;
  /** Deleted on the person's request (F-15): the address is a placeholder. */
  readonly anonymizedAt: Date | null;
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
  /** `account_locked`: the moderation locked the account (A-4); nothing is kept. */
  | { readonly status: 'used' | 'expired' | 'unknown' | 'account_locked' };

export type OAuthSignIn =
  | {
      readonly status: 'signed_in';
      readonly user: AccountUser;
      readonly created: boolean;
      /** The provider account was linked to an existing account by its e-mail address. */
      readonly linked: boolean;
      readonly sessionId: string;
    }
  | { readonly status: 'email_missing' | 'email_unverified' | 'account_locked' };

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

export interface PlatformRoleChange {
  readonly email: string;
  readonly role: 'admin' | 'moderator' | null;
  readonly reason: string;
  /** Who ran the command, as the audit log names a service. */
  readonly operator: string;
  readonly now: Date;
}

export type PlatformRoleResult =
  | {
      readonly status: 'changed';
      readonly userId: string;
      readonly before: 'admin' | 'moderator' | null;
      readonly endedSessions: number;
    }
  | { readonly status: 'unchanged' | 'not_found' };

export interface SignInRecords {
  readonly sessions: readonly {
    readonly method: SignInMethod;
    readonly secondFactorAt: Date | null;
    readonly userAgent: string | null;
    readonly createdAt: Date;
    readonly lastSeenAt: Date;
    readonly expiresAt: Date;
    readonly revokedAt: Date | null;
  }[];
  readonly passkeys: readonly {
    readonly deviceType: string;
    readonly backedUp: boolean;
    readonly transports: readonly string[];
    readonly createdAt: Date;
    readonly lastUsedAt: Date | null;
  }[];
  readonly authenticatorApp: { readonly createdAt: Date; readonly confirmedAt: Date | null } | null;
  readonly linkedAccounts: readonly {
    readonly provider: OAuthProvider;
    /** The provider's id of the person (`sub`). */
    readonly subject: string;
    readonly createdAt: Date;
  }[];
  readonly signInLinks: readonly {
    readonly locale: string;
    readonly createdAt: Date;
    readonly expiresAt: Date;
    readonly usedAt: Date | null;
  }[];
}

export interface PurchaseAccount {
  readonly userId: string;
  readonly created: boolean;
}

/** Context written to the audit log with security changes. */
export interface AuditContext {
  readonly requestId?: string;
}

export interface Accounts {
  findUser(id: string): Promise<AccountUser | null>;
  findUserByEmail(email: string): Promise<AccountUser | null>;
  factorsOf(userId: string): Promise<SecondFactors>;
  /** The providers an account signs in with (support view, A-7). */
  providersOf(userId: string): Promise<OAuthProvider[]>;
  /** The name under the person's comments (F-46); null until chosen. */
  displayNameOf(userId: string): Promise<string | null>;
  /** Chooses or changes it; the name is checked and normalised by the caller. */
  setDisplayName(userId: string, displayName: string): Promise<void>;
  /**
   * Everything stored about how a person signs in, for their data export
   * (F-7, F-50): without tokens, keys and secrets, which are no use to them
   * and would sign someone in. Sign-in links count by the account's address.
   */
  signInRecordsOf(userId: string): Promise<SignInRecords | null>;
  /**
   * Gives or takes the platform role of an account (F-49 proposal 9: from the
   * command line only). A change ends the account's sessions, so that staff
   * sign in again with a second factor (F-07), and is written to the audit log.
   */
  setPlatformRole(change: PlatformRoleChange): Promise<PlatformRoleResult>;

  createSignInLink(link: {
    email: string;
    locale: Locale;
    tokenHash: Uint8Array;
    browserHash: Uint8Array;
    createdAt: Date;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  /** Uses a link once and signs in, creating the account on first use. */
  /**
   * Uses a sign-in link. Only in the browser that asked for it, unless
   * `confirmed`: then the person saw the address and chose to sign in here (F-33).
   */
  signInWithLink(input: {
    tokenHash: Uint8Array;
    browserHash: Uint8Array | null;
    confirmed?: boolean;
    now: Date;
    session: NewSession;
  }): Promise<LinkSignIn>;
  /**
   * The account a guest's purchase belongs to (F-55): the one with this
   * address, or a new one. Nobody is signed in. Null for the placeholder
   * address of a deleted account.
   */
  accountForPurchase(email: string, locale: Locale): Promise<PurchaseAccount | null>;
  signInWithOAuth(input: {
    provider: OAuthProvider;
    subject: string;
    email: string | null;
    emailVerified: boolean;
    locale: Locale;
    now: Date;
    session: NewSession;
  }): Promise<OAuthSignIn>;
  /**
   * A session after a passkey sign-in; it counts as two factors. Throws
   * `AccountLockedError` for a locked account.
   */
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

  /**
   * Stores the first recovery codes of an account (F-34), only if it has none
   * yet: right after its first second factor. False if it had codes already.
   */
  issueFirstRecoveryCodes(
    userId: string,
    codeHashes: readonly Uint8Array[],
    now: Date,
    context?: AuditContext,
  ): Promise<boolean>;
  /** Replaces all codes; the old ones stop working. Needs a second factor (API). */
  renewRecoveryCodes(
    userId: string,
    codeHashes: readonly Uint8Array[],
    now: Date,
    context?: AuditContext,
  ): Promise<void>;
  recoveryCodesOf(userId: string): Promise<RecoveryCodeStatus>;
  /** Uses a code once; false for an unknown or used one. */
  useRecoveryCode(
    userId: string,
    codeHash: Uint8Array,
    now: Date,
    context?: AuditContext,
  ): Promise<boolean>;
  /**
   * Support, after checking who the person is (F-34): removes every passkey,
   * the authenticator app and the recovery codes, and signs out every device.
   */
  resetSecondFactor(
    userId: string,
    by: { actorUserId: string; reason: string; at: Date } & AuditContext,
  ): Promise<boolean>;
}

export interface RecoveryCodeStatus {
  /** Codes still usable. */
  readonly left: number;
  readonly total: number;
  /** When the current codes were made; null without codes. */
  readonly createdAt: Date | null;
}

const USER_FIELDS = {
  id: true,
  email: true,
  locale: true,
  platformRole: true,
  lockedAt: true,
  anonymizedAt: true,
  createdAt: true,
} as const;

interface UserRow {
  id: string;
  email: string;
  locale: string;
  platformRole: 'admin' | 'moderator' | null;
  lockedAt: Date | null;
  anonymizedAt: Date | null;
  createdAt: Date;
}

function toUser(row: UserRow): AccountUser {
  return {
    id: row.id,
    email: row.email,
    locale: row.locale === 'en' ? 'en' : 'de-CH',
    platformRole: row.platformRole,
    lockedAt: row.lockedAt,
    anonymizedAt: row.anonymizedAt,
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

/**
 * Ends every session of an account inside the transaction of a lock (A-4),
 * so that an unlock does not bring an old session back.
 */
export async function revokeAllSessions(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<number> {
  const result = await tx.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
  return result.count;
}

/** The refusal of a locked account as the result of a sign-in. */
async function lockedAsStatus<T>(
  signIn: Promise<T>,
): Promise<T | { readonly status: 'account_locked' }> {
  try {
    return await signIn;
  } catch (error) {
    if (error instanceof AccountLockedError) return { status: 'account_locked' } as const;
    throw error;
  }
}

/**
 * A locked account cannot sign in (A-4), and neither can a deleted one
 * (F-15); the transaction is rolled back.
 */
function refuseLocked(user: UserRow): void {
  if (user.lockedAt !== null || user.anonymizedAt !== null) throw new AccountLockedError(user.id);
}

/**
 * Removes how a person signs in, inside the transaction of an account
 * deletion (F-15): sessions, passkeys, the authenticator app, the recovery
 * codes, Apple and Google, and the sign-in links sent to the address. Returns how many of
 * each went, for the audit log.
 */
export async function forgetSignIn(
  tx: Prisma.TransactionClient,
  user: { readonly id: string; readonly email: string },
): Promise<Record<'sessions' | 'passkeys' | 'totp' | 'recoveryCodes' | 'oauth' | 'links', number>> {
  const userId = user.id;
  const [sessions, passkeys, totp, recoveryCodes, oauth, links] = [
    await tx.session.deleteMany({ where: { userId } }),
    await tx.passkey.deleteMany({ where: { userId } }),
    await tx.totpFactor.deleteMany({ where: { userId } }),
    await tx.recoveryCode.deleteMany({ where: { userId } }),
    await tx.oAuthIdentity.deleteMany({ where: { userId } }),
    await tx.signInLink.deleteMany({ where: { email: normalizeEmail(user.email) } }),
  ];
  return {
    sessions: sessions.count,
    passkeys: passkeys.count,
    totp: totp.count,
    recoveryCodes: recoveryCodes.count,
    oauth: oauth.count,
    links: links.count,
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

/**
 * Without any second factor the codes confirm nothing (F-34): they go, and
 * the next first factor brings new ones.
 */
async function dropCodesWithoutFactor(tx: Prisma.TransactionClient, userId: string) {
  const [passkeys, totp] = await Promise.all([
    tx.passkey.count({ where: { userId } }),
    tx.totpFactor.count({ where: { userId, confirmedAt: { not: null } } }),
  ]);
  if (passkeys + totp === 0) await tx.recoveryCode.deleteMany({ where: { userId } });
}

/** Holds the account's row for the rest of the transaction, so its codes change one at a time. */
async function lockUser(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
}

const codeRows = (userId: string, codeHashes: readonly Uint8Array[], now: Date) =>
  codeHashes.map((hash) => ({ userId, codeHash: bytes(hash), createdAt: now }));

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

    async displayNameOf(userId) {
      const row = await client.user.findUnique({
        where: { id: userId },
        select: { displayName: true },
      });
      return row?.displayName ?? null;
    },

    async setDisplayName(userId, displayName) {
      // A deleted account keeps no name (users_anonymized_blank).
      await client.user.updateMany({
        where: { id: userId, anonymizedAt: null },
        data: { displayName },
      });
    },

    async findUserByEmail(email) {
      const row = await client.user.findUnique({
        where: { email: normalizeEmail(email) },
        select: USER_FIELDS,
      });
      return row ? toUser(row) : null;
    },

    factorsOf,

    async setPlatformRole({ email, role, reason, operator, now }) {
      return client.$transaction(async (tx) => {
        const user = await tx.user.findUnique({
          where: { email: normalizeEmail(email) },
          select: { id: true, platformRole: true },
        });
        if (user === null) return { status: 'not_found' } as const;
        if (user.platformRole === role) return { status: 'unchanged' } as const;
        await tx.user.update({ where: { id: user.id }, data: { platformRole: role } });
        const endedSessions = await revokeAllSessions(tx, user.id, now);
        await writeAudit(tx, {
          actor: { kind: 'service', name: operator },
          action: 'staff.role_set',
          target: { type: 'user', id: user.id },
          reason,
          metadata: { before: user.platformRole, after: role, endedSessions },
        });
        return {
          status: 'changed',
          userId: user.id,
          before: user.platformRole,
          endedSessions,
        } as const;
      });
    },

    async providersOf(userId) {
      const rows = await client.oAuthIdentity.findMany({
        where: { userId },
        select: { provider: true },
        orderBy: { provider: 'asc' },
      });
      return rows.map((row) => row.provider);
    },

    async signInRecordsOf(userId) {
      const user = await client.user.findUnique({ where: { id: userId }, select: { email: true } });
      if (user === null) return null;
      const oldestFirst = { createdAt: 'asc' } as const;
      const [sessions, passkeys, authenticatorApp, linkedAccounts, signInLinks] = await Promise.all(
        [
          client.session.findMany({
            where: { userId },
            select: {
              method: true,
              secondFactorAt: true,
              userAgent: true,
              createdAt: true,
              lastSeenAt: true,
              expiresAt: true,
              revokedAt: true,
            },
            orderBy: [oldestFirst, { id: 'asc' }],
          }),
          client.passkey.findMany({
            where: { userId },
            select: {
              deviceType: true,
              backedUp: true,
              transports: true,
              createdAt: true,
              lastUsedAt: true,
            },
            orderBy: [oldestFirst, { id: 'asc' }],
          }),
          client.totpFactor.findUnique({
            where: { userId },
            select: { createdAt: true, confirmedAt: true },
          }),
          client.oAuthIdentity.findMany({
            where: { userId },
            select: { provider: true, subject: true, createdAt: true },
            orderBy: [oldestFirst, { id: 'asc' }],
          }),
          client.signInLink.findMany({
            where: { email: user.email },
            select: { locale: true, createdAt: true, expiresAt: true, usedAt: true },
            orderBy: [oldestFirst, { id: 'asc' }],
          }),
        ],
      );
      return { sessions, passkeys, authenticatorApp, linkedAccounts, signInLinks };
    },

    async accountForPurchase(email, locale) {
      const address = normalizeEmail(email);
      if (isDeletedEmail(address)) return null;
      // A deleted account has the placeholder address (check constraint).
      const { user, created } = await signInTransaction((tx) => userForEmail(tx, address, locale));
      return { userId: user.id, created };
    },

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

    async signInWithLink({ tokenHash, browserHash, confirmed = false, now, session }) {
      return lockedAsStatus(
        signInTransaction(async (tx) => {
          // One statement decides who uses the link, so two clicks cannot both sign in.
          const used =
            browserHash === null && !confirmed
              ? 0
              : (
                  await tx.signInLink.updateMany({
                    where: {
                      tokenHash: bytes(tokenHash),
                      ...(confirmed || browserHash === null
                        ? {}
                        : { browserHash: bytes(browserHash) }),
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
          refuseLocked(user);
          const row = await tx.session.create({
            data: sessionData(user.id, 'email_link', session, now),
            select: { id: true },
          });
          return { status: 'signed_in', user: toUser(user), created, sessionId: row.id } as const;
        }),
      );
    },

    async signInWithOAuth({ provider, subject, email, emailVerified, locale, now, session }) {
      return lockedAsStatus(
        signInTransaction(async (tx) => {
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
          // Thrown inside the transaction, so a new link to the provider is not kept either.
          refuseLocked(user);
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
        }),
      );
    },

    async createPasskeySession({ passkeyId, counter, now, session }) {
      try {
        return await client.$transaction(async (tx) => {
          const passkey = await tx.passkey.update({
            where: { id: passkeyId },
            data: { counter, lastUsedAt: now },
            select: { user: { select: USER_FIELDS } },
          });
          refuseLocked(passkey.user);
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
          // A locked account has no session (A-4), whatever its cookie says;
          // a deleted one has none left (F-15).
          user: { lockedAt: null, anonymizedAt: null },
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
        await dropCodesWithoutFactor(tx, userId);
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
        await dropCodesWithoutFactor(tx, userId);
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

    async issueFirstRecoveryCodes(userId, codeHashes, now, context = {}) {
      return client.$transaction(async (tx) => {
        await lockUser(tx, userId);
        if ((await tx.recoveryCode.count({ where: { userId } })) > 0) return false;
        await tx.recoveryCode.createMany({ data: codeRows(userId, codeHashes, now) });
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'account.recovery_codes_created',
          target: { type: 'user', id: userId },
          reason: 'Wiederherstellungscodes erzeugt',
          ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
          metadata: { count: codeHashes.length },
        });
        return true;
      });
    },

    async renewRecoveryCodes(userId, codeHashes, now, context = {}) {
      await client.$transaction(async (tx) => {
        await lockUser(tx, userId);
        await tx.recoveryCode.deleteMany({ where: { userId } });
        await tx.recoveryCode.createMany({ data: codeRows(userId, codeHashes, now) });
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'account.recovery_codes_renewed',
          target: { type: 'user', id: userId },
          reason: 'Neue Wiederherstellungscodes erzeugt',
          ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
          metadata: { count: codeHashes.length },
        });
      });
    },

    async recoveryCodesOf(userId) {
      const rows = await client.recoveryCode.findMany({
        where: { userId },
        select: { createdAt: true, usedAt: true },
      });
      return {
        left: rows.filter((row) => row.usedAt === null).length,
        total: rows.length,
        createdAt: rows.length === 0 ? null : (rows[0]?.createdAt ?? null),
      };
    },

    async useRecoveryCode(userId, codeHash, now, context = {}) {
      return client.$transaction(async (tx) => {
        // One statement decides, so a code cannot confirm two sessions.
        const { count } = await tx.recoveryCode.updateMany({
          where: { userId, codeHash: bytes(codeHash), usedAt: null },
          data: { usedAt: now },
        });
        if (count === 0) return false;
        const left = await tx.recoveryCode.count({ where: { userId, usedAt: null } });
        await writeAudit(tx, {
          actor: { kind: 'user', userId },
          action: 'account.recovery_code_used',
          target: { type: 'user', id: userId },
          reason: 'Anmeldung mit Wiederherstellungscode bestätigt',
          ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
          metadata: { left },
        });
        return true;
      });
    },

    async resetSecondFactor(userId, by) {
      return client.$transaction(async (tx) => {
        await lockUser(tx, userId);
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { anonymizedAt: true },
        });
        if (user === null || user.anonymizedAt !== null) return false;
        const [passkeys, totp, codes, sessions] = [
          await tx.passkey.deleteMany({ where: { userId } }),
          await tx.totpFactor.deleteMany({ where: { userId } }),
          await tx.recoveryCode.deleteMany({ where: { userId } }),
          await tx.session.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: by.at },
          }),
        ];
        await writeAudit(tx, {
          actor: { kind: 'user', userId: by.actorUserId },
          action: 'support.second_factor_reset',
          target: { type: 'user', id: userId },
          reason: by.reason,
          ...(by.requestId === undefined ? {} : { requestId: by.requestId }),
          metadata: {
            passkeys: passkeys.count,
            totp: totp.count,
            recoveryCodes: codes.count,
            sessions: sessions.count,
          },
        });
        return true;
      });
    },
  };
}
