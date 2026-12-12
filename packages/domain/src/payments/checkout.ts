import { checkPrice, type OfferPriceProblem } from '../offers/prices';

/**
 * Rules of buying once (section 19): a post on its own (E-3), a product
 * (E-6), a tip with a message (E-5), at a fixed price or at a price the fan
 * chooses from the creator's minimum on (E-4, V-2).
 *
 * What the fan pays is always decided here on the server, from the price as
 * it is in force; the browser only proposes an amount for a flexible price
 * or a tip.
 */

export const ORDER_KINDS = ['post', 'product', 'tip'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];

export function isOrderKind(value: string): value is OrderKind {
  return (ORDER_KINDS as readonly string[]).includes(value);
}

/**
 * - `open`: the checkout is waiting for the fan.
 * - `processing`: the fan confirmed a payment that settles later (SEPA).
 * - `paid`: the money is in; the fan has what was bought.
 * - `failed`: a payment that settles later did not.
 * - `expired`: the checkout ran out without a payment.
 */
export const ORDER_STATUSES = ['open', 'processing', 'paid', 'failed', 'expired'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** What the provider says happened to a checkout. */
export type CheckoutOutcome =
  /** Completed and paid (card, wallets, TWINT). */
  | 'paid'
  /** Completed, the money comes later (SEPA). */
  | 'pending'
  /** The money that was to come later did not. */
  | 'failed'
  /** Ran out unused. */
  | 'expired';

/** Paid, failed and expired: nothing moves an order on from these. */
export function isFinalOrderStatus(status: OrderStatus): boolean {
  return status === 'paid' || status === 'failed' || status === 'expired';
}

/**
 * The status an order moves to on an outcome, or null if it stays as it is.
 * Paid, failed and expired are final; a late or repeated event changes
 * nothing, whatever order events arrive in.
 */
export function nextOrderStatus(
  current: OrderStatus,
  outcome: CheckoutOutcome,
): OrderStatus | null {
  if (isFinalOrderStatus(current)) return null;
  switch (outcome) {
    case 'paid':
      return 'paid';
    case 'pending':
      return current === 'open' ? 'processing' : null;
    case 'failed':
      // Also from open: the event of the completed checkout may come late.
      return 'failed';
    case 'expired':
      return current === 'open' ? 'expired' : null;
  }
}

// ── Amounts ───────────────────────────────────────────────────────────

/** A price as it is in force, of a post or a product. */
export interface OfferPrice {
  readonly kind: 'fixed' | 'flexible';
  /** The price, or the minimum of a flexible price; minor units. */
  readonly amount: number;
  readonly currency: string;
}

export type CheckoutAmountProblem =
  | OfferPriceProblem
  /** A flexible price needs the fan's amount. */
  | 'amount_required'
  /** A fixed price takes no amount of the fan's but its own. */
  | 'amount_not_allowed';

export type CheckoutAmountResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly problem: CheckoutAmountProblem };

/**
 * What the fan pays for a price. A fixed price is paid as it is; a fan may
 * send it along, but nothing else. A flexible price takes the fan's amount
 * from the minimum on, in the steps and up to the limit of every price
 * (F-10: 1 to 999, CHF in steps of 0.05).
 */
export function amountToPay(price: OfferPrice, chosen: number | null): CheckoutAmountResult {
  if (price.kind === 'fixed') {
    if (chosen !== null && chosen !== price.amount)
      return { ok: false, problem: 'amount_not_allowed' };
    return { ok: true, amount: price.amount };
  }
  if (chosen === null) return { ok: false, problem: 'amount_required' };
  const checked = checkPrice(chosen, price.currency);
  if (!checked.ok) return checked;
  if (chosen < price.amount) return { ok: false, problem: 'too_low' };
  return { ok: true, amount: chosen };
}

/** A tip: any amount within the limits of a price (F-58, F-10). */
export function tipAmount(chosen: number, code: string): CheckoutAmountResult {
  const checked = checkPrice(chosen, code);
  return checked.ok ? { ok: true, amount: chosen } : checked;
}

/** TWINT takes francs only, from 0.50 to 5'000 a payment (PRD section 9). */
export const TWINT_LIMITS = { currency: 'CHF', min: 50, max: 500_000 } as const;

export function twintAccepts(amount: number, code: string): boolean {
  return code === TWINT_LIMITS.currency && amount >= TWINT_LIMITS.min && amount <= TWINT_LIMITS.max;
}

// ── Tip message (F-58) ────────────────────────────────────────────────

/** Proposal of F-58; the configuration can lower or raise it. */
export const TIP_MESSAGE_MAX_LENGTH = 200;

export type TipMessageResult =
  | { readonly ok: true; readonly message: string | null }
  | { readonly ok: false; readonly problem: 'too_long' | 'not_one_line' };

/**
 * A tip's message: optional, one line, trimmed; blank is none. Length counts
 * characters as people see them (code points), not UTF-16 units.
 */
export function tipMessage(
  text: string | null,
  maxLength = TIP_MESSAGE_MAX_LENGTH,
): TipMessageResult {
  if (text === null) return { ok: true, message: null };
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, message: null };
  // Control characters, line breaks included, have no place in one line.
  if (/[\p{Cc}\u2028\u2029]/u.test(trimmed)) return { ok: false, problem: 'not_one_line' };
  if ([...trimmed].length > maxLength) return { ok: false, problem: 'too_long' };
  return { ok: true, message: trimmed };
}

// ── What can be bought ────────────────────────────────────────────────

export interface ProductStock {
  /** Files the product delivers. */
  readonly files: number;
  /** Licence keys it has at all. */
  readonly licenseKeys: number;
  /** Licence keys no order has taken yet. */
  readonly freeLicenseKeys: number;
}

/**
 * A product delivers something (section 7): a product without a file and
 * without licence keys cannot be bought, and one with keys only while a
 * key is free, since every order gets exactly one.
 */
export function isProductBuyable(stock: ProductStock): boolean {
  if (stock.licenseKeys > 0) return stock.freeLicenseKeys > 0;
  return stock.files > 0;
}

// ── Receipts (F-57) ───────────────────────────────────────────────────

const RECEIPT_DIGITS = 6;

/** `2026-000123`: the year and the order of the receipt in that year, without gaps. */
export function receiptNumber(year: number, sequence: number): string {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    throw new RangeError('A receipt year has four digits');
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError('Receipts count from 1');
  }
  return `${year}-${String(sequence).padStart(RECEIPT_DIGITS, '0')}`;
}
