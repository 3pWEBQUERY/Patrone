import { isSubscriptionStatus, type SubscriptionStatus } from '@aera/domain';
import { EMAIL_PATTERN } from '../../auth/session';
import type { Interval, Price, TierFanView } from './model';
import { tierPrices } from './offers';
import { ORDER_PARAM, type EmailProblem } from './purchase';

/**
 * Joining a paid tier on a page (BAUPLAN section 20, E-1, criteria 2 and 3):
 * month or year, in the currency the fan picked (F-10), as a guest with an
 * address (F-64) or signed in. A fan with a TWINT mandate pays at once with
 * it; everyone else pays in Stripe's embedded checkout. The dialog has no
 * template (F-06); it follows the purchase dialog of section 19.
 */

/** TWINT pays in Swiss francs only. */
const TWINT_CURRENCY = 'CHF';

// ── What is joined ─────────────────────────────────────────────────────

export interface JoinItem {
  readonly tierId: string;
  readonly name: string;
  readonly month: Price;
  /** The yearly price in the month's currency, if the tier has one. */
  readonly year: Price | null;
}

/** A paid tier with a monthly price in the fan's currency, else the main one. */
export function joinItem(
  tier: Pick<TierFanView, 'id' | 'kind' | 'name' | 'prices'>,
  currency: string,
  main: string,
): JoinItem | null {
  if (tier.kind !== 'paid') return null;
  const { month, year } = tierPrices(tier, currency, main);
  if (month === null) return null;
  const price = ({ amount, currency: code }: Price): Price => ({ amount, currency: code });
  return {
    tierId: tier.id,
    name: tier.name,
    month: price(month),
    year: year === null ? null : price(year),
  };
}

export function joinPrice(item: JoinItem, interval: Interval): Price {
  return interval === 'year' && item.year !== null ? item.year : item.month;
}

/** A signed-in fan with a TWINT mandate pays at once with it, in francs (criterion 3). */
export function canPayWithTwint(
  item: JoinItem,
  viewer: { readonly signedIn: boolean; readonly twintMandate: boolean },
): boolean {
  return viewer.signedIn && viewer.twintMandate && item.month.currency === TWINT_CURRENCY;
}

// ── The details ────────────────────────────────────────────────────────

export type PayWith = 'twint' | 'checkout';

export interface JoinForm {
  readonly interval: Interval;
  /** A guest's address (F-64); signed in, the account's is used. */
  readonly email: string;
  /** A guest confirms the minimum age of 16 (proposal F-14). */
  readonly ageConfirmed: boolean;
  readonly pay: PayWith;
}

/** The form as it opens: with the interval the fan chose on the page («Monatlich», «Jährlich»). */
export function initialJoinForm(twint: boolean, interval: Interval = 'month'): JoinForm {
  return { interval, email: '', ageConfirmed: false, pay: twint ? 'twint' : 'checkout' };
}

export interface JoinProblems {
  readonly email?: EmailProblem;
  readonly age?: 'required';
}

/** The request for POST /v1/creators/:creatorId/subscriptions. */
export interface JoinRequest {
  readonly tierId: string;
  readonly interval: Interval;
  readonly currency: string;
  readonly locale: string;
  readonly pay: PayWith;
  readonly returnUrl: string;
  readonly email: string | null;
  readonly ageConfirmed: boolean;
}

export type CheckedJoin =
  | { readonly ok: true; readonly request: JoinRequest }
  | { readonly ok: false; readonly problems: JoinProblems };

export function checkJoin(
  item: JoinItem,
  form: JoinForm,
  context: {
    readonly signedIn: boolean;
    readonly twint: boolean;
    readonly locale: string;
    readonly returnUrl: string;
  },
): CheckedJoin {
  const problems: { -readonly [K in keyof JoinProblems]: JoinProblems[K] } = {};
  const email = form.email.trim();
  if (!context.signedIn) {
    if (email === '') problems.email = 'required';
    else if (email.length > 254 || !EMAIL_PATTERN.test(email)) problems.email = 'invalid';
    if (!form.ageConfirmed) problems.age = 'required';
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  const interval = form.interval === 'year' && item.year !== null ? 'year' : 'month';
  return {
    ok: true,
    request: {
      tierId: item.tierId,
      interval,
      currency: joinPrice(item, interval).currency,
      locale: context.locale,
      pay: context.twint && form.pay === 'twint' ? 'twint' : 'checkout',
      returnUrl: context.returnUrl,
      email: context.signedIn ? null : email,
      ageConfirmed: context.signedIn ? false : form.ageConfirmed,
    },
  };
}

/** Problems the API reports about a field of the join. */
export function joinFieldProblemOf(code: string): JoinProblems | null {
  switch (code) {
    case 'email_required':
      return { email: 'required' };
    case 'age_not_confirmed':
      return { age: 'required' };
    default:
      return null;
  }
}

/** Problems the API reports about the join as a whole. */
export const JOIN_PROBLEMS = [
  'own_page',
  'no_seat',
  'already_member',
  'join_pending',
  'price_unavailable',
  'twint_currency',
  'mandate_missing',
  'payments_unavailable',
  'second_factor_required',
  'not_found',
  'provider_unavailable',
  'provider_rejected',
] as const;
export type JoinProblem = (typeof JOIN_PROBLEMS)[number];

export function joinProblemOf(code: string): JoinProblem | null {
  return (JOIN_PROBLEMS as readonly string[]).includes(code) ? (code as JoinProblem) : null;
}

// ── What the API answers ───────────────────────────────────────────────

/** The answer to POST /v1/creators/:creatorId/subscriptions. */
export interface JoinOpened {
  readonly subscriptionId: string;
  /** `checkout`: Stripe's embedded checkout; `mandate`: the payment is on its way. */
  readonly via: 'checkout' | 'mandate';
  readonly status: SubscriptionStatus;
  readonly clientSecret: string | null;
  readonly publishableKey: string;
  readonly amount: number;
  readonly currency: string;
  readonly interval: Interval;
  readonly expiresAt: string | null;
}

/** GET /v1/creators/:creatorId/subscriptions/:id, for its member only. */
export interface JoinState {
  readonly id: string;
  readonly status: SubscriptionStatus;
  readonly tierId: string;
  readonly amount: number;
  readonly currency: string;
  readonly interval: Interval;
  readonly startedAt: string | null;
  readonly paidThrough: string | null;
}

/** Waiting for the first payment, a member, or nothing came of it. */
export type JoinOutcome = 'waiting' | 'member' | 'failed';

export function joinOutcome(status: SubscriptionStatus): JoinOutcome {
  switch (status) {
    case 'incomplete':
      return 'waiting';
    case 'active':
    case 'past_due':
    case 'paused':
      return 'member';
    case 'canceled':
    case 'expired':
      return 'failed';
  }
}

export function membershipPath(creatorId: string, subscriptionId: string): string {
  return `/v1/creators/${creatorId}/subscriptions/${subscriptionId}`;
}

/** The membership on the same origin, as a WebSocket address (M-10). */
export function liveMembershipUrl(
  pageUrl: string,
  creatorId: string,
  subscriptionId: string,
): string {
  const url = new URL(`${membershipPath(creatorId, subscriptionId)}/live`, pageUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

/** A message on the socket: `{ type: 'membership', status }`; anything else is ignored. */
export function membershipMessage(data: unknown): SubscriptionStatus | null {
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { type, status } = parsed as { type?: unknown; status?: unknown };
  if (type !== 'membership' || typeof status !== 'string') return null;
  return isSubscriptionStatus(status) ? status : null;
}

// ── Back from a payment elsewhere (TWINT, F-16) ────────────────────────

/** The API names the membership in the return address with this. */
export const MEMBERSHIP_PARAM = 'membership';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** This page without an earlier order or membership and without the fragment. */
export function joinReturnUrlOf(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.delete(ORDER_PARAM);
  url.searchParams.delete(MEMBERSHIP_PARAM);
  url.hash = '';
  return url.toString();
}

/** The membership a return named, if it is one. */
export function returnedMembership(pageUrl: string): string | null {
  const id = new URL(pageUrl).searchParams.get(MEMBERSHIP_PARAM);
  return id !== null && UUID.test(id) ? id : null;
}

/** The page's address once the return is handled: no membership in it any more. */
export function withoutReturnedMembership(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.delete(MEMBERSHIP_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}
