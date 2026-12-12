import {
  buildJournal,
  JournalError,
  type Journal,
  type JournalLine,
  type LedgerAccount,
  type PostedJournal,
} from '../ledger/journal';
import { money, negate, percentageBps, type Money } from '../money/money';

/**
 * Posting rules for the money of a payment (PRD section 9, «Geldfluss»).
 *
 * The platform is the fan's contracting party: Stripe collects the gross
 * amount on the platform's account and keeps its fee; the platform owes the
 * tax and the creator's share and keeps its platform fee. A transfer later
 * moves the creator's share to the creator's Stripe account.
 *
 * Every amount is in the currency the payment settled in, so a journal has
 * one currency and adds up to zero (CLAUDE.md, rule 2).
 *
 * The lines mirror Stripe's balance transaction, so the daily reconciliation
 * can compare them one to one:
 *
 * | Account             | Sign   | Meaning                                     |
 * | ------------------- | ------ | ------------------------------------------- |
 * | `processor_balance` | debit  | gross collected from the fan                |
 * | `payment_fee`       | credit | the processor's fee, kept from the gross    |
 * | `tax_payable`       | credit | tax owed to the authorities                 |
 * | `platform_fee`      | credit | the platform's fee                          |
 * | `creator_payable`   | credit | the creator's share, owed until transferred |
 *
 * The payment fee is passed on without a surcharge (PRD section 2): it comes
 * off the creator's share.
 */

export class PaymentRuleError extends Error {
  readonly code:
    | 'currency_mismatch'
    | 'gross_not_positive'
    | 'part_negative'
    | 'tax_too_high'
    | 'share_not_positive'
    | 'fee_rate_invalid'
    | 'amount_too_high';

  constructor(code: PaymentRuleError['code'], message: string) {
    super(message);
    this.name = 'PaymentRuleError';
    this.code = code;
  }
}

/** The parts of one payment, all in the currency it settled in. */
export interface PaymentParts {
  /** What the fan paid, tax included. */
  readonly gross: Money;
  /** The tax in it, as Stripe Tax computed it; zero without tax. */
  readonly tax: Money;
  /** The processor's fee for this payment, as on its balance transaction. */
  readonly paymentFee: Money;
  /** The platform fee, from `platformFeeOf`. */
  readonly platformFee: Money;
}

/** The parts with the creator's share that follows from them. */
export interface PaymentSplit extends PaymentParts {
  /** Gross less tax, payment fee and platform fee; always positive. */
  readonly creatorShare: Money;
}

/**
 * The platform fee of a payment: the share in basis points of what the fan
 * paid without the tax, rounded to the nearest minor unit (as the price
 * preview of the onboarding, `netOfPlatformFee`).
 */
export function platformFeeOf(gross: Money, tax: Money, feeBasisPoints: number): Money {
  if (!Number.isInteger(feeBasisPoints) || feeBasisPoints < 0 || feeBasisPoints > 10_000) {
    throw new PaymentRuleError('fee_rate_invalid', 'The fee is 0 to 10000 basis points');
  }
  assertSameCurrency(gross, [tax]);
  return percentageBps(money(gross.amount - tax.amount, gross.currency), feeBasisPoints, 'half-up');
}

function assertSameCurrency(first: Money, others: readonly Money[]): void {
  for (const other of others) {
    if (other.currency !== first.currency) {
      throw new PaymentRuleError(
        'currency_mismatch',
        `All parts of a payment are in one currency, not ${first.currency} and ${other.currency}`,
      );
    }
  }
}

/**
 * Checks the parts of a payment and works out the creator's share. Refuses
 * a payment whose fees leave the creator nothing: it is booked by hand
 * after a look, never with a negative share.
 */
export function splitPayment(parts: PaymentParts): PaymentSplit {
  const { gross, tax, paymentFee, platformFee } = parts;
  assertSameCurrency(gross, [tax, paymentFee, platformFee]);
  if (gross.amount <= 0n) {
    throw new PaymentRuleError('gross_not_positive', 'A payment has a positive amount');
  }
  if (tax.amount < 0n || paymentFee.amount < 0n || platformFee.amount < 0n) {
    throw new PaymentRuleError('part_negative', 'Tax and fees are never negative');
  }
  if (tax.amount >= gross.amount) {
    throw new PaymentRuleError('tax_too_high', 'The tax is less than the amount paid');
  }
  const share = gross.amount - tax.amount - paymentFee.amount - platformFee.amount;
  if (share <= 0n) {
    throw new PaymentRuleError(
      'share_not_positive',
      'The fees leave the creator nothing; this payment needs a look by hand',
    );
  }
  return { gross, tax, paymentFee, platformFee, creatorShare: money(share, gross.currency) };
}

function line(account: LedgerAccount, amount: Money): JournalLine {
  return { account, amount };
}

/** A line only where there is an amount: a journal has no zero lines. */
function lineIfAny(account: LedgerAccount, amount: Money): JournalLine[] {
  return amount.amount === 0n ? [] : [line(account, amount)];
}

/** The booking of a payment, in the order of the table above. */
export function paymentJournal(input: {
  readonly creatorId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: Date;
  readonly split: PaymentSplit;
}): Journal {
  const split = splitPayment(input.split);
  return buildJournal({
    kind: 'payment',
    creatorId: input.creatorId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    lines: [
      line('processor_balance', split.gross),
      ...lineIfAny('payment_fee', negate(split.paymentFee)),
      ...lineIfAny('tax_payable', negate(split.tax)),
      ...lineIfAny('platform_fee', negate(split.platformFee)),
      line('creator_payable', negate(split.creatorShare)),
    ],
  });
}

/**
 * The booking of a transfer to the creator's Stripe account: the platform
 * owes that much less and has that much less on its balance.
 */
export function transferJournal(input: {
  readonly creatorId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: Date;
  readonly amount: Money;
}): Journal {
  if (input.amount.amount <= 0n) {
    throw new JournalError('zero_line', 'A transfer moves a positive amount');
  }
  return buildJournal({
    kind: 'transfer',
    creatorId: input.creatorId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    lines: [line('creator_payable', input.amount), line('processor_balance', negate(input.amount))],
  });
}

/** What a payment booking says, for the Studio (criterion 8). */
export interface PaymentFigures {
  readonly gross: Money;
  readonly paymentFee: Money;
  readonly tax: Money;
  readonly platformFee: Money;
  /** What the creator gets. */
  readonly net: Money;
}

/**
 * Reads the figures back from a stored payment booking. Each account
 * appears at most once in a payment journal; a missing line is zero.
 */
export function paymentFiguresOf(journal: Pick<PostedJournal, 'kind' | 'lines'>): PaymentFigures {
  if (journal.kind !== 'payment') {
    throw new JournalError('unknown_kind', `Not a payment booking: ${journal.kind}`);
  }
  const first = journal.lines[0];
  if (first === undefined) throw new JournalError('too_few_lines', 'Empty booking');
  const currency = first.amount.currency;
  const amountOf = (account: LedgerAccount): bigint =>
    journal.lines
      .filter((entry) => entry.account === account)
      .reduce((total, entry) => total + entry.amount.amount, 0n);
  return {
    gross: money(amountOf('processor_balance'), currency),
    paymentFee: money(-amountOf('payment_fee'), currency),
    tax: money(-amountOf('tax_payable'), currency),
    platformFee: money(-amountOf('platform_fee'), currency),
    net: money(-amountOf('creator_payable'), currency),
  };
}
