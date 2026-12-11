import {
  assertValidJournal,
  buildReversal,
  money,
  type AnyJournal,
  type JournalLine,
  type LedgerAccount,
  type PostedJournal,
} from '@aera/domain';
import type { Database } from './database.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import type { TenantDb } from './tenant.js';

/**
 * Writes bookings to the ledger. A booking and all its lines are inserted in
 * one database transaction; the database refuses it at commit unless the
 * lines add up to zero per currency, and refuses any later change.
 */

export type PostResult =
  /** Booked now. */
  | { readonly status: 'posted'; readonly journal: PostedJournal }
  /** The same booking was already there (e.g. a webhook delivered twice). */
  | { readonly status: 'duplicate'; readonly journal: PostedJournal };

export class LedgerError extends Error {
  readonly code: 'idempotency_conflict' | 'already_reversed' | 'not_found';

  constructor(code: LedgerError['code'], message: string) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
  }
}

const IDEMPOTENCY_INDEX = 'ledger_transactions_idempotency_key_key';
const REVERSAL_INDEX = 'ledger_transactions_reverses_id_key';

interface StoredTransaction {
  id: string;
  creatorId: string;
  kind: PostedJournal['kind'];
  idempotencyKey: string;
  reversesId: string | null;
  occurredAt: Date;
  entries: { line: number; account: LedgerAccount; amount: bigint; currency: string }[];
}

function toPosted(row: StoredTransaction): PostedJournal {
  return {
    id: row.id,
    creatorId: row.creatorId,
    kind: row.kind,
    idempotencyKey: row.idempotencyKey,
    reversesId: row.reversesId,
    occurredAt: row.occurredAt,
    lines: [...row.entries]
      .sort((a, b) => a.line - b.line)
      .map((entry) => ({ account: entry.account, amount: money(entry.amount, entry.currency) })),
  };
}

const withEntries = {
  entries: {
    orderBy: { line: 'asc' },
    select: { line: true, account: true, amount: true, currency: true },
  },
} as const;

function sameLines(a: readonly JournalLine[], b: readonly JournalLine[]): boolean {
  return (
    a.length === b.length &&
    a.every((line, index) => {
      const other = b[index];
      return (
        other !== undefined &&
        line.account === other.account &&
        line.amount.amount === other.amount.amount &&
        line.amount.currency === other.amount.currency
      );
    })
  );
}

/** True if a stored booking is the same booking as the one being posted. */
function isSameBooking(stored: PostedJournal, journal: AnyJournal): boolean {
  const reversesId = journal.kind === 'reversal' ? journal.reversesId : null;
  return (
    stored.kind === journal.kind &&
    stored.creatorId === journal.creatorId &&
    stored.reversesId === reversesId &&
    stored.occurredAt.getTime() === journal.occurredAt.getTime() &&
    sameLines(stored.lines, journal.lines)
  );
}

async function findByKey(tenant: TenantDb, idempotencyKey: string): Promise<PostedJournal | null> {
  const row = await tenant.ledgerTransaction.findFirst({
    where: { idempotencyKey },
    include: withEntries,
  });
  return row ? toPosted(row) : null;
}

/**
 * Books a journal built with `buildJournal` or `buildReversal`. Posting the
 * same journal again returns the stored one and books nothing. Posting a
 * different journal under a key that is already used is refused.
 */
export async function postJournal(db: Database, journal: AnyJournal): Promise<PostResult> {
  assertValidJournal(journal);
  const tenant = db.forCreator(journal.creatorId);

  // A repeated delivery is the common case for webhooks; answer it without
  // provoking a failed insert.
  const existing = await findByKey(tenant, journal.idempotencyKey);
  if (existing) return duplicateOrConflict(existing, journal);

  try {
    const row = await tenant.ledgerTransaction.create({
      data: {
        creatorId: tenant.creatorId,
        kind: journal.kind,
        idempotencyKey: journal.idempotencyKey,
        reversesId: journal.kind === 'reversal' ? journal.reversesId : null,
        occurredAt: journal.occurredAt,
        entries: {
          create: journal.lines.map((line, index) => ({
            line: index + 1,
            account: line.account,
            amount: line.amount.amount,
            currency: line.amount.currency,
          })),
        },
      },
      include: withEntries,
    });
    return { status: 'posted', journal: toPosted(row) };
  } catch (error) {
    if (isUniqueViolation(error, IDEMPOTENCY_INDEX)) {
      // Another delivery of the same event won the race.
      const winner = await findByKey(tenant, journal.idempotencyKey);
      if (winner) return duplicateOrConflict(winner, journal);
      throw new LedgerError(
        'idempotency_conflict',
        'The idempotency key is already used by another creator',
      );
    }
    if (isUniqueViolation(error, REVERSAL_INDEX)) {
      throw new LedgerError('already_reversed', 'This booking has already been reversed');
    }
    throw translateDbError(error);
  }
}

function duplicateOrConflict(stored: PostedJournal, journal: AnyJournal): PostResult {
  if (!isSameBooking(stored, journal)) {
    throw new LedgerError(
      'idempotency_conflict',
      `Key ${journal.idempotencyKey} is already used for a different booking`,
    );
  }
  return { status: 'duplicate', journal: stored };
}

/** Reads one booking of a creator, or null if this creator has none with that id. */
export async function loadJournal(tenant: TenantDb, id: string): Promise<PostedJournal | null> {
  const row = await tenant.ledgerTransaction.findUnique({ where: { id }, include: withEntries });
  return row ? toPosted(row) : null;
}

/** Cancels a booking with its exact mirror image. */
export async function reverseJournal(
  db: Database,
  input: {
    readonly creatorId: string;
    readonly journalId: string;
    readonly idempotencyKey: string;
    readonly occurredAt: Date;
  },
): Promise<PostResult> {
  const original = await loadJournal(db.forCreator(input.creatorId), input.journalId);
  if (!original) throw new LedgerError('not_found', 'No such booking for this creator');
  const reversal = buildReversal(original, {
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
  });
  return postJournal(db, reversal);
}

/** Balance per account and currency of one creator: debits minus credits. */
export async function accountBalances(
  tenant: TenantDb,
): Promise<{ account: LedgerAccount; currency: string; balance: bigint }[]> {
  const groups = await tenant.ledgerEntry.groupBy({
    by: ['account', 'currency'],
    _sum: { amount: true },
    orderBy: [{ account: 'asc' }, { currency: 'asc' }],
  });
  return groups.map((group) => ({
    account: group.account,
    currency: group.currency,
    balance: group._sum.amount ?? 0n,
  }));
}
