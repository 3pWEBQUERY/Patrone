import type { SubscriptionStatus } from '@aera/domain';
import type { ProviderSubscription, ProviderSubscriptionStatus } from './provider.js';

/**
 * A membership as the provider describes it, in Aera's terms (section 20).
 * The worker takes it over after every event, the API after every action a
 * member takes; both hand it to `applyMembershipState` in `@aera/db`, whose
 * `MembershipState` has the same shape.
 */
export interface ProviderMembershipState {
  readonly status: SubscriptionStatus;
  /** Aera's price the membership pays now. */
  readonly priceId: string;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly cancelAt: Date | null;
  readonly endedAt: Date | null;
  readonly providerPaymentMethodId: string | null;
  /** A pause planned or running (F-60). */
  readonly pause: { readonly at: Date; readonly resumeAt: Date | null } | null;
  /** A change to a cheaper plan at the end of the period (F-61, point 2). */
  readonly change: { readonly priceId: string; readonly at: Date } | null;
  /** A change to a dearer plan waiting for its payment (F-61, point 1). */
  readonly pending: { readonly priceId: string; readonly until: Date } | null;
  /**
   * When a trial a code gave ends or ended (F-92, point 3); null without
   * one. Missing while a month given as a gift is held back as a trial
   * (point 4): that is no trial, and what Aera knows of the code's stays.
   */
  readonly trialEnd?: Date | null;
  /** The day the last month given as a gift moved the next payment to (F-92, point 4). */
  readonly giftUntil: Date | null;
  /** When the provider was read. */
  readonly at: Date;
}

/** Aera's price behind a price of the provider; null for a price Aera does not have. */
export type AeraPriceOf = (providerPriceId: string) => Promise<string | null>;

/** The provider names a price that is no tier price of this creator. */
export class ForeignPrice extends Error {
  constructor(readonly providerPriceId: string | null) {
    super(`The provider's price ${String(providerPriceId)} is no tier price of this creator`);
    this.name = 'ForeignPrice';
  }
}

const STATUS: Readonly<Record<ProviderSubscriptionStatus, SubscriptionStatus>> = {
  incomplete: 'incomplete',
  incomplete_expired: 'expired',
  trialing: 'active',
  active: 'active',
  // Payment recovery (section 21) decides what follows; until then access stays.
  past_due: 'past_due',
  unpaid: 'past_due',
  paused: 'paused',
  canceled: 'canceled',
};

/** Aera's word for the provider's status of a subscription. */
export function membershipStatusOf(status: ProviderSubscriptionStatus): SubscriptionStatus {
  return STATUS[status];
}

async function aeraPrice(priceOf: AeraPriceOf, providerPriceId: string | null): Promise<string> {
  const priceId = providerPriceId === null ? null : await priceOf(providerPriceId);
  if (priceId === null) throw new ForeignPrice(providerPriceId);
  return priceId;
}

/**
 * What the provider says about a membership, in Aera's terms. A plan the
 * provider dropped or finished, and a pause it ended, no longer count.
 * Throws `ForeignPrice` when a price is none of Aera's.
 */
export async function membershipStateOf(
  subscription: ProviderSubscription,
  at: Date,
  priceOf: AeraPriceOf,
): Promise<ProviderMembershipState> {
  const schedule =
    subscription.schedule !== null &&
    (subscription.schedule.status === 'not_started' || subscription.schedule.status === 'active')
      ? subscription.schedule
      : null;
  const pause =
    schedule?.pause === null ||
    schedule?.pause === undefined ||
    schedule.pause.resumeStatus === 'succeeded'
      ? null
      : { at: schedule.pause.pausesAt, resumeAt: schedule.pause.resumesAt };
  const change =
    schedule?.change === null || schedule?.change === undefined
      ? null
      : {
          priceId: await aeraPrice(priceOf, schedule.change.priceId),
          at: schedule.change.startsAt,
        };
  const waiting = subscription.pendingChange;
  const pending =
    waiting === null || waiting.priceId === null
      ? null
      : { priceId: await aeraPrice(priceOf, waiting.priceId), until: waiting.expiresAt };
  return {
    status: STATUS[subscription.status],
    priceId: await aeraPrice(priceOf, subscription.priceId),
    periodStart: subscription.periodStart,
    periodEnd: subscription.periodEnd,
    cancelAt: subscription.cancelAt,
    endedAt: subscription.endedAt,
    providerPaymentMethodId: subscription.paymentMethodId,
    pause,
    change,
    pending,
    ...(isGift(subscription) ? {} : { trialEnd: trialEndOf(subscription, at) }),
    giftUntil: subscription.giftUntil,
    at,
  };
}

/** The provider's trial is the month a gift held back (F-92, point 4). */
function isGift(subscription: ProviderSubscription): boolean {
  return (
    subscription.trialEnd !== null &&
    subscription.giftUntil?.getTime() === subscription.trialEnd.getTime()
  );
}

/**
 * When the trial ends or ended. The provider keeps the planned end after the
 * trial is over; once it no longer reports a trial, the trial ended no later
 * than now, even if Aera's clock has not reached the planned end yet.
 */
function trialEndOf(subscription: ProviderSubscription, at: Date): Date | null {
  const end = subscription.trialEnd;
  if (end === null || end <= at) return end;
  return subscription.status === 'trialing' || subscription.status === 'incomplete' ? end : at;
}
