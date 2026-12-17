import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ApiConfig } from '@aera/config';
import {
  providerPriceOf,
  saveProviderPrice,
  type Database,
  type MembershipRow,
  type OrderBuyer,
  type TenantDb,
} from '@aera/db';
import {
  formatMoney,
  inTrial,
  isEndedSubscription,
  money,
  MEMBERSHIP_INTERVALS,
  PLATFORM_TIME_ZONE,
  SUBSCRIPTION_STATUSES,
  type MembershipFacts,
  type MembershipInterval,
} from '@aera/domain';
import type { MembershipNoticeMail } from '@aera/email/jobs';
import type { PaymentProvider } from '@aera/payments';
import type { EmailOutbox } from './email-outbox.js';
import { ApiError } from './errors.js';
import { providerFailure } from './payouts.js';

/**
 * What the membership routes share (section 20): the provider's customers
 * and prices, made when first needed, and the e-mails to the member.
 */

/** A tier's price in force, as a membership pays it. */
export interface PlanPrice {
  readonly id: string;
  readonly tierId: string;
  readonly amount: number;
  readonly currency: string;
  readonly interval: MembershipInterval;
}

/** The price in force of a tier in a currency and rhythm; null if there is none. */
export async function planPriceOf(
  tenant: TenantDb,
  tierId: string,
  currency: string,
  interval: MembershipInterval,
): Promise<PlanPrice | null> {
  const price = await tenant.price.findFirst({
    where: { tierId, currency, interval, supersededAt: null, tier: { deletedAt: null } },
    select: { id: true, tierId: true, amount: true, currency: true, interval: true },
  });
  if (price === null || price.tierId === null || price.interval === null) return null;
  return {
    id: price.id,
    tierId: price.tierId,
    amount: price.amount,
    currency: price.currency.trim(),
    interval: price.interval,
  };
}

/** Calls the provider; its refusal or silence becomes a 502 with the cause kept. */
export async function callProvider<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw Object.assign(providerFailure(error), { cause: error });
  }
}

/**
 * The provider's price of one of the creator's tier prices, made when first
 * needed. It never changes, as the price does not (V-7).
 */
export async function providerPriceFor(
  provider: PaymentProvider,
  tenant: TenantDb,
  price: PlanPrice,
  name: string,
): Promise<string> {
  const known = await providerPriceOf(tenant, price.id);
  if (known !== null) return known;
  const providerPriceId = await callProvider(() =>
    provider.createPlanPrice({
      priceId: price.id,
      tierId: price.tierId,
      creatorId: tenant.creatorId,
      name,
      amount: price.amount,
      currency: price.currency,
      interval: price.interval,
      idempotencyKey: `price/${price.id}`,
    }),
  );
  return saveProviderPrice(tenant, { priceId: price.id, providerPriceId });
}

/**
 * The provider's customer the membership is billed to: the fan's one in
 * this currency, made when first needed. A guest gets one of their own,
 * which names no account (F-64).
 */
export async function customerFor(
  provider: PaymentProvider,
  db: Database,
  input: {
    readonly buyer: OrderBuyer;
    readonly email: string;
    readonly currency: string;
    readonly locale: 'de-CH' | 'en';
  },
): Promise<string> {
  const { buyer, email, currency, locale } = input;
  if (buyer.kind === 'guest') {
    return callProvider(() =>
      provider.createCustomer({
        userId: null,
        currency,
        email,
        locale,
        idempotencyKey: `customer/guest/${randomUUID()}`,
      }),
    );
  }
  const known = await db.memberships.customerOf(buyer.userId, currency);
  if (known !== null) return known;
  const providerCustomerId = await callProvider(() =>
    provider.createCustomer({
      userId: buyer.userId,
      currency,
      email,
      locale,
      idempotencyKey: `customer/${buyer.userId}/${currency}`,
    }),
  );
  return db.memberships.saveCustomer({ userId: buyer.userId, currency, providerCustomerId });
}

/** What the fan's page sees of a membership it waits for. */
export const joinStateView = z.object({
  id: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  tierId: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
  /** The first payment; null until it came. */
  startedAt: z.date().nullable(),
  /** The end of what is paid for. */
  paidThrough: z.date().nullable(),
});

export function joinStateOf(row: MembershipRow): z.infer<typeof joinStateView> {
  return {
    id: row.id,
    status: row.status,
    tierId: row.tierId,
    amount: row.amount,
    currency: row.currency,
    interval: row.interval,
    startedAt: row.startedAt,
    paidThrough: row.paidThrough,
  };
}

/** The fan's area with the memberships, where every e-mail about one leads (F-64). */
export function membershipsUrl(config: ApiConfig): string {
  return new URL('/konto/mitgliedschaften', config.webOrigin).toString();
}

/**
 * Sends the member the e-mail about a change (F-64, point 4): changed,
 * paused or cancelled, or a month the creator gave (F-92, point 4). A
 * deleted account gets none; a failed queue is logged and does not undo
 * what was done.
 */
export async function sendMembershipNotice(
  deps: {
    readonly config: ApiConfig;
    readonly db: Database;
    readonly emails: EmailOutbox;
    readonly log: { error(details: object, message: string): void };
  },
  tenant: TenantDb,
  membership: MembershipRow,
  notice: {
    readonly event: 'gift' | 'changed' | 'paused' | 'canceled';
    readonly tierName: string;
    readonly amount: number;
    readonly interval: MembershipInterval;
    readonly date: Date;
    readonly from?: Date | null;
  },
): Promise<void> {
  if (membership.userId === null) return;
  try {
    const [[address], page] = await Promise.all([
      deps.db.mail.addressesOf([membership.userId]),
      tenant.page.findUnique({ where: { creatorId: tenant.creatorId }, select: { name: true } }),
    ]);
    if (address === undefined || page === null) return;
    const mail: MembershipNoticeMail = {
      kind: 'membership_notice',
      to: address.email,
      locale: membership.locale,
      event: notice.event,
      pageName: page.name,
      tierName: notice.tierName,
      amount: formatMoney(money(notice.amount, membership.currency), membership.locale),
      interval: notice.interval,
      date: notice.date.toISOString(),
      from: notice.from?.toISOString() ?? null,
      timeZone: PLATFORM_TIME_ZONE,
      url: membershipsUrl(deps.config),
      alsoMember: false,
      trial: false,
    };
    await deps.emails.send(mail);
  } catch (error) {
    deps.log.error(
      { err: error, subscriptionId: membership.id, event: notice.event },
      'membership e-mail not queued',
    );
  }
}

/** What the domain rules read of a membership at `at`. */
export function factsOf(row: MembershipRow, at: Date): MembershipFacts {
  const ended = isEndedSubscription(row.status);
  return {
    status: row.status,
    interval: row.interval,
    cancelAtPeriodEnd: !ended && row.cancelAt !== null,
    pauseScheduled: row.status === 'active' && row.pauseAt !== null,
    changeScheduled: row.changePriceId !== null || row.pendingPriceId !== null,
    inTrial: !ended && inTrial(row.trialEndsAt, at),
    inGift: !ended && row.giftUntil !== null && row.giftUntil.getTime() > at.getTime(),
  };
}

export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const unprocessable = (code: string, message: string) => new ApiError(422, code, message);
