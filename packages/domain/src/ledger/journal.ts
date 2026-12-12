import { negate, type Money } from '../money/money';

/**
 * Chart of accounts, first version. It names the parts PRD section 9 books
 * for every payment: what reaches the payment processor, the payment fee, the
 * platform fee, the tax and the creator's share. Section 18 adds the posting
 * rules for payments, transfers and payouts; new accounts are added there.
 *
 * Amounts are signed: positive is a debit, negative a credit. The lines of
 * one journal add up to zero in every currency.
 */
export const LEDGER_ACCOUNTS = [
  'processor_balance',
  'payment_fee',
  'platform_fee',
  'tax_payable',
  'creator_payable',
] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];

/** Why a journal was posted. A `reversal` mirrors exactly one earlier journal. */
export const LEDGER_KINDS = [
  'payment',
  'refund',
  'dispute',
  'transfer',
  'payout',
  'reversal',
  // Section 22: the creator's share taken back from a sent transfer.
  'transfer_reversal',
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export interface JournalLine {
  readonly account: LedgerAccount;
  readonly amount: Money;
}

interface JournalBase {
  /** The creator the booking belongs to (tenant). */
  readonly creatorId: string;
  /**
   * Unique per booking, e.g. `stripe:evt_123:charge`. Posting the same key
   * twice books nothing the second time (criterion 10).
   */
  readonly idempotencyKey: string;
  /** When the booked event happened (e.g. the payment), in UTC. */
  readonly occurredAt: Date;
  readonly lines: readonly JournalLine[];
}

export interface Journal extends JournalBase {
  readonly kind: Exclude<LedgerKind, 'reversal'>;
}

export interface ReversalJournal extends JournalBase {
  readonly kind: 'reversal';
  /** The journal this one cancels. */
  readonly reversesId: string;
}

export type AnyJournal = Journal | ReversalJournal;

/** A journal as stored, with the id the ledger gave it. */
export interface PostedJournal extends JournalBase {
  readonly id: string;
  readonly kind: LedgerKind;
  readonly reversesId: string | null;
}

export class JournalError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'JournalError';
    this.code = code;
  }
}

export const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

/** Sum of the lines per currency. A balanced journal has only zeros. */
export function balanceByCurrency(lines: readonly JournalLine[]): Map<string, bigint> {
  const balances = new Map<string, bigint>();
  for (const { amount } of lines) {
    balances.set(amount.currency, (balances.get(amount.currency) ?? 0n) + amount.amount);
  }
  return balances;
}

/** Throws a `JournalError` unless the journal is complete and balanced. */
export function assertValidJournal(journal: AnyJournal): void {
  if (journal.creatorId.trim() === '') {
    throw new JournalError('creator_missing', 'A journal belongs to a creator');
  }
  const key = journal.idempotencyKey;
  if (key.trim() === '' || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new JournalError(
      'idempotency_key_invalid',
      `The idempotency key must have 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
    );
  }
  if (Number.isNaN(journal.occurredAt.getTime())) {
    throw new JournalError('occurred_at_invalid', 'occurredAt is not a valid date');
  }
  if (journal.lines.length < 2) {
    throw new JournalError('too_few_lines', 'A journal needs at least two lines');
  }
  for (const line of journal.lines) {
    if (!(LEDGER_ACCOUNTS as readonly string[]).includes(line.account)) {
      throw new JournalError('unknown_account', `Unknown account: ${line.account}`);
    }
    if (line.amount.amount === 0n) {
      throw new JournalError('zero_line', 'A line must not be zero');
    }
  }
  for (const [currency, balance] of balanceByCurrency(journal.lines)) {
    if (balance !== 0n) {
      throw new JournalError(
        'unbalanced',
        `Lines in ${currency} add up to ${balance.toString()} instead of zero`,
      );
    }
  }
}

function freeze<T extends AnyJournal>(journal: T): T {
  const copy: T = { ...journal, lines: Object.freeze([...journal.lines]) };
  return Object.freeze(copy);
}

/** Checks a booking and returns it frozen; throws a `JournalError` otherwise. */
export function buildJournal(input: Journal): Journal {
  if ((input.kind as LedgerKind) === 'reversal') {
    throw new JournalError('reversal_needs_original', 'Use buildReversal for a reversal');
  }
  if (!(LEDGER_KINDS as readonly string[]).includes(input.kind)) {
    throw new JournalError('unknown_kind', `Unknown kind: ${input.kind}`);
  }
  assertValidJournal(input);
  return freeze(input);
}

/**
 * Builds the booking that cancels `original`: the same lines in the same
 * order with the opposite sign. A reversal itself cannot be reversed; book
 * the original again instead.
 */
export function buildReversal(
  original: PostedJournal,
  { idempotencyKey, occurredAt }: { idempotencyKey: string; occurredAt: Date },
): ReversalJournal {
  if (original.kind === 'reversal' || original.reversesId !== null) {
    throw new JournalError('reversal_of_reversal', 'A reversal cannot be reversed');
  }
  const reversal: ReversalJournal = {
    kind: 'reversal',
    creatorId: original.creatorId,
    reversesId: original.id,
    idempotencyKey,
    occurredAt,
    lines: original.lines.map((line) => ({ account: line.account, amount: negate(line.amount) })),
  };
  assertValidJournal(reversal);
  return freeze(reversal);
}
