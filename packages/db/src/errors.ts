import { Prisma } from './generated/prisma/client.js';

/** SQLSTATE codes the hand-written rules of the migrations raise. */
export const DB_RULE_CODES = {
  appendOnly: 'AE001',
  unbalanced: 'AE002',
  reversalMismatch: 'AE003',
  closedBooking: 'AE004',
  entitlementChange: 'AE005',
  signInRecord: 'AE006',
  mediaChange: 'AE007',
  pageMedia: 'AE008',
  priceChange: 'AE009',
  guardianConsentChange: 'AE010',
  tierKindChange: 'AE011',
  freeTierPrice: 'AE012',
  productFile: 'AE013',
  exchangeRateChange: 'AE014',
  postContent: 'AE015',
  postRule: 'AE016',
  postKindChange: 'AE017',
  reportChange: 'AE018',
  lockChange: 'AE019',
  orderChange: 'AE020',
  licenseKeyHeld: 'AE021',
  membershipChange: 'AE022',
  seatTaken: 'AE023',
  tierHasMembers: 'AE024',
  closureChange: 'AE025',
  inboxChange: 'AE026',
  templateLimit: 'AE027',
  streamAlertChange: 'AE028',
  payoutControlChange: 'AE029',
  commentChange: 'AE031',
  pinnedPostsFull: 'AE032',
  followChange: 'AE033',
  tierClosureChange: 'AE034',
  appealChange: 'AE035',
  saleOriginChange: 'AE036',
  promoCodeChange: 'AE037',
  promoUnavailable: 'AE038',
  forumChange: 'AE039',
  chatChange: 'AE040',
} as const;

export type DbRule = keyof typeof DB_RULE_CODES;

/**
 * A rule of the database refused a write. Always a bug or an attack, but
 * for `seatTaken` and `tierHasMembers`: those answer a fan or a creator
 * who came second (E-1, F-63).
 */
export class DbRuleViolation extends Error {
  readonly rule: DbRule;
  readonly sqlState: string;

  constructor(rule: DbRule, sqlState: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DbRuleViolation';
    this.rule = rule;
    this.sqlState = sqlState;
  }
}

/**
 * A sign-in of an account the platform moderation locked (A-4). Nothing of
 * the sign-in is kept; the person learns why from the e-mail of the lock.
 */
export class AccountLockedError extends Error {
  readonly userId: string;

  constructor(userId: string) {
    super('The account is locked');
    this.name = 'AccountLockedError';
    this.userId = userId;
  }
}

/** A query in a creator context tried to reach another creator's data. */
export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantScopeError';
  }
}

interface AdapterCause {
  originalCode?: string;
  originalMessage?: string;
  kind?: string;
  constraint?: { index?: string; fields?: string[] };
}

function adapterCause(error: unknown): AdapterCause | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = error.meta as { driverAdapterError?: { cause?: AdapterCause } } | undefined;
  return meta?.driverAdapterError?.cause;
}

/** True if the error is a unique violation of the named index. */
export function isUniqueViolation(error: unknown, index: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  return adapterCause(error)?.constraint?.index === index;
}

/**
 * True if a check of a trigger refused the write with a message like this
 * one (SQLSTATE 23514, which the migrations also use for plain checks).
 */
export function isCheckViolation(error: unknown, message: RegExp): boolean {
  const cause = adapterCause(error);
  return cause?.originalCode === '23514' && message.test(cause.originalMessage ?? '');
}

/** Turns a refusal by one of the database rules into a `DbRuleViolation`. */
export function translateDbError(error: unknown): unknown {
  const cause = adapterCause(error);
  const code = cause?.originalCode;
  if (code === undefined) return error;
  for (const [rule, sqlState] of Object.entries(DB_RULE_CODES) as [DbRule, string][]) {
    if (code === sqlState) {
      return new DbRuleViolation(
        rule,
        sqlState,
        cause?.originalMessage ?? 'Database rule violated',
        {
          cause: error,
        },
      );
    }
  }
  return error;
}
