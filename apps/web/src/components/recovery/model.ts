import type { PaymentToConfirm } from '../memberships/model';

/**
 * Payment recovery (BAUPLAN section 21; PRD B-1; F-66) as the API
 * describes it (apps/api/src/recoveries.ts). The page /zahlung reaches it
 * through the signed link of the e-mails, without signing in;
 * «Mitgliedschaften» reaches the same signed in. Dates come as ISO strings.
 * Which payment is open, what it costs and what paying does are the
 * server's; here they are only shown.
 */

/** Where the link of the e-mails leads; the token stays in the fragment. */
export const RECOVERY_PATH = '/zahlung';

export type RecoveryStatus = 'open' | 'processing' | 'paid' | 'recovered' | 'lost';

export interface RecoveryView {
  readonly id: string;
  readonly subscriptionId: string;
  /**
   * `open`: to pay; `processing`: a payment is on its way; `paid`: paid,
   * booked in a moment; `recovered`: paid and booked; `lost`: not paid, the
   * membership ended.
   */
  readonly status: RecoveryStatus;
  readonly pageName: string;
  /** The address of the page, e.g. mara.aera.ch. */
  readonly pageHost: string;
  readonly tierName: string;
  /** What the invoice asks for; minor units. */
  readonly amount: number;
  readonly currency: string;
  /** The membership ends then if nothing was paid. */
  readonly deadline: string;
  /** «Noch N Tage», at least 1 while open. */
  readonly daysLeft: number;
  /** Whether the member keeps their access until the deadline. */
  readonly keepsAccess: boolean;
  readonly attemptCount: number;
  readonly failureCode: string | null;
  readonly nextAttemptAt: string | null;
  readonly paymentMethod: string | null;
  /** A payment the member must confirm in the browser (3-D Secure, the TWINT app). */
  readonly payment: PaymentToConfirm | null;
}

export type PayOutcome = 'paid' | 'requires_action' | 'processing' | 'declined';

/** The answer to paying: how it ended, and the recovery as it stands now. */
export interface RecoveryPayView {
  readonly outcome: PayOutcome;
  readonly declineCode: string | null;
  readonly recovery: RecoveryView;
}

/** The embedded checkout that sets up a new payment method. */
export interface RecoveryCheckout {
  readonly checkoutId: string;
  readonly clientSecret: string;
  readonly publishableKey: string;
  readonly expiresAt: string | null;
}

/** Who asks: the link of an e-mail, or the signed-in member for their membership. */
export type RecoveryAddress =
  | { readonly kind: 'link'; readonly token: string }
  | { readonly kind: 'own'; readonly subscriptionId: string };

export type RecoveryStep = 'view' | 'checkout' | 'apply' | 'retry';

export interface RecoveryCall {
  readonly path: string;
  readonly method: 'GET' | 'POST';
  readonly body: Readonly<Record<string, unknown>> | undefined;
}

/**
 * The API call of one step. Through the link everything is a POST with the
 * token in the body, so that it never stands in an address or a log.
 */
export function recoveryCall(
  address: RecoveryAddress,
  step: RecoveryStep,
  input: Readonly<Record<string, unknown>> = {},
): RecoveryCall {
  if (address.kind === 'link') {
    return {
      path: step === 'view' ? '/v1/recovery-link' : `/v1/recovery-link/${step}`,
      method: 'POST',
      body: { ...input, token: address.token },
    };
  }
  const base = `/v1/me/subscriptions/${encodeURIComponent(address.subscriptionId)}/recovery`;
  if (step === 'view') return { path: base, method: 'GET', body: undefined };
  return {
    path: `${base}/${step}`,
    method: 'POST',
    body: step === 'retry' ? undefined : input,
  };
}

/** Whether the member can still pay: only an open recovery takes a payment. */
export function canPay(view: RecoveryView): boolean {
  return view.status === 'open';
}

/** Paid, booked or not yet: the membership goes on. */
export function isSettled(status: RecoveryStatus): boolean {
  return status === 'paid' || status === 'recovered';
}

// ── Problems ───────────────────────────────────────────────────────────

/** The API's codes that have a text of their own here; the rest are general. */
export const RECOVERY_PROBLEMS = [
  'recovery_closed',
  'checkout_open',
  'no_payment_method',
  'action_running',
  'not_found',
  'payments_unavailable',
  'provider_unavailable',
  'provider_rejected',
] as const;
export type RecoveryProblem = (typeof RECOVERY_PROBLEMS)[number];

export function recoveryProblemOf(code: string): RecoveryProblem | null {
  return (RECOVERY_PROBLEMS as readonly string[]).includes(code) ? (code as RecoveryProblem) : null;
}

// ── Back from a payment method that leaves the page (TWINT) ───────────

/** Marks the address the checkout sends the member back to. */
export const RETURN_PARAM = 'recovery';
const RETURNED = 'returned';

/**
 * The page's address for the checkout's return: no fragment (the link's
 * token must not travel to the provider), and the mark of a return.
 */
export function recoveryReturnUrlOf(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.set(RETURN_PARAM, RETURNED);
  url.hash = '';
  return url.toString();
}

export function isRecoveryReturn(pageUrl: string): boolean {
  return new URL(pageUrl).searchParams.get(RETURN_PARAM) === RETURNED;
}

/** The page's address once the return is handled. */
export function withoutRecoveryReturn(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.delete(RETURN_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The checkout the member is in, kept in this tab's session storage while
 * a payment method takes them away: back, the page applies it. The link's
 * token goes with it, since the return address has no fragment. It lives
 * as long as the tab and is removed once applied.
 */
export interface RememberedCheckout {
  readonly address: RecoveryAddress;
  readonly checkoutId: string;
}

export const REMEMBERED_KEY = 'aera.recovery.checkout';

const CHECKOUT_ID = /^cs_[A-Za-z0-9_]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** As long as the API takes a link. */
const TOKEN_MAX = 200;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function rememberCheckout(storage: Storage, remembered: RememberedCheckout): void {
  storage.setItem(REMEMBERED_KEY, JSON.stringify(remembered));
}

export function forgetCheckout(storage: Storage): void {
  storage.removeItem(REMEMBERED_KEY);
}

/** The checkout kept in this tab, if what is kept is one. */
export function rememberedCheckout(storage: Storage): RememberedCheckout | null {
  const raw = storage.getItem(REMEMBERED_KEY);
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { address, checkoutId } = parsed as { address?: unknown; checkoutId?: unknown };
  if (typeof checkoutId !== 'string' || !CHECKOUT_ID.test(checkoutId)) return null;
  const known = addressOf(address);
  return known === null ? null : { address: known, checkoutId };
}

function addressOf(value: unknown): RecoveryAddress | null {
  if (typeof value !== 'object' || value === null) return null;
  const { kind, token, subscriptionId } = value as Record<string, unknown>;
  if (kind === 'link' && typeof token === 'string' && token !== '' && token.length <= TOKEN_MAX) {
    return { kind, token };
  }
  if (kind === 'own' && typeof subscriptionId === 'string' && UUID.test(subscriptionId)) {
    return { kind, subscriptionId };
  }
  return null;
}

/** Whether two addresses name the same recovery's way in. */
export function sameAddress(a: RecoveryAddress, b: RecoveryAddress): boolean {
  if (a.kind === 'link') return b.kind === 'link' && a.token === b.token;
  return b.kind === 'own' && a.subscriptionId === b.subscriptionId;
}
