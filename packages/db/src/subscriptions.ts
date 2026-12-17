import {
  isEndedSubscription,
  membershipAccessUntil,
  recoveryAccessUntil,
  RETENTION_DISCOUNT_DEFAULT,
  retentionDiscountProblem,
  type CancelReason,
  type Journal,
  type MembershipInterval,
  type PostedJournal,
  type RetentionDiscount,
  type RetentionOffer,
  type SubscriptionStatus,
  type PromoKind,
} from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { DbRuleViolation, isUniqueViolation, translateDbError } from './errors.js';
import { postJournalWith } from './ledger.js';
import type { OrderBuyer, OrderReader } from './orders.js';
import { ReceiptRace, takeReceiptNumber, withReceiptRetry } from './receipts.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * Memberships of fans in paid tiers (section 20; PRD E-1, B-2, B-3, F-5;
 * F-60 to F-64).
 *
 * - A membership opens before the checkout and holds a seat of its tier
 *   from then on; the database refuses one more than the tier has seats
 *   (migration mitgliedschaften).
 * - Billing runs at the payment provider. Its state comes back through
 *   `applyMembershipState`; a paid invoice through `payMembershipInvoice`,
 *   which books the payment, notes the invoice and moves the member's
 *   entitlement in one transaction of the creator.
 * - The entitlement follows the membership: one per membership and tier,
 *   its end where `membershipAccessUntil` says. An earlier tier's access
 *   ends where the current tier's began.
 * - What only Aera knows stays here: a guest's address until the first
 *   payment, pauses, cancellations with their reason, the discount, and
 *   that the e-mail about joining went out.
 *
 * Everything about one creator's memberships goes through the creator's
 * TenantDb. The platform side (`createMemberships`) finds the creator
 * behind the provider's ids, lists a person's own memberships at all
 * creators, counts receipt numbers and keeps the fans' customers and TWINT
 * mandates at the provider.
 */

export type MembershipLocale = 'de-CH' | 'en';

/**
 * The promo code a membership joined with (F-92): a discount from its start,
 * of `percent` for `months` (null: for good), or a trial of `trialDays`.
 */
export interface MembershipPromo {
  readonly id: string;
  readonly code: string;
  readonly kind: PromoKind;
  /** Null for a trial. */
  readonly percent: number | null;
  readonly months: number | null;
  /** Null for a discount. */
  readonly trialDays: number | null;
}

export interface MembershipRow {
  readonly id: string;
  readonly creatorId: string;
  readonly userId: string | null;
  readonly guest: boolean;
  readonly guestEmail: string | null;
  readonly locale: MembershipLocale;
  readonly tierId: string;
  readonly priceId: string;
  readonly amount: number;
  readonly currency: string;
  readonly interval: MembershipInterval;
  readonly tierSince: Date | null;
  readonly status: SubscriptionStatus;
  readonly providerCustomerId: string;
  readonly providerSessionId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly paymentMethod: string | null;
  readonly providerPaymentMethodId: string | null;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly paidThrough: Date | null;
  readonly startedAt: Date | null;
  readonly cancelAt: Date | null;
  readonly endedAt: Date | null;
  readonly pauseAt: Date | null;
  readonly resumeAt: Date | null;
  readonly changePriceId: string | null;
  readonly changeAt: Date | null;
  readonly pendingPriceId: string | null;
  readonly pendingUntil: Date | null;
  readonly discountPercent: number | null;
  readonly discountMonths: number | null;
  readonly discountAt: Date | null;
  /** The promo code the member joined with, and its terms (F-92). */
  readonly promo: MembershipPromo | null;
  readonly joinedMailedAt: Date | null;
  /** The end of a trial, as the provider has it (F-92, point 3); null without one. */
  readonly trialEndsAt: Date | null;
  /** The day the last month given as a gift moved the next payment to (F-92, point 4). */
  readonly giftUntil: Date | null;
  /** When the e-mail before the trial's end was queued. */
  readonly trialMailedAt: Date | null;
  readonly syncedAt: Date | null;
  readonly createdAt: Date;
}

const MEMBERSHIP = {
  id: true,
  creatorId: true,
  userId: true,
  guest: true,
  guestEmail: true,
  locale: true,
  tierId: true,
  priceId: true,
  amount: true,
  currency: true,
  interval: true,
  tierSince: true,
  status: true,
  providerCustomerId: true,
  providerSessionId: true,
  providerSubscriptionId: true,
  paymentMethod: true,
  providerPaymentMethodId: true,
  periodStart: true,
  periodEnd: true,
  paidThrough: true,
  startedAt: true,
  cancelAt: true,
  endedAt: true,
  pauseAt: true,
  resumeAt: true,
  changePriceId: true,
  changeAt: true,
  pendingPriceId: true,
  pendingUntil: true,
  discountPercent: true,
  discountMonths: true,
  discountAt: true,
  promoCode: {
    select: { id: true, code: true, kind: true, percent: true, months: true, trialDays: true },
  },
  joinedMailedAt: true,
  trialEndsAt: true,
  giftUntil: true,
  trialMailedAt: true,
  syncedAt: true,
  createdAt: true,
} as const;

type StoredMembership = Omit<MembershipRow, 'locale' | 'promo'> & {
  locale: string;
  promoCode: (Omit<MembershipPromo, 'kind'> & { kind: string }) | null;
};

function toMembership(row: StoredMembership): MembershipRow {
  const { promoCode, ...rest } = row;
  // The check constraints subscriptions_locale and promo_codes_kind allow these only.
  return {
    ...rest,
    locale: row.locale as MembershipLocale,
    promo: promoCode === null ? null : { ...promoCode, kind: promoCode.kind as PromoKind },
  };
}

/** The statuses in which a membership holds a seat of its tier (`holdsSeat` in @aera/domain). */
const HOLDING: SubscriptionStatus[] = ['incomplete', 'active', 'past_due', 'paused'];

/** The statuses of a membership that runs and was paid for (`isRunningPaidMembership`). */
const RUNNING_PAID: SubscriptionStatus[] = ['active', 'past_due', 'paused'];

export class MembershipError extends Error {
  readonly code:
    /** No such membership, tier or price of this creator. */
    | 'not_found'
    /** The tier has no free seat (E-1, F-61 point 3). */
    | 'no_seat'
    /** The membership already met the provider, or is no longer incomplete. */
    | 'not_open'
    /** The membership expired without a payment; a late payment needs a look by hand. */
    | 'not_payable'
    /** A guest's membership needs the member's account when it is paid. */
    | 'buyer_missing'
    /** The booking is not the payment of this invoice. */
    | 'wrong_booking'
    /** A setting lies outside its bounds (F-62, point 3). */
    | 'invalid'
    /** The promo code stopped, is for another tier, is used up or not for this fan (F-92). */
    | 'promo_unavailable';

  constructor(code: MembershipError['code'], message: string) {
    super(message);
    this.name = 'MembershipError';
    this.code = code;
  }
}

/** Turns the database's refusal of a seat into `no_seat`; other errors as they are. */
export function seatRefusal(error: unknown): unknown {
  const translated = translateDbError(error);
  if (translated instanceof DbRuleViolation && translated.rule === 'seatTaken') {
    return new MembershipError('no_seat', 'The tier has no free seat');
  }
  if (translated instanceof DbRuleViolation && translated.rule === 'promoUnavailable') {
    return new MembershipError('promo_unavailable', 'The promo code cannot be redeemed');
  }
  return translated;
}

// ── Opening ────────────────────────────────────────────────────────────

export interface NewMembership {
  readonly tierId: string;
  /** The tier's price in force in the fan's currency, monthly or yearly. */
  readonly priceId: string;
  readonly buyer: OrderBuyer;
  readonly locale: MembershipLocale;
  /** The provider's customer the membership is billed to. */
  readonly providerCustomerId: string;
  /** The promo code the fan redeems (F-92); the database checks it again. */
  readonly promoCodeId?: string | null;
}

/**
 * Opens a membership: incomplete, holding a seat of its tier. A full tier
 * is refused with `no_seat`; nothing is stored then.
 */
export async function openMembership(
  tenant: TenantDb,
  input: NewMembership,
): Promise<MembershipRow> {
  if (!isUuid(input.tierId) || !isUuid(input.priceId)) {
    throw new MembershipError('not_found', 'No such tier or price of this creator');
  }
  const price = await tenant.price.findFirst({
    where: {
      id: input.priceId,
      tierId: input.tierId,
      supersededAt: null,
      tier: { kind: 'paid', deletedAt: null },
    },
    select: { amount: true, currency: true, interval: true },
  });
  if (price === null || price.interval === null) {
    throw new MembershipError('not_found', 'No such price in force of a paid tier');
  }
  try {
    const row = await tenant.subscription.create({
      data: {
        creatorId: tenant.creatorId,
        tierId: input.tierId,
        priceId: input.priceId,
        amount: price.amount,
        currency: price.currency,
        interval: price.interval,
        userId: input.buyer.kind === 'user' ? input.buyer.userId : null,
        guest: input.buyer.kind === 'guest',
        guestEmail: input.buyer.kind === 'guest' ? input.buyer.email : null,
        claimHash: input.buyer.kind === 'guest' ? Uint8Array.from(input.buyer.claimHash) : null,
        locale: input.locale,
        providerCustomerId: input.providerCustomerId,
        promoCodeId: input.promoCodeId ?? null,
      },
      select: MEMBERSHIP,
    });
    return toMembership(row);
  } catch (error) {
    throw seatRefusal(error);
  }
}

export async function findMembership(
  tenant: TenantDb,
  subscriptionId: string,
): Promise<MembershipRow | null> {
  if (!isUuid(subscriptionId)) return null;
  const row = await tenant.subscription.findFirst({
    where: { id: subscriptionId },
    select: MEMBERSHIP,
  });
  return row === null ? null : toMembership(row);
}

/** A membership its member or its guest browser follows; null for anyone else. */
export async function findMemberMembership(
  tenant: TenantDb,
  subscriptionId: string,
  reader: OrderReader,
): Promise<MembershipRow | null> {
  if (!isUuid(subscriptionId)) return null;
  const by = readerWhere(reader);
  if (by.length === 0) return null;
  const row = await tenant.subscription.findFirst({
    where: { id: subscriptionId, OR: by },
    select: MEMBERSHIP,
  });
  return row === null ? null : toMembership(row);
}

/** The memberships of the person, or of the guest browser with this purchase key. */
function readerWhere(reader: OrderReader): Prisma.SubscriptionWhereInput[] {
  const by: Prisma.SubscriptionWhereInput[] = [];
  if (reader.userId !== null && isUuid(reader.userId)) by.push({ userId: reader.userId });
  if (reader.claimHash !== null && /^[0-9a-f]{64}$/.test(reader.claimHash)) {
    by.push({ claimHash: Uint8Array.from(Buffer.from(reader.claimHash, 'hex')) });
  }
  return by;
}

/**
 * The membership that runs for this reader at the creator, paid or paused,
 * the newest first: the page says «Du bist Mitglied». Null for anyone else.
 */
export async function runningMembershipOf(
  tenant: TenantDb,
  reader: OrderReader,
): Promise<MembershipRow | null> {
  const by = readerWhere(reader);
  if (by.length === 0) return null;
  const row = await tenant.subscription.findFirst({
    where: { status: { in: RUNNING_PAID }, OR: by },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: MEMBERSHIP,
  });
  return row === null ? null : toMembership(row);
}

/**
 * The person's membership at this creator that holds a seat, the newest
 * first; null if there is none. A fan joins a creator once.
 */
export async function currentMembershipOf(
  tenant: TenantDb,
  userId: string,
): Promise<MembershipRow | null> {
  if (!isUuid(userId)) return null;
  const row = await tenant.subscription.findFirst({
    where: { userId, status: { in: HOLDING } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: MEMBERSHIP,
  });
  return row === null ? null : toMembership(row);
}

/**
 * Whether the person has another membership at this creator that runs and
 * will be billed again: paid or paused, not cancelled. A guest who joins with
 * the address of a member makes a second one (F-65); the e-mail about joining
 * says so, so that nobody pays twice without noticing.
 */
export async function hasOtherBilledMembership(
  tenant: TenantDb,
  userId: string,
  exceptId: string,
): Promise<boolean> {
  if (!isUuid(userId)) return false;
  const row = await tenant.subscription.findFirst({
    where: { userId, id: { not: exceptId }, status: { in: RUNNING_PAID }, cancelAt: null },
    select: { id: true },
  });
  return row !== null;
}

/** Notes the provider's checkout of an incomplete membership; once. */
export async function attachMembershipCheckout(
  tenant: TenantDb,
  subscriptionId: string,
  sessionId: string,
): Promise<void> {
  const { count } = await tenant.subscription.updateMany({
    where: {
      id: subscriptionId,
      status: 'incomplete',
      providerSessionId: null,
      providerSubscriptionId: null,
    },
    data: { providerSessionId: sessionId },
  });
  if (count === 0) {
    if ((await findMembership(tenant, subscriptionId)) === null) {
      throw new MembershipError('not_found', 'No such membership of this creator');
    }
    throw new MembershipError('not_open', 'The membership already met the provider');
  }
}

/** Notes the provider's subscription; again with the same id does nothing. */
export async function attachProviderSubscription(
  tenant: TenantDb,
  subscriptionId: string,
  providerSubscriptionId: string,
): Promise<void> {
  const { count } = await tenant.subscription.updateMany({
    where: { id: subscriptionId, providerSubscriptionId: null },
    data: { providerSubscriptionId },
  });
  if (count === 1) return;
  const row = await findMembership(tenant, subscriptionId);
  if (row === null) throw new MembershipError('not_found', 'No such membership of this creator');
  if (row.providerSubscriptionId !== providerSubscriptionId) {
    throw new MembershipError(
      'not_open',
      'The membership has another subscription at the provider',
    );
  }
}

export type MembershipChange =
  | { readonly status: 'changed'; readonly membership: MembershipRow }
  | { readonly status: 'unchanged'; readonly membership: MembershipRow };

/**
 * The first payment never came (the checkout ran out, or the provider gave
 * up): the membership expires, frees its seat and forgets a guest's address.
 */
export async function expireMembership(
  tenant: TenantDb,
  input: { readonly subscriptionId: string; readonly at: Date },
): Promise<MembershipChange> {
  return tenant.transaction(async (tx) => {
    const { count } = await tx.subscription.updateMany({
      where: { id: input.subscriptionId, status: 'incomplete' },
      data: { status: 'expired', endedAt: input.at, guestEmail: null, updatedAt: input.at },
    });
    const membership = await lockedMembership(tx, input.subscriptionId);
    return { status: count === 1 ? 'changed' : 'unchanged', membership };
  });
}

async function lockedMembership(tx: TenantModels, subscriptionId: string): Promise<MembershipRow> {
  const row = await tx.subscription.findFirst({
    where: { id: subscriptionId },
    select: MEMBERSHIP,
  });
  if (row === null) throw new MembershipError('not_found', 'No such membership of this creator');
  return toMembership(row);
}

/**
 * Takes the row lock of a membership for the rest of the transaction; a
 * second delivery of the same event waits here until the first commits.
 */
export async function lock(
  tx: TenantModels,
  subscriptionId: string,
  at: Date,
): Promise<MembershipRow> {
  const { count } = await tx.subscription.updateMany({
    where: { id: subscriptionId },
    data: { updatedAt: at },
  });
  if (count === 0) throw new MembershipError('not_found', 'No such membership of this creator');
  return lockedMembership(tx, subscriptionId);
}

// ── The provider's state ───────────────────────────────────────────────

/** What the provider says about a membership, in Aera's terms (the worker maps it). */
export interface MembershipState {
  readonly status: SubscriptionStatus;
  /** Aera's price the membership pays now. */
  readonly priceId: string;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  /** When it ends as cancelled; null while it runs on. */
  readonly cancelAt: Date | null;
  readonly endedAt: Date | null;
  readonly providerPaymentMethodId: string | null;
  /** The provider's name of the payment method; leave out to keep the one noted. */
  readonly paymentMethod?: string | null;
  /** A pause planned or running (F-60). */
  readonly pause: { readonly at: Date; readonly resumeAt: Date | null } | null;
  /** A change to a cheaper plan at the end of the period (F-61, point 2). */
  readonly change: { readonly priceId: string; readonly at: Date } | null;
  /** A change to a dearer plan waiting for its payment (F-61, point 1). */
  readonly pending: { readonly priceId: string; readonly until: Date } | null;
  /** The end of a trial (F-92, point 3); leave out to keep the one noted. */
  readonly trialEnd?: Date | null;
  /** The day a month given as a gift moved the next payment to (F-92, point 4); leave out to keep it. */
  readonly giftUntil?: Date | null;
  /** When the provider was read. */
  readonly at: Date;
}

interface PaidFacts {
  readonly paidAt: Date;
  readonly periodEnd: Date;
}

/**
 * The status to store. Started means paid once: before that, a membership
 * is incomplete, or expired if the provider ended it. A paid one is never
 * incomplete or expired again; canceled and expired stay.
 */
function statusAfter(
  row: MembershipRow,
  wanted: SubscriptionStatus,
  started: Date | null,
): SubscriptionStatus {
  if (isEndedSubscription(row.status)) return row.status;
  if (started === null) {
    return wanted === 'canceled' || wanted === 'expired' ? 'expired' : 'incomplete';
  }
  if (wanted === 'incomplete') return 'active';
  if (wanted === 'expired') return 'canceled';
  return wanted;
}

async function tierOfPrice(
  tx: TenantModels,
  priceId: string,
): Promise<{
  tierId: string;
  amount: number;
  interval: MembershipInterval;
}> {
  const price = isUuid(priceId)
    ? await tx.price.findFirst({
        where: { id: priceId },
        select: { tierId: true, amount: true, interval: true },
      })
    : null;
  if (price === null || price.tierId === null || price.interval === null) {
    throw new MembershipError('not_found', `No tier price ${priceId} of this creator`);
  }
  return { tierId: price.tierId, amount: price.amount, interval: price.interval };
}

/** Writes the provider's state (and a payment's facts) and moves the entitlement after it. */
export async function applyState(
  tx: TenantModels,
  row: MembershipRow,
  state: MembershipState,
  options: { readonly paid?: PaidFacts; readonly keepReservations?: boolean },
): Promise<MembershipRow> {
  const { paid } = options;
  const startedAt = row.startedAt ?? paid?.paidAt ?? null;
  const status = statusAfter(row, state.status, startedAt);
  const ended = status === 'canceled' || status === 'expired';
  const plan = state.priceId === row.priceId ? null : await tierOfPrice(tx, state.priceId);
  const tierId = plan?.tierId ?? row.tierId;
  let tierSince = row.tierSince;
  if (startedAt !== null) {
    if (tierSince === null) tierSince = paid?.paidAt ?? startedAt;
    else if (tierId !== row.tierId) {
      // A planned change takes effect when it was planned for; any other at once.
      tierSince =
        row.changePriceId === state.priceId && row.changeAt !== null ? row.changeAt : state.at;
    }
  }
  const paidThrough =
    paid === undefined
      ? row.paidThrough
      : row.paidThrough === null || paid.periodEnd > row.paidThrough
        ? paid.periodEnd
        : row.paidThrough;
  const keep = options.keepReservations === true;
  const data: Prisma.SubscriptionUpdateManyMutationInput & { tierId?: string; priceId?: string } = {
    status,
    startedAt,
    tierSince,
    paidThrough,
    periodStart: state.periodStart,
    periodEnd: state.periodStart === null ? null : state.periodEnd,
    cancelAt: ended ? row.cancelAt : state.cancelAt,
    endedAt: ended ? (row.endedAt ?? state.endedAt ?? state.at) : null,
    pauseAt: ended ? null : (state.pause?.at ?? null),
    resumeAt: ended ? null : (state.pause?.resumeAt ?? null),
    providerPaymentMethodId: state.providerPaymentMethodId,
    ...(state.paymentMethod === undefined ? {} : { paymentMethod: state.paymentMethod }),
    ...(state.trialEnd === undefined ? {} : { trialEndsAt: state.trialEnd }),
    ...(state.giftUntil === undefined ? {} : { giftUntil: state.giftUntil }),
    syncedAt: state.at,
    updatedAt: state.at,
  };
  if (plan !== null) {
    Object.assign(data, {
      tierId: plan.tierId,
      priceId: state.priceId,
      amount: plan.amount,
      interval: plan.interval,
    });
  }
  if (!keep) {
    Object.assign(data, {
      changePriceId: ended ? null : (state.change?.priceId ?? null),
      changeAt: ended ? null : (state.change?.at ?? null),
      pendingPriceId: ended ? null : (state.pending?.priceId ?? null),
      pendingUntil: ended ? null : (state.pending?.until ?? null),
    });
  } else if (ended) {
    Object.assign(data, {
      changePriceId: null,
      changeAt: null,
      pendingPriceId: null,
      pendingUntil: null,
    });
  }
  await tx.subscription.updateMany({ where: { id: row.id }, data });
  const updated = await lockedMembership(tx, row.id);
  await followAccess(tx, updated, state.at);
  return updated;
}

/**
 * Takes over the provider's state of a membership: status, period, plan,
 * planned pause and change, cancellation. The entitlement follows.
 *
 * A change or a pending change to another tier takes a seat there; the API
 * takes it before it asks the provider, so the provider's state finds it
 * taken. Should the provider name a change Aera did not plan and the tier
 * be full, `no_seat` is thrown; `keepReservations` then takes over the rest
 * and keeps the planned changes Aera knows.
 */
export async function applyMembershipState(
  tenant: TenantDb,
  subscriptionId: string,
  state: MembershipState,
  options: { readonly keepReservations?: boolean } = {},
): Promise<MembershipRow> {
  try {
    return await tenant.transaction(async (tx) => {
      const row = await lock(tx, subscriptionId, state.at);
      return applyState(tx, row, state, options);
    });
  } catch (error) {
    throw seatRefusal(error);
  }
}

// ── Access ─────────────────────────────────────────────────────────────

interface HeldEntitlement {
  readonly id: string;
  readonly resourceId: string;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
}

/** Ends an entitlement at `end`; one that would end before it began is revoked. */
async function endAt(tx: TenantModels, held: HeldEntitlement, end: Date, at: Date): Promise<void> {
  await tx.entitlement.update({
    where: { id: held.id },
    data: end.getTime() > held.startsAt.getTime() ? { endsAt: end } : { revokedAt: at },
  });
}

/**
 * Moves the member's entitlement after the membership (section 20): to the
 * current tier from `tier_since` to `membershipAccessUntil`, an earlier
 * tier's ending at `tier_since`. Nothing before the first payment. An open
 * payment recovery keeps access to its deadline (section 21).
 */
export async function followAccess(tx: TenantModels, row: MembershipRow, at: Date): Promise<void> {
  const { userId, tierSince } = row;
  if (userId === null || row.startedAt === null || tierSince === null) return;
  const recovery = await tx.paymentRecovery.findFirst({
    where: { subscriptionId: row.id, status: 'open' },
    select: { deadline: true, continuesPaidTime: true },
  });
  const until = membershipAccessUntil({
    status: row.status,
    cancelAtPeriodEnd: row.cancelAt !== null,
    currentPeriodEnd: row.periodEnd,
    paidThrough: row.paidThrough,
    endedAt: row.endedAt,
    recoveryUntil: recovery === null ? null : recoveryAccessUntil(recovery),
  });
  const held: HeldEntitlement[] = await tx.entitlement.findMany({
    where: { sourceType: 'subscription', sourceId: row.id, revokedAt: null },
    select: { id: true, resourceId: true, startsAt: true, endsAt: true },
  });
  let current: HeldEntitlement | null = null;
  for (const entitlement of held) {
    const ended = entitlement.endsAt !== null && entitlement.endsAt <= tierSince;
    if (entitlement.resourceId === row.tierId && !ended) {
      current = entitlement;
    } else if (entitlement.resourceId === row.tierId) {
      // Access to this tier from an earlier time in it; a new one begins.
      await tx.entitlement.update({ where: { id: entitlement.id }, data: { revokedAt: at } });
    } else if (!ended) {
      await endAt(tx, entitlement, tierSince, at);
    }
  }
  if (current === null) {
    if (until !== null && until > tierSince) {
      await tx.entitlement.create({
        data: {
          creatorId: row.creatorId,
          userId,
          resourceType: 'tier',
          resourceId: row.tierId,
          sourceType: 'subscription',
          sourceId: row.id,
          startsAt: tierSince,
          endsAt: until,
        },
      });
    }
    return;
  }
  if (until === null) {
    await tx.entitlement.update({ where: { id: current.id }, data: { revokedAt: at } });
  } else if (current.endsAt?.getTime() !== until.getTime()) {
    await endAt(tx, current, until, at);
  }
}

// ── Paid invoices ──────────────────────────────────────────────────────

export interface MembershipPaymentRow {
  readonly id: string;
  readonly creatorId: string;
  readonly subscriptionId: string;
  readonly userId: string;
  readonly tierId: string;
  readonly priceId: string;
  readonly amount: number;
  readonly currency: string;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly billingReason: string;
  readonly providerInvoiceId: string;
  readonly providerPaymentId: string;
  readonly providerChargeId: string | null;
  readonly paymentMethod: string | null;
  readonly paymentId: string;
  readonly receiptNumber: string | null;
  readonly paidAt: Date;
}

const PAYMENT = {
  id: true,
  creatorId: true,
  subscriptionId: true,
  userId: true,
  tierId: true,
  priceId: true,
  amount: true,
  currency: true,
  periodStart: true,
  periodEnd: true,
  billingReason: true,
  providerInvoiceId: true,
  providerPaymentId: true,
  providerChargeId: true,
  paymentMethod: true,
  paymentId: true,
  receiptNumber: true,
  paidAt: true,
} as const;

/** How the payment of an invoice is found in the ledger. */
export function membershipPaymentKey(providerInvoiceId: string): string {
  return `invoice:${providerInvoiceId}:payment`;
}

export interface MembershipInvoice {
  readonly subscriptionId: string;
  /** A guest's account (F-64); ignored once the membership has its member. */
  readonly userId: string | null;
  readonly providerInvoiceId: string;
  readonly providerPaymentId: string;
  readonly providerChargeId: string | null;
  readonly paymentMethod: string | null;
  /** The provider's reason, e.g. subscription_create, subscription_cycle. */
  readonly billingReason: string;
  /** Aera's price the invoice paid for. */
  readonly priceId: string;
  /** What the member paid, tax included; minor units. */
  readonly amount: number;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly paidAt: Date;
  /** The booking, built with `paymentJournal` under `membershipPaymentKey`. */
  readonly journal: Journal;
}

export type PaidInvoice =
  | {
      readonly status: 'paid';
      readonly membership: MembershipRow;
      readonly payment: MembershipPaymentRow;
      readonly journal: PostedJournal;
    }
  /** A second delivery: the invoice was booked already; nothing changed. */
  | {
      readonly status: 'already_paid';
      readonly membership: MembershipRow;
      readonly payment: MembershipPaymentRow;
    };

/**
 * Books a paid invoice in one transaction: the payment, the invoice with
 * the period it pays, the member of a guest's membership, the provider's
 * state read with it, and the entitlement after it. An expired membership
 * is refused (`not_payable`): that money needs a look by hand.
 * `keepReservations` works as for `applyMembershipState`, so that a change
 * the provider names into a full tier does not keep the payment unbooked.
 */
export async function payMembershipInvoice(
  tenant: TenantDb,
  invoice: MembershipInvoice,
  state: MembershipState,
  options: { readonly keepReservations?: boolean } = {},
): Promise<PaidInvoice> {
  const { journal } = invoice;
  if (journal.creatorId !== tenant.creatorId) {
    throw new MembershipError('wrong_booking', 'The booking belongs to another creator');
  }
  if (
    journal.kind !== 'payment' ||
    journal.idempotencyKey !== membershipPaymentKey(invoice.providerInvoiceId)
  ) {
    throw new MembershipError('wrong_booking', 'The booking is not the payment of this invoice');
  }
  try {
    return await tenant.transaction(async (tx) => {
      let row = await lock(tx, invoice.subscriptionId, state.at);
      const known = await tx.subscriptionPayment.findFirst({
        where: { providerInvoiceId: invoice.providerInvoiceId },
        select: PAYMENT,
      });
      if (known !== null) {
        if (known.subscriptionId !== row.id) {
          throw new MembershipError('wrong_booking', 'The invoice belongs to another membership');
        }
        return { status: 'already_paid', membership: row, payment: known };
      }
      if (row.status === 'expired') {
        throw new MembershipError('not_payable', 'The membership expired before it was paid');
      }
      const userId = row.userId ?? invoice.userId;
      if (userId === null) {
        throw new MembershipError('buyer_missing', 'A guest membership needs the member account');
      }
      const plan = await tierOfPrice(tx, invoice.priceId);
      const booked = await postJournalWith(tx, journal);
      if (row.userId === null) {
        await tx.subscription.updateMany({
          where: { id: row.id },
          data: { userId, guestEmail: null },
        });
        row = { ...row, userId, guestEmail: null };
      }
      const payment = await tx.subscriptionPayment.create({
        data: {
          creatorId: tenant.creatorId,
          subscriptionId: row.id,
          userId,
          tierId: plan.tierId,
          priceId: invoice.priceId,
          amount: invoice.amount,
          currency: row.currency,
          periodStart: invoice.periodStart,
          periodEnd: invoice.periodEnd,
          billingReason: invoice.billingReason,
          providerInvoiceId: invoice.providerInvoiceId,
          providerPaymentId: invoice.providerPaymentId,
          providerChargeId: invoice.providerChargeId,
          paymentMethod: invoice.paymentMethod,
          paymentId: booked.journal.id,
          paidAt: invoice.paidAt,
        },
        select: PAYMENT,
      });
      // A renewal that failed first and is paid now: the recovery succeeded.
      await tx.paymentRecovery.updateMany({
        where: {
          providerInvoiceId: invoice.providerInvoiceId,
          subscriptionId: row.id,
          status: 'open',
        },
        data: { status: 'recovered', closedAt: invoice.paidAt, updatedAt: state.at },
      });
      const membership = await applyState(
        tx,
        row,
        {
          ...state,
          ...(invoice.paymentMethod === null ? {} : { paymentMethod: invoice.paymentMethod }),
        },
        { ...options, paid: { paidAt: invoice.paidAt, periodEnd: invoice.periodEnd } },
      );
      return { status: 'paid', membership, payment, journal: booked.journal };
    });
  } catch (error) {
    throw seatRefusal(error);
  }
}

/** An invoice the provider closed as paid without any money: its total was 0 (F-92). */
export interface FreeInvoice {
  readonly subscriptionId: string;
  /** A guest's account (F-64); ignored once the membership has its member. */
  readonly userId: string | null;
  readonly periodEnd: Date;
  /** When the provider closed it. */
  readonly at: Date;
}

/**
 * A period the member owes nothing for, as a promo code of 100 % gives
 * (F-92): it begins the membership and gives access to its end like a paid
 * one, but books nothing, as no money moved. The provider's state is taken
 * over with it. Repeating it changes nothing.
 */
export async function coverFreeInvoice(
  tenant: TenantDb,
  invoice: FreeInvoice,
  state: MembershipState,
): Promise<MembershipRow> {
  try {
    return await tenant.transaction(async (tx) => {
      let row = await lock(tx, invoice.subscriptionId, state.at);
      if (row.status === 'expired') {
        throw new MembershipError('not_payable', 'The membership expired before it began');
      }
      const userId = row.userId ?? invoice.userId;
      if (userId === null) {
        throw new MembershipError('buyer_missing', 'A guest membership needs the member account');
      }
      if (row.userId === null) {
        await tx.subscription.updateMany({
          where: { id: row.id },
          data: { userId, guestEmail: null },
        });
        row = { ...row, userId, guestEmail: null };
      }
      return applyState(tx, row, state, {
        paid: { paidAt: invoice.at, periodEnd: invoice.periodEnd },
      });
    });
  } catch (error) {
    throw seatRefusal(error);
  }
}

/** The paid invoices of a membership, the newest first. */
export async function membershipPayments(
  tenant: TenantDb,
  subscriptionId: string,
): Promise<MembershipPaymentRow[]> {
  if (!isUuid(subscriptionId)) return [];
  return tenant.subscriptionPayment.findMany({
    where: { subscriptionId },
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    select: PAYMENT,
  });
}

/**
 * Notes that the e-mail about joining is queued; true only for the call that
 * noted it, so that the e-mail goes once (F-64, point 4).
 */
export async function markMembershipMailed(
  tenant: TenantDb,
  subscriptionId: string,
  at: Date,
): Promise<boolean> {
  const { count } = await tenant.subscription.updateMany({
    where: { id: subscriptionId, startedAt: { not: null }, joinedMailedAt: null },
    data: { joinedMailedAt: at },
  });
  return count === 1;
}

/**
 * Notes that the e-mail before the end of a trial is queued; true only for
 * the call that noted it, while the trial still runs, so that it goes once.
 */
export async function markTrialMailed(
  tenant: TenantDb,
  subscriptionId: string,
  at: Date,
): Promise<boolean> {
  if (!isUuid(subscriptionId)) return false;
  const { count } = await tenant.subscription.updateMany({
    where: { id: subscriptionId, trialEndsAt: { gt: at }, trialMailedAt: null },
    data: { trialMailedAt: at },
  });
  return count === 1;
}

// ── Seats ──────────────────────────────────────────────────────────────

/**
 * Seats taken per tier: by memberships in the tier and by those changing to
 * it, as the database counts them. Tiers without a holder are missing.
 */
export async function seatsTaken(
  tenant: TenantDb,
  tierIds: readonly string[],
): Promise<Map<string, number>> {
  const ids = [...new Set(tierIds.filter(isUuid))];
  const taken = new Map<string, number>();
  if (ids.length === 0) return taken;
  const add = (tierId: string, count: number) =>
    taken.set(tierId, (taken.get(tierId) ?? 0) + count);
  const inTier = await tenant.subscription.groupBy({
    by: ['tierId'],
    where: { tierId: { in: ids }, status: { in: HOLDING } },
    _count: { _all: true },
  });
  for (const group of inTier) add(group.tierId, group._count._all);
  const moving = await tenant.subscription.findMany({
    where: {
      status: { in: HOLDING },
      OR: [{ changePrice: { tierId: { in: ids } } }, { pendingPrice: { tierId: { in: ids } } }],
    },
    select: {
      tierId: true,
      changePrice: { select: { tierId: true } },
      pendingPrice: { select: { tierId: true } },
    },
  });
  for (const row of moving) {
    const targets = new Set([row.changePrice?.tierId, row.pendingPrice?.tierId]);
    for (const target of targets) {
      if (target != null && target !== row.tierId && ids.includes(target)) add(target, 1);
    }
  }
  return taken;
}

/** Whether a tier has members or fans on their way in (F-63: it cannot be deleted then). */
export async function tierHasMembers(tenant: TenantDb, tierId: string): Promise<boolean> {
  return ((await seatsTaken(tenant, [tierId])).get(tierId) ?? 0) > 0;
}

/** Whether a membership runs and is paid for (F-13, F-54, F-63). */
export async function hasRunningMemberships(tenant: TenantDb): Promise<boolean> {
  return (
    (await tenant.subscription.count({ where: { status: { in: RUNNING_PAID } }, take: 1 })) > 0
  );
}

/**
 * Plans a change to a cheaper plan at `at`, or takes it back (null). A
 * change to another tier takes a seat there now; a full tier is `no_seat`.
 */
export async function reserveChange(
  tenant: TenantDb,
  subscriptionId: string,
  change: { readonly priceId: string; readonly at: Date } | null,
): Promise<void> {
  await reserve(tenant, subscriptionId, {
    changePriceId: change?.priceId ?? null,
    changeAt: change?.at ?? null,
  });
}

/**
 * Notes a change to a dearer plan that waits for its payment until `until`,
 * or clears it (null). It takes a seat in the new tier at once.
 */
export async function reservePending(
  tenant: TenantDb,
  subscriptionId: string,
  pending: { readonly priceId: string; readonly until: Date } | null,
): Promise<void> {
  await reserve(tenant, subscriptionId, {
    pendingPriceId: pending?.priceId ?? null,
    pendingUntil: pending?.until ?? null,
  });
}

async function reserve(
  tenant: TenantDb,
  subscriptionId: string,
  data: Prisma.SubscriptionUncheckedUpdateManyInput,
): Promise<void> {
  let count: number;
  try {
    ({ count } = await tenant.subscription.updateMany({
      where: { id: subscriptionId, status: { in: RUNNING_PAID } },
      data,
    }));
  } catch (error) {
    throw seatRefusal(error);
  }
  if (count === 0) {
    if ((await findMembership(tenant, subscriptionId)) === null) {
      throw new MembershipError('not_found', 'No such membership of this creator');
    }
    throw new MembershipError('not_open', 'Only a running membership changes');
  }
}

// ── Pauses (B-3, F-60) ─────────────────────────────────────────────────

export interface PauseRow {
  readonly id: string;
  readonly subscriptionId: string;
  readonly months: number;
  readonly startsAt: Date;
  readonly resumesAt: Date;
  readonly liftedAt: Date | null;
  readonly endedAt: Date | null;
}

const PAUSE = {
  id: true,
  subscriptionId: true,
  months: true,
  startsAt: true,
  resumesAt: true,
  liftedAt: true,
  endedAt: true,
} as const;

/** Notes a pause the provider has planned. */
export async function recordPause(
  tenant: TenantDb,
  input: {
    readonly subscriptionId: string;
    readonly months: number;
    readonly startsAt: Date;
    readonly resumesAt: Date;
  },
): Promise<PauseRow> {
  return tenant.subscriptionPause.create({
    data: { creatorId: tenant.creatorId, ...input },
    select: PAUSE,
  });
}

/**
 * The pause of a membership that is planned or runs at `at`: not lifted,
 * not ended, and not over.
 */
export async function currentPause(
  tenant: TenantDb,
  subscriptionId: string,
  at: Date,
): Promise<PauseRow | null> {
  if (!isUuid(subscriptionId)) return null;
  return tenant.subscriptionPause.findFirst({
    where: { subscriptionId, liftedAt: null, endedAt: null, resumesAt: { gt: at } },
    orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    select: PAUSE,
  });
}

/**
 * «Pause beenden» (F-60, points 4 and 7): a pause that has not begun is
 * lifted and does not count; one that runs ends now. Null if there is none.
 * `began` says whether it began, as the provider has it; without it, the
 * pause's own start decides.
 */
export async function closePause(
  tenant: TenantDb,
  input: { readonly subscriptionId: string; readonly at: Date; readonly began?: boolean },
): Promise<'lifted' | 'ended' | null> {
  const pause = await currentPause(tenant, input.subscriptionId, input.at);
  if (pause === null) return null;
  const lifted = input.began === undefined ? pause.startsAt > input.at : !input.began;
  const { count } = await tenant.subscriptionPause.updateMany({
    where: { id: pause.id, liftedAt: null, endedAt: null },
    data: lifted ? { liftedAt: input.at } : { endedAt: input.at },
  });
  if (count === 0) return null;
  return lifted ? 'lifted' : 'ended';
}

/** Pauses that began, or are planned to begin, since `since` and were not lifted (F-60, point 5). */
export async function pausesSince(
  tenant: TenantDb,
  subscriptionId: string,
  since: Date,
): Promise<number> {
  if (!isUuid(subscriptionId)) return 0;
  return tenant.subscriptionPause.count({
    where: { subscriptionId, liftedAt: null, startsAt: { gte: since } },
  });
}

// ── A month as a gift (F-92, point 4) ──────────────────────────────────

/** «Gratis-Monat schenken»: the next payment moved from `dueBefore` to `dueAfter`. */
export interface GiftRow {
  readonly id: string;
  readonly subscriptionId: string;
  readonly givenByUserId: string;
  readonly dueBefore: Date;
  readonly dueAfter: Date;
  readonly createdAt: Date;
}

const GIFT = {
  id: true,
  subscriptionId: true,
  givenByUserId: true,
  dueBefore: true,
  dueAfter: true,
  createdAt: true,
} as const;

const GIFT_ONCE = 'subscription_gifts_subscription_id_due_before_key';

/**
 * Notes a gift the provider carried out. A gift moves one payment once: a
 * second note for the same payment, as a retry writes it, returns the first.
 */
export async function recordGift(
  tenant: TenantDb,
  input: {
    readonly subscriptionId: string;
    readonly givenByUserId: string;
    readonly dueBefore: Date;
    readonly dueAfter: Date;
  },
): Promise<GiftRow> {
  try {
    return await tenant.subscriptionGift.create({
      data: { creatorId: tenant.creatorId, ...input },
      select: GIFT,
    });
  } catch (error) {
    if (!isUniqueViolation(error, GIFT_ONCE)) throw translateDbError(error);
    return tenant.subscriptionGift.findFirstOrThrow({
      where: { subscriptionId: input.subscriptionId, dueBefore: input.dueBefore },
      select: GIFT,
    });
  }
}

/** The gifts to a member, of all their memberships at the creator, the newest first. */
export async function giftsToMember(
  tenant: TenantDb,
  userId: string,
  limit: number,
): Promise<GiftRow[]> {
  if (!isUuid(userId)) return [];
  return tenant.subscriptionGift.findMany({
    where: { subscription: { userId } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit,
    select: GIFT,
  });
}

/**
 * The gift whose month runs at `at`: the newest one whose payment is not
 * due yet. Null when none runs.
 */
export async function runningGift(
  tenant: TenantDb,
  subscriptionId: string,
  at: Date,
): Promise<GiftRow | null> {
  if (!isUuid(subscriptionId)) return null;
  return tenant.subscriptionGift.findFirst({
    where: { subscriptionId, dueAfter: { gt: at } },
    orderBy: [{ dueAfter: 'desc' }, { id: 'desc' }],
    select: GIFT,
  });
}

// ── Cancelling (B-2, F-62) ─────────────────────────────────────────────

export type RetentionOfferKind = RetentionOffer['kind'];

export interface CancellationRow {
  readonly id: string;
  readonly subscriptionId: string;
  readonly reason: CancelReason | null;
  readonly offer: RetentionOfferKind | null;
  readonly outcome: 'canceled' | 'offer_accepted';
  readonly createdAt: Date;
  readonly undoneAt: Date | null;
}

const CANCELLATION = {
  id: true,
  subscriptionId: true,
  reason: true,
  offer: true,
  outcome: true,
  createdAt: true,
  undoneAt: true,
} as const;

/** Notes how «Mitgliedschaft kündigen» ended: cancelled, or the offer taken. */
export async function recordCancellation(
  tenant: TenantDb,
  input: {
    readonly subscriptionId: string;
    readonly reason: CancelReason | null;
    readonly offer: RetentionOfferKind | null;
    readonly outcome: 'canceled' | 'offer_accepted';
    readonly at: Date;
  },
): Promise<CancellationRow> {
  return tenant.subscriptionCancellation.create({
    data: {
      creatorId: tenant.creatorId,
      subscriptionId: input.subscriptionId,
      reason: input.reason,
      offer: input.offer,
      outcome: input.outcome,
      createdAt: input.at,
    },
    select: CANCELLATION,
  });
}

/** «Mitgliedschaft fortsetzen»: marks the last cancellation as taken back; false if none is open. */
export async function undoCancellation(
  tenant: TenantDb,
  input: { readonly subscriptionId: string; readonly at: Date },
): Promise<boolean> {
  const last = await tenant.subscriptionCancellation.findFirst({
    where: { subscriptionId: input.subscriptionId, outcome: 'canceled' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, undoneAt: true },
  });
  if (last === null || last.undoneAt !== null) return false;
  const { count } = await tenant.subscriptionCancellation.updateMany({
    where: { id: last.id, undoneAt: null },
    data: { undoneAt: input.at },
  });
  return count === 1;
}

/** Notes the discount on cancelling a membership received; once (F-62, point 3). */
export async function grantDiscount(
  tenant: TenantDb,
  input: {
    readonly subscriptionId: string;
    readonly percent: number;
    readonly months: number;
    readonly at: Date;
  },
): Promise<boolean> {
  const { count } = await tenant.subscription.updateMany({
    where: { id: input.subscriptionId, discountAt: null },
    data: { discountPercent: input.percent, discountMonths: input.months, discountAt: input.at },
  });
  return count === 1;
}

/** The reasons members gave, counted (F-62, point 5: never per member). */
export async function cancelReasonCounts(
  tenant: TenantDb,
  since: Date,
): Promise<Map<CancelReason | null, number>> {
  const groups = await tenant.subscriptionCancellation.groupBy({
    by: ['reason'],
    where: { createdAt: { gte: since } },
    _count: { _all: true },
  });
  return new Map(groups.map((group) => [group.reason, group._count._all]));
}

// ── Settings ───────────────────────────────────────────────────────────

export interface MembershipSettingsRow {
  /** The discount on cancelling, or null while it is switched off. */
  readonly retentionDiscount: RetentionDiscount | null;
  /** What the creator set last, also while it is switched off. */
  readonly retentionPercent: number;
  readonly retentionMonths: number;
}

/** The creator's settings; without a row the defaults of F-04. */
export async function membershipSettingsOf(tenant: TenantDb): Promise<MembershipSettingsRow> {
  const row = await tenant.membershipSettings.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { retentionDiscountOn: true, retentionPercent: true, retentionMonths: true },
  });
  const percent = row?.retentionPercent ?? RETENTION_DISCOUNT_DEFAULT.percent;
  const months = row?.retentionMonths ?? RETENTION_DISCOUNT_DEFAULT.months;
  const on = row?.retentionDiscountOn ?? true;
  return {
    retentionDiscount: on ? { percent, months } : null,
    retentionPercent: percent,
    retentionMonths: months,
  };
}

/** Saves the discount on cancelling: on or off, and how much for how long. */
export async function saveRetentionDiscount(
  tenant: TenantDb,
  input: { readonly on: boolean; readonly percent: number; readonly months: number },
): Promise<MembershipSettingsRow> {
  const problem = retentionDiscountProblem({ percent: input.percent, months: input.months });
  if (problem !== null) {
    throw new MembershipError('invalid', `The discount's ${problem} lies outside its bounds`);
  }
  const data = {
    retentionDiscountOn: input.on,
    retentionPercent: input.percent,
    retentionMonths: input.months,
  };
  await tenant.membershipSettings.upsert({
    where: { creatorId: tenant.creatorId },
    create: { creatorId: tenant.creatorId, ...data },
    update: data,
  });
  return membershipSettingsOf(tenant);
}

// ── The provider's prices ──────────────────────────────────────────────

/** The provider's price of one of Aera's tier prices, if it was made. */
export async function providerPriceOf(tenant: TenantDb, priceId: string): Promise<string | null> {
  if (!isUuid(priceId)) return null;
  const row = await tenant.providerPrice.findUnique({
    where: { priceId },
    select: { providerPriceId: true },
  });
  return row?.providerPriceId ?? null;
}

/** Aera's price behind a provider's price; null if it is none of this creator's. */
export async function priceOfProviderPrice(
  tenant: TenantDb,
  providerPriceId: string,
): Promise<string | null> {
  if (providerPriceId.length === 0) return null;
  const row = await tenant.providerPrice.findFirst({
    where: { providerPriceId },
    select: { priceId: true },
  });
  return row?.priceId ?? null;
}

/** Notes the provider's price; a second call keeps the first and returns it. */
export async function saveProviderPrice(
  tenant: TenantDb,
  input: { readonly priceId: string; readonly providerPriceId: string },
): Promise<string> {
  const known = await providerPriceOf(tenant, input.priceId);
  if (known !== null) return known;
  try {
    const row = await tenant.providerPrice.create({
      data: { creatorId: tenant.creatorId, ...input },
      select: { providerPriceId: true },
    });
    return row.providerPriceId;
  } catch (error) {
    if (isUniqueViolation(error, 'provider_prices_pkey')) {
      const winner = await providerPriceOf(tenant, input.priceId);
      if (winner !== null) return winner;
    }
    throw translateDbError(error);
  }
}

// ── Platform side ──────────────────────────────────────────────────────

export interface MandateRow {
  readonly id: string;
  readonly userId: string;
  readonly type: string;
  readonly providerMandateId: string;
  readonly providerPaymentMethodId: string;
  readonly providerCustomerId: string;
  readonly createdAt: Date;
  readonly endedAt: Date | null;
  readonly endReason: 'replaced' | 'inactive' | null;
}

const MANDATE = {
  id: true,
  userId: true,
  type: true,
  providerMandateId: true,
  providerPaymentMethodId: true,
  providerCustomerId: true,
  createdAt: true,
  endedAt: true,
  endReason: true,
} as const;

type StoredMandate = Omit<MandateRow, 'endReason'> & { endReason: string | null };

function toMandate(row: StoredMandate): MandateRow {
  // The check constraint payment_mandates_end allows these two only.
  return { ...row, endReason: row.endReason as MandateRow['endReason'] };
}

/** A membership that pays with a given payment method, to move it to another. */
export interface MembershipRef {
  readonly id: string;
  readonly creatorId: string;
  readonly providerSubscriptionId: string | null;
  readonly providerCustomerId: string;
  readonly providerPaymentMethodId: string | null;
}

export interface Memberships {
  /** The membership behind a checkout; the entry point for its events. */
  bySession(sessionId: string): Promise<{ id: string; creatorId: string } | null>;
  /** The membership behind the provider's subscription. */
  byProviderSubscription(
    providerSubscriptionId: string,
  ): Promise<{ id: string; creatorId: string } | null>;
  /** A person's own memberships at all creators, the newest first; incomplete ones left out. */
  ofMember(userId: string): Promise<MembershipRow[]>;
  /** The creator of one of a person's own memberships; null for anyone else's. */
  creatorOf(userId: string, subscriptionId: string): Promise<string | null>;
  /** How many of a person's memberships run and are paid for (F-54). */
  runningPaidOf(userId: string): Promise<number>;
  /**
   * Gives a paid invoice its receipt number (F-57): the next number of the
   * year, from the counter orders use. A second call returns the same number.
   */
  assignReceiptNumber(input: {
    readonly paymentId: string;
    readonly creatorId: string;
    readonly year: number;
  }): Promise<string>;
  /** The provider's customer of a person in a currency, if there is one. */
  customerOf(userId: string, currency: string): Promise<string | null>;
  /** Notes a person's customer in a currency; if one is noted already, that one comes back. */
  saveCustomer(input: {
    readonly userId: string;
    readonly currency: string;
    readonly providerCustomerId: string;
  }): Promise<string>;
  /** The mandate a person has in use for a payment method, e.g. twint. */
  mandateOf(userId: string, type: string): Promise<MandateRow | null>;
  /**
   * Notes a mandate in use (F-64, point 3): it replaces the person's
   * mandate of the same payment method, which ends as `replaced`. Again
   * with the same mandate changes nothing.
   */
  recordMandate(input: {
    readonly userId: string;
    readonly type: string;
    readonly providerMandateId: string;
    readonly providerPaymentMethodId: string;
    readonly providerCustomerId: string;
    readonly at: Date;
  }): Promise<{ readonly mandate: MandateRow; readonly replaced: MandateRow | null }>;
  /** The provider says the mandate is no longer active; null if Aera does not know it. */
  endMandate(input: {
    readonly providerMandateId: string;
    readonly at: Date;
  }): Promise<MandateRow | null>;
  /** A person's running memberships paid with a payment method of this type (F-64, point 3). */
  paidWith(userId: string, paymentMethod: string): Promise<MembershipRef[]>;
  /**
   * Trials that end within `days` days of `at` and whose e-mail before the
   * end has not gone (F-92, point 3): of a member, running and not
   * cancelled. The soonest end first, at most `limit`.
   */
  trialsEnding(input: {
    readonly at: Date;
    readonly days: number;
    readonly limit: number;
  }): Promise<{ readonly id: string; readonly creatorId: string }[]>;
}

const UPPER_CURRENCY = /^[A-Z]{3}$/;

export function createMemberships(client: PrismaClient): Memberships {
  async function assignOnce(input: {
    readonly paymentId: string;
    readonly creatorId: string;
    readonly year: number;
  }): Promise<string> {
    return client.$transaction(async (tx) => {
      const payment = await tx.subscriptionPayment.findFirst({
        where: { id: input.paymentId, creatorId: input.creatorId },
        select: { receiptNumber: true },
      });
      if (payment === null) {
        throw new MembershipError('not_found', 'No such paid invoice of this creator');
      }
      if (payment.receiptNumber !== null) return payment.receiptNumber;
      const number = await takeReceiptNumber(tx, input.year);
      const { count } = await tx.subscriptionPayment.updateMany({
        where: { id: input.paymentId, creatorId: input.creatorId, receiptNumber: null },
        data: { receiptNumber: number },
      });
      if (count === 0) throw new ReceiptRace();
      return number;
    });
  }

  return {
    async bySession(sessionId) {
      if (sessionId.length === 0) return null;
      return client.subscription.findUnique({
        where: { providerSessionId: sessionId },
        select: { id: true, creatorId: true },
      });
    },

    async byProviderSubscription(providerSubscriptionId) {
      if (providerSubscriptionId.length === 0) return null;
      return client.subscription.findUnique({
        where: { providerSubscriptionId },
        select: { id: true, creatorId: true },
      });
    },

    async ofMember(userId) {
      if (!isUuid(userId)) return [];
      const rows = await client.subscription.findMany({
        where: { userId, startedAt: { not: null } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: MEMBERSHIP,
      });
      return rows.map(toMembership);
    },

    async creatorOf(userId, subscriptionId) {
      if (!isUuid(userId) || !isUuid(subscriptionId)) return null;
      const row = await client.subscription.findFirst({
        where: { id: subscriptionId, userId },
        select: { creatorId: true },
      });
      return row?.creatorId ?? null;
    },

    async runningPaidOf(userId) {
      if (!isUuid(userId)) return 0;
      return client.subscription.count({ where: { userId, status: { in: RUNNING_PAID } } });
    },

    async assignReceiptNumber(input) {
      if (!isUuid(input.paymentId) || !isUuid(input.creatorId)) {
        throw new MembershipError('not_found', 'No such paid invoice of this creator');
      }
      return withReceiptRetry(() => assignOnce(input));
    },

    async customerOf(userId, currency) {
      if (!isUuid(userId) || !UPPER_CURRENCY.test(currency)) return null;
      const row = await client.paymentCustomer.findUnique({
        where: { userId_currency: { userId, currency } },
        select: { providerCustomerId: true },
      });
      return row?.providerCustomerId ?? null;
    },

    async saveCustomer(input) {
      try {
        const row = await client.paymentCustomer.create({
          data: input,
          select: { providerCustomerId: true },
        });
        return row.providerCustomerId;
      } catch (error) {
        if (isUniqueViolation(error, 'payment_customers_user_id_currency_key')) {
          const known = await client.paymentCustomer.findUnique({
            where: { userId_currency: { userId: input.userId, currency: input.currency } },
            select: { providerCustomerId: true },
          });
          if (known !== null) return known.providerCustomerId;
        }
        throw translateDbError(error);
      }
    },

    async mandateOf(userId, type) {
      if (!isUuid(userId)) return null;
      const row = await client.paymentMandate.findFirst({
        where: { userId, type, endedAt: null },
        select: MANDATE,
      });
      return row === null ? null : toMandate(row);
    },

    async recordMandate(input) {
      return client.$transaction(async (tx) => {
        const known = await tx.paymentMandate.findUnique({
          where: { providerMandateId: input.providerMandateId },
          select: MANDATE,
        });
        if (known !== null) return { mandate: toMandate(known), replaced: null };
        const old = await tx.paymentMandate.findFirst({
          where: { userId: input.userId, type: input.type, endedAt: null },
          select: MANDATE,
        });
        if (old !== null) {
          await tx.paymentMandate.update({
            where: { id: old.id },
            data: { endedAt: input.at, endReason: 'replaced' },
          });
        }
        const mandate = await tx.paymentMandate.create({
          data: {
            userId: input.userId,
            type: input.type,
            providerMandateId: input.providerMandateId,
            providerPaymentMethodId: input.providerPaymentMethodId,
            providerCustomerId: input.providerCustomerId,
            createdAt: input.at,
          },
          select: MANDATE,
        });
        return {
          mandate: toMandate(mandate),
          replaced:
            old === null ? null : toMandate({ ...old, endedAt: input.at, endReason: 'replaced' }),
        };
      });
    },

    async endMandate(input) {
      await client.paymentMandate.updateMany({
        where: { providerMandateId: input.providerMandateId, endedAt: null },
        data: { endedAt: input.at, endReason: 'inactive' },
      });
      const row = await client.paymentMandate.findUnique({
        where: { providerMandateId: input.providerMandateId },
        select: MANDATE,
      });
      return row === null ? null : toMandate(row);
    },

    async paidWith(userId, paymentMethod) {
      if (!isUuid(userId)) return [];
      return client.subscription.findMany({
        where: { userId, paymentMethod, status: { in: RUNNING_PAID } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          creatorId: true,
          providerSubscriptionId: true,
          providerCustomerId: true,
          providerPaymentMethodId: true,
        },
      });
    },
    async trialsEnding({ at, days, limit }) {
      const until = new Date(at.getTime() + days * 24 * 60 * 60 * 1000);
      return client.subscription.findMany({
        where: {
          trialEndsAt: { gt: at, lte: until },
          trialMailedAt: null,
          status: 'active',
          cancelAt: null,
          userId: { not: null },
        },
        orderBy: [{ trialEndsAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, creatorId: true },
      });
    },
  };
}
