import {
  parsePrice,
  priceInput,
  tipMessage,
  toMinorUnitsNumber,
  type OrderStatus,
} from '@aera/domain';
import { EMAIL_PATTERN } from '../../auth/session';
import type { Price, PostFanView, ProductFanView } from './model';
import { priceIn } from './posts';

/**
 * Buying once on a page (BAUPLAN section 19): a post on its own (E-3), a
 * product (E-6) or a tip with a message (E-5). The checkout has no template
 * (F-06); the dialog asks only what the API needs, in at most three steps:
 * the details (amount, a guest's address and age), the payment in Stripe's
 * embedded checkout, and the result. The server decides what is paid; the
 * browser only proposes an amount for a flexible price or a tip.
 */

// ── What is bought ─────────────────────────────────────────────────────

export type PurchaseItem =
  | {
      readonly kind: 'post';
      readonly postId: string;
      /** Null when the glass hides it. */
      readonly title: string | null;
      /** The price, or the minimum of a flexible one. */
      readonly price: Price;
      readonly flexible: boolean;
      readonly suggested: number | null;
    }
  | {
      readonly kind: 'product';
      readonly productId: string;
      readonly name: string;
      readonly price: Price;
      readonly flexible: boolean;
      readonly suggested: number | null;
    }
  | {
      readonly kind: 'tip';
      /** Tips are in the main currency of the page (F-40). */
      readonly currency: string;
      /** One of the creator's amounts, or null for «Eigener Betrag». */
      readonly preset: number | null;
      readonly messageMaxLength: number;
    };

/** A post sold on its own, in the currency the fan picked (F-10). */
export function postPurchase(
  post: Pick<PostFanView, 'id' | 'title' | 'unlock'>,
  currency: string,
  main: string,
): PurchaseItem | null {
  const single = post.unlock?.single ?? null;
  if (single === null) return null;
  const price = priceIn(single.prices, currency, main);
  if (price === null) return null;
  return {
    kind: 'post',
    postId: post.id,
    title: post.title,
    price: { amount: price.amount, currency: price.currency },
    flexible: single.priceKind === 'flexible',
    suggested: price.suggestedAmount,
  };
}

export function productPurchase(
  product: Pick<ProductFanView, 'id' | 'name' | 'priceKind' | 'prices'>,
  currency: string,
  main: string,
): PurchaseItem | null {
  const price = priceIn(product.prices, currency, main);
  if (price === null) return null;
  return {
    kind: 'product',
    productId: product.id,
    name: product.name,
    price: { amount: price.amount, currency: price.currency },
    flexible: product.priceKind === 'flexible',
    suggested: price.suggestedAmount,
  };
}

export function currencyOf(item: PurchaseItem): string {
  return item.kind === 'tip' ? item.currency : item.price.currency;
}

/** The fan chooses the amount: a flexible price or a tip. */
export function choosesAmount(item: PurchaseItem): boolean {
  return item.kind === 'tip' || item.flexible;
}

/**
 * Whether the first step asks anything. A signed-in fan buying at a fixed
 * price goes straight to the payment.
 */
export function asksDetails(item: PurchaseItem, signedIn: boolean): boolean {
  return !signedIn || choosesAmount(item);
}

// ── The details ────────────────────────────────────────────────────────

export interface PurchaseForm {
  readonly amount: string;
  /** A guest's address (F-55); signed in, the account's is used. */
  readonly email: string;
  /** A guest confirms the minimum age of 16 (proposal F-14). */
  readonly ageConfirmed: boolean;
  /** With a tip, one line (F-58). */
  readonly message: string;
}

export function initialForm(item: PurchaseItem): PurchaseForm {
  let amount = '';
  if (item.kind === 'tip') {
    amount = item.preset === null ? '' : priceInput(item.preset, item.currency);
  } else if (item.flexible) {
    amount = priceInput(item.suggested ?? item.price.amount, item.price.currency);
  }
  return { amount, email: '', ageConfirmed: false, message: '' };
}

export type AmountProblem = 'required' | 'invalid' | 'too_low' | 'too_high' | 'below_minimum';
export type EmailProblem = 'required' | 'invalid';
export type MessageProblem = 'not_one_line' | 'too_long';

export interface FormProblems {
  readonly amount?: AmountProblem;
  readonly email?: EmailProblem;
  readonly age?: 'required';
  readonly message?: MessageProblem;
}

export type AmountResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly problem: AmountProblem };

/**
 * The amount the fan pays: the fixed price, or what they typed, in the
 * steps and limits of every price (F-10) and from the minimum on.
 */
export function amountOf(item: PurchaseItem, typed: string): AmountResult {
  if (item.kind !== 'tip' && !item.flexible) return { ok: true, amount: item.price.amount };
  if (typed.trim() === '') return { ok: false, problem: 'required' };
  const parsed = parsePrice(typed, currencyOf(item));
  if (!parsed.ok) return { ok: false, problem: parsed.problem };
  const amount = toMinorUnitsNumber(parsed.price);
  if (item.kind !== 'tip' && amount < item.price.amount) {
    return { ok: false, problem: 'below_minimum' };
  }
  return { ok: true, amount };
}

/** The request for POST /v1/creators/:creatorId/checkout. */
export type CheckoutRequest = (
  | { readonly kind: 'post'; readonly postId: string; readonly amount: number | null }
  | { readonly kind: 'product'; readonly productId: string; readonly amount: number | null }
  | { readonly kind: 'tip'; readonly amount: number; readonly message: string | null }
) & {
  readonly currency: string;
  readonly locale: string;
  readonly returnUrl: string;
  readonly email: string | null;
  readonly ageConfirmed: boolean;
};

export type CheckedForm =
  | { readonly ok: true; readonly request: CheckoutRequest; readonly amount: number }
  | { readonly ok: false; readonly problems: FormProblems };

export function checkForm(
  item: PurchaseItem,
  form: PurchaseForm,
  context: { readonly signedIn: boolean; readonly locale: string; readonly returnUrl: string },
): CheckedForm {
  const problems: { -readonly [K in keyof FormProblems]: FormProblems[K] } = {};
  const amount = amountOf(item, form.amount);
  if (!amount.ok) problems.amount = amount.problem;
  const email = form.email.trim();
  if (!context.signedIn) {
    if (email === '') problems.email = 'required';
    else if (email.length > 254 || !EMAIL_PATTERN.test(email)) problems.email = 'invalid';
    if (!form.ageConfirmed) problems.age = 'required';
  }
  let message: string | null = null;
  if (item.kind === 'tip') {
    const checked = tipMessage(form.message, item.messageMaxLength);
    if (checked.ok) message = checked.message;
    else problems.message = checked.problem;
  }
  if (!amount.ok || Object.keys(problems).length > 0) return { ok: false, problems };

  const common = {
    currency: currencyOf(item),
    locale: context.locale,
    returnUrl: context.returnUrl,
    email: context.signedIn ? null : email,
    ageConfirmed: context.signedIn ? false : form.ageConfirmed,
  };
  // A fixed price sends no amount of the fan's: the server knows it.
  const chosen = choosesAmount(item) ? amount.amount : null;
  let request: CheckoutRequest;
  switch (item.kind) {
    case 'post':
      request = { kind: 'post', postId: item.postId, amount: chosen, ...common };
      break;
    case 'product':
      request = { kind: 'product', productId: item.productId, amount: chosen, ...common };
      break;
    case 'tip':
      request = { kind: 'tip', amount: amount.amount, message, ...common };
      break;
  }
  return { ok: true, request, amount: amount.amount };
}

// ── What the API answers ───────────────────────────────────────────────

/** The answer to POST /v1/creators/:creatorId/checkout. */
export interface CheckoutOpened {
  readonly orderId: string;
  readonly clientSecret: string;
  readonly publishableKey: string;
  readonly amount: number;
  readonly currency: string;
  readonly expiresAt: string;
}

export interface OrderFile {
  readonly mediaId: string;
  readonly fileName: string;
  readonly byteSize: number;
}

/** GET /v1/creators/:creatorId/orders/:orderId, for its buyer only. */
export interface OrderView {
  readonly id: string;
  readonly kind: 'post' | 'product' | 'tip';
  readonly status: OrderStatus;
  readonly postId: string | null;
  readonly productId: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly paidAt: string | null;
  readonly receiptNumber: string | null;
  readonly licenseKey: string | null;
  readonly files: readonly OrderFile[];
}

export function orderPath(creatorId: string, orderId: string): string {
  return `/v1/creators/${creatorId}/orders/${orderId}`;
}

export function receiptPath(creatorId: string, orderId: string): string {
  return `${orderPath(creatorId, orderId)}/receipt`;
}

export function fileDownloadPath(creatorId: string, mediaId: string): string {
  return `/v1/creators/${creatorId}/media/${mediaId}/files/original`;
}

/** The page of the order on the same origin, as a WebSocket address (M-10). */
export function liveOrderUrl(pageUrl: string, creatorId: string, orderId: string): string {
  const url = new URL(`${orderPath(creatorId, orderId)}/live`, pageUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

/** A message on the socket: `{ type: 'order', status }`; anything else is ignored. */
export function orderMessage(data: unknown): OrderStatus | null {
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { type, status } = parsed as { type?: unknown; status?: unknown };
  if (type !== 'order' || typeof status !== 'string') return null;
  return ORDER_STATUS_SET.has(status) ? (status as OrderStatus) : null;
}

const ORDER_STATUS_SET: ReadonlySet<string> = new Set<OrderStatus>([
  'open',
  'processing',
  'paid',
  'failed',
  'expired',
]);

// ── Back from a payment elsewhere (TWINT, F-16) ────────────────────────

export const ORDER_PARAM = 'order';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where the fan comes back to after a payment that leaves the page: this
 * page, without an earlier order and without the fragment (the API adds the
 * order; the page finds the post again through it).
 */
export function returnUrlOf(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.delete(ORDER_PARAM);
  url.hash = '';
  return url.toString();
}

/** The order a return named, if it is one. */
export function returnedOrder(pageUrl: string): string | null {
  const id = new URL(pageUrl).searchParams.get(ORDER_PARAM);
  return id !== null && UUID.test(id) ? id : null;
}

/** The page's address once the return is handled: no order in it any more. */
export function withoutReturnedOrder(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.delete(ORDER_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

// ── Problems ───────────────────────────────────────────────────────────

/** Problems the API reports about a field, as the form shows them. */
export function fieldProblemOf(code: string): FormProblems | null {
  switch (code) {
    case 'amount_invalid':
    case 'amount_not_allowed':
      return { amount: 'invalid' };
    case 'amount_required':
      return { amount: 'required' };
    case 'amount_too_low':
      return { amount: 'too_low' };
    case 'amount_too_high':
      return { amount: 'too_high' };
    case 'email_required':
      return { email: 'required' };
    case 'age_not_confirmed':
      return { age: 'required' };
    case 'message_not_one_line':
      return { message: 'not_one_line' };
    case 'message_too_long':
      return { message: 'too_long' };
    default:
      return null;
  }
}

/** Problems the API reports about the purchase as a whole. */
export const PURCHASE_PROBLEMS = [
  'own_page',
  'already_open',
  'not_for_sale',
  'sold_out',
  'currency_unavailable',
  'payments_unavailable',
  'second_factor_required',
  'not_found',
  'provider_unavailable',
  'provider_rejected',
] as const;
export type PurchaseProblem = (typeof PURCHASE_PROBLEMS)[number];

export function purchaseProblemOf(code: string): PurchaseProblem | null {
  return (PURCHASE_PROBLEMS as readonly string[]).includes(code) ? (code as PurchaseProblem) : null;
}
