import {
  buildJournal,
  JournalError,
  type Journal,
  type JournalLine,
  type LedgerAccount,
} from '../ledger/journal';
import { allocate, money, negate, type Money } from '../money/money';
import { PaymentRuleError, type PaymentSplit } from './postings';

/**
 * Refunds and disputes (PRD section 9, criterion 9, F-67).
 *
 * The platform charged the fan and transferred the creator's share
 * (separate charges and transfers). A refund or a dispute takes money back
 * from the platform's balance; the platform then takes the creator's share
 * back. Stripe keeps its payment fee on a refund and takes a fee of its own
 * on a dispute.
 *
 * - A refunded or disputed amount is split over what is left of the
 *   payment's parts: tax, platform fee, payment fee and creator share. Each
 *   split goes by what is left, so a run of partial refunds that reaches
 *   the full amount gives back exactly the parts of the payment (as Stripe
 *   Tax splits a flat refund).
 * - The platform gives up its fee for the part taken back (F-67, point 3);
 *   on a full refund that is the whole fee (PRD).
 * - The payment fee Stripe keeps, and the fee of a dispute, are borne by
 *   the platform unless configured otherwise (`REFUND_FEE_BEARER`,
 *   `DISPUTE_FEE_BEARER`).
 * - The creator gives back the share of the part taken back, plus the fees
 *   configured to be theirs; never more.
 */

export const FEE_BEARERS = ['platform', 'creator'] as const;
export type FeeBearer = (typeof FEE_BEARERS)[number];

/** The parts of a payment not yet taken back, all in its currency. */
export interface OpenParts {
  readonly tax: Money;
  readonly platformFee: Money;
  readonly paymentFee: Money;
  readonly creatorShare: Money;
}

/** The parts of one refund or dispute; `amount` is their sum. */
export interface TakenParts extends OpenParts {
  readonly amount: Money;
}

const PART_KEYS = ['tax', 'platformFee', 'paymentFee', 'creatorShare'] as const;

function totalOf(parts: OpenParts): bigint {
  return PART_KEYS.reduce((total, key) => total + parts[key].amount, 0n);
}

function assertCurrency(currency: string, others: readonly Money[]): void {
  for (const other of others) {
    if (other.currency !== currency) {
      throw new PaymentRuleError(
        'currency_mismatch',
        `All parts of a payment are in one currency, not ${currency} and ${other.currency}`,
      );
    }
  }
}

const SPLIT_ACCOUNTS: readonly LedgerAccount[] = [
  'processor_balance',
  'payment_fee',
  'tax_payable',
  'platform_fee',
  'creator_payable',
];

/**
 * The split of a payment, read back from the lines of its booking
 * (`paymentJournal`): the gross on the provider's balance, the parts as the
 * credits. Throws for lines that no payment booking has.
 */
export function paymentSplitOf(lines: readonly JournalLine[]): PaymentSplit {
  const first = lines[0];
  if (first === undefined) {
    throw new PaymentRuleError('gross_not_positive', 'A payment booking has lines');
  }
  const currency = first.amount.currency;
  const sums = new Map<LedgerAccount, bigint>();
  for (const line of lines) {
    if (!SPLIT_ACCOUNTS.includes(line.account)) {
      throw new PaymentRuleError('part_negative', `A payment books nothing on ${line.account}`);
    }
    assertCurrency(currency, [line.amount]);
    sums.set(line.account, (sums.get(line.account) ?? 0n) + line.amount.amount);
  }
  const credit = (account: LedgerAccount) => money(-(sums.get(account) ?? 0n), currency);
  const gross = money(sums.get('processor_balance') ?? 0n, currency);
  const split = {
    gross,
    tax: credit('tax_payable'),
    paymentFee: credit('payment_fee'),
    platformFee: credit('platform_fee'),
    creatorShare: credit('creator_payable'),
  };
  if (gross.amount <= 0n) {
    throw new PaymentRuleError('gross_not_positive', 'A payment has a positive amount');
  }
  for (const part of [split.tax, split.paymentFee, split.platformFee, split.creatorShare]) {
    if (part.amount < 0n) {
      throw new PaymentRuleError('part_negative', 'Tax, fees and share are never negative');
    }
  }
  return split;
}

/**
 * What is left of a payment after the refunds and disputes taken so far.
 * Throws if those took more of a part than the payment had.
 */
export function openParts(split: PaymentSplit, taken: readonly OpenParts[]): OpenParts {
  const currency = split.gross.currency;
  const left: Record<(typeof PART_KEYS)[number], bigint> = {
    tax: split.tax.amount,
    platformFee: split.platformFee.amount,
    paymentFee: split.paymentFee.amount,
    creatorShare: split.creatorShare.amount,
  };
  for (const parts of taken) {
    for (const key of PART_KEYS) {
      assertCurrency(currency, [parts[key]]);
      left[key] -= parts[key].amount;
      if (left[key] < 0n) {
        throw new PaymentRuleError('part_negative', `More of ${key} was taken back than paid`);
      }
    }
  }
  return {
    tax: money(left.tax, currency),
    platformFee: money(left.platformFee, currency),
    paymentFee: money(left.paymentFee, currency),
    creatorShare: money(left.creatorShare, currency),
  };
}

/** The amount of a payment that can still be refunded or disputed. */
export function openAmount(parts: OpenParts): Money {
  return money(totalOf(parts), parts.creatorShare.currency);
}

/**
 * Splits `amount` over what is left of the payment, in proportion to each
 * part. Units left over by rounding go to the parts with the largest
 * remainders; on a tie the creator's share comes last, so the creator never
 * gives back a unit more than the others because of rounding. No part gets
 * more than is left of it, and taking all that is left gives back every
 * part exactly.
 */
export function takeParts(open: OpenParts, amount: Money): TakenParts {
  const currency = open.creatorShare.currency;
  assertCurrency(currency, [amount, open.tax, open.platformFee, open.paymentFee]);
  if (amount.amount <= 0n) {
    throw new PaymentRuleError('gross_not_positive', 'A refund or dispute takes a positive amount');
  }
  const left = totalOf(open);
  if (amount.amount > left) {
    throw new PaymentRuleError(
      'amount_too_high',
      `Only ${left.toString()} of the payment is left to take back`,
    );
  }
  const [tax, platformFee, paymentFee, creatorShare] = allocate(
    amount,
    PART_KEYS.map((key) => open[key].amount),
  );
  // allocate() returns one part per weight; the four are always there.
  return {
    amount,
    tax: tax ?? money(0, currency),
    platformFee: platformFee ?? money(0, currency),
    paymentFee: paymentFee ?? money(0, currency),
    creatorShare: creatorShare ?? money(0, currency),
  };
}

/** Whether nothing is left of the payment once `parts` were taken. */
export function takesAll(open: OpenParts, taken: TakenParts): boolean {
  return taken.amount.amount === totalOf(open);
}

/**
 * What the creator gives back for a refund or a dispute: their share of the
 * part taken back, plus the payment fee if they bear it.
 */
export function creatorOwes(taken: TakenParts, refundFeeBearer: FeeBearer): Money {
  return refundFeeBearer === 'creator'
    ? money(taken.creatorShare.amount + taken.paymentFee.amount, taken.amount.currency)
    : taken.creatorShare;
}

function bearerAccount(bearer: FeeBearer): LedgerAccount {
  return bearer === 'creator' ? 'creator_payable' : 'platform_fee';
}

/** Adds the lines per account in the order given; drops zero sums. */
function mergedLines(
  entries: readonly (readonly [LedgerAccount, Money])[],
): { account: LedgerAccount; amount: Money }[] {
  const order: LedgerAccount[] = [];
  const sums = new Map<LedgerAccount, Money>();
  for (const [account, amount] of entries) {
    const before = sums.get(account);
    if (before === undefined) order.push(account);
    sums.set(account, money((before?.amount ?? 0n) + amount.amount, amount.currency));
  }
  return order
    .map((account) => ({ account, amount: sums.get(account) as Money }))
    .filter((line) => line.amount.amount !== 0n);
}

/**
 * The lines that take `taken` back: the money leaves the platform's balance,
 * the tax is no longer owed, the platform gives up its fee for that part,
 * the creator owes their share back, and whoever bears it takes the part of
 * the payment fee Stripe keeps.
 */
function takeBackLines(taken: TakenParts, refundFeeBearer: FeeBearer) {
  return mergedLines([
    ['processor_balance', negate(taken.amount)],
    ['tax_payable', taken.tax],
    ['platform_fee', taken.platformFee],
    [bearerAccount(refundFeeBearer), taken.paymentFee],
    ['creator_payable', taken.creatorShare],
  ]);
}

interface BookingBase {
  readonly creatorId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: Date;
}

/** The booking of a refund that the provider reports as succeeded. */
export function refundJournal(
  input: BookingBase & { readonly taken: TakenParts; readonly refundFeeBearer: FeeBearer },
): Journal {
  return buildJournal({
    kind: 'refund',
    creatorId: input.creatorId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    lines: takeBackLines(input.taken, input.refundFeeBearer),
  });
}

/**
 * The booking of the money a dispute withdrew from the platform's balance.
 * Split like a refund (F-67, point 5). Winning the dispute books the exact
 * reversal of this journal.
 */
export function disputeJournal(
  input: BookingBase & { readonly taken: TakenParts; readonly refundFeeBearer: FeeBearer },
): Journal {
  return buildJournal({
    kind: 'dispute',
    creatorId: input.creatorId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    lines: takeBackLines(input.taken, input.refundFeeBearer),
  });
}

/**
 * The booking of the fee the provider takes for a dispute: like the payment
 * fee it comes off the platform's balance, and whoever bears it pays it.
 */
export function disputeFeeJournal(
  input: BookingBase & { readonly fee: Money; readonly disputeFeeBearer: FeeBearer },
): Journal {
  if (input.fee.amount <= 0n) {
    throw new JournalError('zero_line', 'A dispute fee is positive');
  }
  return buildJournal({
    kind: 'dispute',
    creatorId: input.creatorId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    lines: [
      { account: 'payment_fee', amount: negate(input.fee) },
      { account: bearerAccount(input.disputeFeeBearer), amount: input.fee },
    ],
  });
}

/**
 * The booking of a transfer reversal: the creator's share comes back from
 * their Stripe account to the platform's balance, and the creator owes that
 * much less.
 */
export function transferReversalJournal(input: BookingBase & { readonly amount: Money }): Journal {
  if (input.amount.amount <= 0n) {
    throw new JournalError('zero_line', 'A transfer reversal moves a positive amount');
  }
  return buildJournal({
    kind: 'transfer_reversal',
    creatorId: input.creatorId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    lines: [
      { account: 'processor_balance', amount: input.amount },
      { account: 'creator_payable', amount: negate(input.amount) },
    ],
  });
}

// ── What a refund or a dispute changes ────────────────────────────────────

/** What the payment paid for. */
export type PaymentPurpose =
  | { readonly kind: 'purchase' }
  | { readonly kind: 'tip' }
  /** `current`: the payment paid for the period that runs now. */
  | { readonly kind: 'membership'; readonly current: boolean };

export interface AccessEffect {
  /** The entitlement of the purchase ends now. */
  readonly revokePurchase: boolean;
  /** The membership ends now, without another charge. */
  readonly endMembership: boolean;
}

const NO_EFFECT: AccessEffect = { revokePurchase: false, endMembership: false };

/**
 * What a refund does to access (F-67, points 2, 3, 6 and 7): a full refund
 * of a purchase ends its access; a full refund of the period that runs now
 * ends the membership; a partial refund, a tip or an older period change
 * only the money.
 */
export function refundEffect(purpose: PaymentPurpose, full: boolean): AccessEffect {
  if (!full) return NO_EFFECT;
  switch (purpose.kind) {
    case 'purchase':
      return { revokePurchase: true, endMembership: false };
    case 'membership':
      return purpose.current ? { revokePurchase: false, endMembership: true } : NO_EFFECT;
    case 'tip':
      return NO_EFFECT;
  }
}

/**
 * What a dispute does once the provider withdrew the money (F-67, point
 * 5): whatever its amount, the purchase is locked and the membership ends,
 * whichever period the payment was for.
 */
export function disputeEffect(purpose: PaymentPurpose): AccessEffect {
  switch (purpose.kind) {
    case 'purchase':
      return { revokePurchase: true, endMembership: false };
    case 'membership':
      return { revokePurchase: false, endMembership: true };
    case 'tip':
      return NO_EFFECT;
  }
}

// ── Taking the creator's share back ───────────────────────────────────────

/** The transfer of the payment's own share, as far as it matters here. */
export type OwnTransfer =
  /** Not sent yet: `open` is what it would still send. */
  | { readonly state: 'unsent'; readonly open: Money }
  /** Sent: `reversible` is what was sent and not yet reversed. */
  | { readonly state: 'sent'; readonly reversible: Money };

/** How a debt of the creator is settled at once. */
export interface RecoveryPlan {
  /** Kept back from the payment's own transfer before it is sent. */
  readonly withhold: Money;
  /** Taken back from the sent transfer with a transfer reversal. */
  readonly reverse: Money;
  /** Left as the creator's debt, set off against their next transfers. */
  readonly open: Money;
}

/**
 * Settles what the creator owes for a refund or a dispute (F-67, point 4):
 * from the payment's own transfer while it is unsent, else with a transfer
 * reversal of what was sent; whatever neither covers stays open as a debt.
 * Without a transfer of the payment, all of it stays open.
 */
export function recoveryPlan(owed: Money, transfer: OwnTransfer | null): RecoveryPlan {
  const currency = owed.currency;
  if (owed.amount <= 0n) {
    throw new PaymentRuleError('gross_not_positive', 'A recovery takes a positive amount');
  }
  const none = money(0, currency);
  if (transfer === null) return { withhold: none, reverse: none, open: owed };
  const available = transfer.state === 'unsent' ? transfer.open : transfer.reversible;
  assertCurrency(currency, [available]);
  const covered = available.amount < owed.amount ? available.amount : owed.amount;
  const settled = money(covered > 0n ? covered : 0n, currency);
  const rest = money(owed.amount - settled.amount, currency);
  return transfer.state === 'unsent'
    ? { withhold: settled, reverse: none, open: rest }
    : { withhold: none, reverse: settled, open: rest };
}

/** An open debt of the creator, oldest first. */
export interface OpenDebt {
  readonly id: string;
  readonly open: Money;
}

export interface OffsetPlan {
  /** What each debt takes from the transfer. */
  readonly offsets: readonly { readonly id: string; readonly amount: Money }[];
  /** What the transfer still sends; zero if the debts took all of it. */
  readonly send: Money;
}

/**
 * Sets the creator's open debts off against a transfer about to be sent,
 * oldest first, in the transfer's currency (F-67, point 4).
 */
export function offsetPlan(available: Money, debts: readonly OpenDebt[]): OffsetPlan {
  let left = available.amount;
  const offsets: { id: string; amount: Money }[] = [];
  for (const debt of debts) {
    if (left <= 0n) break;
    if (debt.open.currency !== available.currency || debt.open.amount <= 0n) continue;
    const take = debt.open.amount < left ? debt.open.amount : left;
    offsets.push({ id: debt.id, amount: money(take, available.currency) });
    left -= take;
  }
  return { offsets, send: money(left > 0n ? left : 0n, available.currency) };
}

/** How a recovery stands when the dispute behind it is won. */
export interface RecoverySettlement {
  readonly amount: Money;
  /** Kept back from the payment's own transfer, still unsent. */
  readonly withheldUnsent: Money;
  /** Kept back from transfers that were sent since, or set off. */
  readonly withheldSent: Money;
  /** Taken back with a transfer reversal. */
  readonly reversed: Money;
}

export interface LiftPlan {
  /** Released from the unsent transfer again. */
  readonly release: Money;
  /** Paid to the creator again with a transfer of its own. */
  readonly returnTransfer: Money;
  /** The open debt that is cancelled. */
  readonly cancelOpen: Money;
}

/**
 * What winning a dispute gives back to the creator (F-67, point 5): what
 * was kept back from an unsent transfer is released, what already left
 * their account goes back with a new transfer, and the open debt ends.
 */
export function liftPlan(settlement: RecoverySettlement): LiftPlan {
  const { amount, withheldUnsent, withheldSent, reversed } = settlement;
  assertCurrency(amount.currency, [withheldUnsent, withheldSent, reversed]);
  const settled = withheldUnsent.amount + withheldSent.amount + reversed.amount;
  if (settled > amount.amount) {
    throw new PaymentRuleError('amount_too_high', 'A recovery cannot settle more than it owes');
  }
  return {
    release: withheldUnsent,
    returnTransfer: money(withheldSent.amount + reversed.amount, amount.currency),
    cancelOpen: money(amount.amount - settled, amount.currency),
  };
}

// ── The admin's refund (section 22, part 3) ─────────────────────────────

/** The longest reason of a refund, in characters (as the database checks it). */
export const REFUND_REASON_MAX_LENGTH = 500;

export type RefundReasonProblem = 'reason_missing' | 'reason_too_long';

/** A refund's reason on one line: line breaks and runs of spaces become one space. */
export function normalizeRefundReason(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Why a reason cannot be stored as typed, or null. */
export function refundReasonProblem(text: string): RefundReasonProblem | null {
  const reason = normalizeRefundReason(text);
  if (reason === '') return 'reason_missing';
  // Counted as people see it: in characters, not code units.
  return [...reason].length > REFUND_REASON_MAX_LENGTH ? 'reason_too_long' : null;
}
