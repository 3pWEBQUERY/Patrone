import { todayIn, type CalendarDate } from '../creator/age';

/**
 * Payout accounts and their rhythm (PRD ON-10, A-1, ST-5; section 9).
 *
 * - A creator gets paid through a Stripe account of its own. The holder of
 *   that account is the creator, or for a creator under 18 the person with
 *   parental responsibility, whose identity check at Stripe counts as the
 *   identification (F-09).
 * - The account is ready once Stripe lets it receive transfers.
 * - Stripe pays out daily, weekly or monthly (PRD; the template only has
 *   weekly on Mondays and monthly on the 1st, which set the days).
 */

export const PAYOUT_HOLDERS = ['creator', 'guardian'] as const;
export type PayoutHolder = (typeof PAYOUT_HOLDERS)[number];

/** The status of a capability, as Stripe reports it. */
export const CAPABILITY_STATUSES = [
  'active',
  'pending',
  'restricted',
  'rejected',
  'unsupported',
] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

export const PAYOUT_INTERVALS = ['daily', 'weekly', 'monthly'] as const;
export type PayoutInterval = (typeof PAYOUT_INTERVALS)[number];

/** Template: «Wöchentlich, montags» is the rhythm a new page starts with. */
export const DEFAULT_PAYOUT_INTERVAL: PayoutInterval = 'weekly';
/** Template: weekly on Mondays. */
export const WEEKLY_PAYOUT_DAY = 'monday';
/** Template: monthly on the 1st. */
export const MONTHLY_PAYOUT_DAY = 1;

/** What Aera knows about a payout account, kept in step with Stripe. */
export interface PayoutAccountFacts {
  /** May the account receive transfers (null: not asked for yet). */
  readonly transfers: CapabilityStatus | null;
  /** May the account pay out to its bank (null: not asked for yet). */
  readonly payouts: CapabilityStatus | null;
  /** Stripe waits for the holder to give or correct something. */
  readonly actionNeeded: boolean;
  /** When the next requirement falls due; null for none. */
  readonly deadline: Date | null;
  /** Closed at Stripe; it never comes back. */
  readonly closed: boolean;
}

/**
 * What the Studio says about the account, in one word:
 *
 * - `incomplete`: the holder still has to give details at Stripe.
 * - `verifying`: everything is given; Stripe is checking.
 * - `active`: transfers arrive; `payoutsPaused` tells if the bank is reached.
 * - `restricted`: Stripe stopped transfers until the holder acts.
 * - `rejected`: Stripe will not work with the account; only support helps.
 */
export type PayoutAccountState = 'incomplete' | 'verifying' | 'active' | 'restricted' | 'rejected';

export function payoutAccountState(facts: PayoutAccountFacts): PayoutAccountState {
  if (facts.closed) return 'rejected';
  switch (facts.transfers) {
    case 'active':
      return 'active';
    case 'rejected':
    case 'unsupported':
      return 'rejected';
    case 'restricted':
      return facts.actionNeeded ? 'restricted' : 'verifying';
    case 'pending':
      return facts.actionNeeded ? 'incomplete' : 'verifying';
    case null:
      return 'incomplete';
  }
}

/** The checklist item «Auszahlung einrichten» is done: transfers arrive. */
export function isPayoutReady(facts: PayoutAccountFacts): boolean {
  return payoutAccountState(facts) === 'active';
}

/** Transfers arrive but Stripe holds them back from the bank. */
export function arePayoutsPaused(facts: PayoutAccountFacts): boolean {
  return isPayoutReady(facts) && facts.payouts !== 'active';
}

/**
 * Who holds the payout account of a creator: under 18 always the person
 * with parental responsibility (F-09).
 */
export function payoutHolderFor(ownerIsMinor: boolean): PayoutHolder {
  return ownerIsMinor ? 'guardian' : 'creator';
}

/**
 * At 18 the creator is asked to open an account of their own; until then
 * the payouts keep going to the guardian's account (F-09).
 */
export function needsOwnPayoutAccount(holder: PayoutHolder, ownerIsMinor: boolean): boolean {
  return holder === 'guardian' && !ownerIsMinor;
}

function addDays(date: CalendarDate, days: number): CalendarDate {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

/**
 * The day of the next payout after today in the platform's time zone, as
 * the template shows it: tomorrow, next Monday or the 1st of next month.
 * Stripe may move it by bank holidays; the Studio shows it as planned.
 */
export function nextPayoutDay(interval: PayoutInterval, timeZone: string, now: Date): CalendarDate {
  const today = todayIn(timeZone, now);
  switch (interval) {
    case 'daily':
      return addDays(today, 1);
    case 'weekly': {
      // getUTCDay: 0 is Sunday; days until the next Monday, never today.
      const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
      return addDays(today, ((8 - weekday) % 7) + (weekday === 1 ? 7 : 0));
    }
    case 'monthly': {
      const first = new Date(Date.UTC(today.year, today.month, MONTHLY_PAYOUT_DAY));
      return {
        year: first.getUTCFullYear(),
        month: first.getUTCMonth() + 1,
        day: first.getUTCDate(),
      };
    }
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the creator's share of a payment goes out (PRD section 9): new
 * creators get transfers a few days later, so that a chargeback can still
 * be covered. Who counts as new is F-51; both numbers are configuration.
 */
export function transferDueAt(input: {
  readonly paidAt: Date;
  /** The creator's first payment, or this one if it is the first. */
  readonly firstPaymentAt: Date;
  readonly delayDays: number;
  readonly newCreatorDays: number;
}): Date {
  const { paidAt, firstPaymentAt, delayDays, newCreatorDays } = input;
  for (const [name, value] of [
    ['delayDays', delayDays],
    ['newCreatorDays', newCreatorDays],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`${name} is a whole number of days, 0 or more`);
    }
  }
  const isNew = paidAt.getTime() - firstPaymentAt.getTime() < newCreatorDays * DAY_MS;
  return isNew ? new Date(paidAt.getTime() + delayDays * DAY_MS) : paidAt;
}
