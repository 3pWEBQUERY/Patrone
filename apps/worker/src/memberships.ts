import { isDeepStrictEqual } from 'node:util';
import type { Logger } from 'pino';
import {
  applyMembershipState,
  attachMembershipCheckout,
  attachProviderSubscription,
  coverFreeInvoice,
  expireMembership,
  findMembership,
  firstPaymentAt,
  loseRecovery,
  hasOtherBilledMembership,
  markMembershipMailed,
  MembershipError,
  membershipPaymentKey,
  openRecoveryOf,
  payMembershipInvoice,
  priceOfProviderPrice,
  recordFailedInvoice,
  RecoveryError,
  scheduleTransfer,
  type Database,
  type FailedInvoice,
  type FailedInvoiceResult,
  type LostRecovery,
  type MandateRow,
  type MembershipPaymentRow,
  type MembershipRow,
  type MembershipState,
  type PaidInvoice,
  type ProviderEventRow,
  type RecoveryRow,
  type TenantDb,
} from '@aera/db';
import {
  discountedAmount,
  discountRuns,
  inTrial,
  formatMoney,
  isFirstMembershipPayment,
  money,
  paymentJournal,
  PaymentRuleError,
  platformFeeOf,
  PLATFORM_TIME_ZONE,
  splitPayment,
  transferDueAt,
  type Journal,
  type SubscriptionStatus,
} from '@aera/domain';
import type { EmailJob, MembershipNoticeMail } from '@aera/email';
import {
  ForeignPrice,
  membershipStateOf as providerMembershipState,
  ProviderError,
  type InvoicePayment,
  type MembershipChanged,
  type PaymentProvider,
  type ProviderCheckout,
  type ProviderInvoice,
  type ProviderSubscription,
  type StreamAlertRaised,
} from '@aera/payments';
import { yearInZurich, type CheckoutHandled, type CheckoutPlatform } from './checkout.js';
import type { QueuedJob } from './data-export.js';
import { raiseAlertOf } from './stream-alerts.js';
import {
  membershipsUrl,
  sendRecoveryMail,
  tierNameOf,
  type RecoverySettings,
} from './membership-mail.js';

export { membershipsUrl } from './membership-mail.js';

/**
 * Keeps memberships (section 20, PRD M-1 to M-6) in step with the
 * provider's subscriptions. As for every event, the subscription, the
 * invoice or the mandate is read fresh; the event only says that something
 * changed.
 *
 * A paid invoice, in this order, each step safe to repeat:
 * 1. books it: the payment, the invoice with its period, the member of a
 *    guest's membership, the provider's state and the entitlement after it,
 *    in one transaction (`payMembershipInvoice`);
 * 2. plans the transfer of the creator's share (section 18);
 * 3. gives the invoice its receipt number (F-57);
 * 4. paid with TWINT: notes the mandate; a new one replaces the fan's
 *    earlier one, and their other TWINT memberships move to it (F-64);
 * 5. the first payment: queues the e-mail about joining, once (F-64).
 * The e-mails about a change, a pause and a cancellation go out from the
 * API, where the fan asks for them; changes the provider makes by itself
 * (renewals, the planned change coming into force) send none (F-64).
 *
 * A renewal whose payment failed opens a payment recovery (section 21,
 * F-66) with the state the provider tells, in one transaction, and the
 * e-mail about it goes out; a further failure moves its facts on. When the
 * membership ends or the provider gives the invoice up, the recovery is
 * lost and, for want of payment, the e-mail about the end goes out. The
 * deadline itself is kept by the sweep in ./recoveries.ts.
 */

export interface MembershipDeps {
  readonly db: Database;
  readonly provider: PaymentProvider;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Tells the API that a membership changed, for the fan's open page. */
  readonly membershipEvents: { changed(event: MembershipChanged): Promise<void> };
  /** Tells the API that a page has a new stream alert (section 25). */
  readonly streamAlertEvents: { changed(event: StreamAlertRaised): Promise<void> };
  readonly platform: CheckoutPlatform;
  /** Payment recovery (section 21): the grace period, the reminder and the link of the e-mails. */
  readonly recovery: RecoverySettings;
  readonly logger: Logger;
  readonly now: () => Date;
}

const processed = (note?: string): CheckoutHandled =>
  note === undefined ? { outcome: 'processed' } : { outcome: 'processed', note };
const ignored = (note: string): CheckoutHandled => ({ outcome: 'ignored', note });

const INVOICE_EVENT_PREFIX = 'v1.invoice.';
const INVOICE_FAILED = 'v1.invoice.payment_failed';
const INVOICE_ACTION_REQUIRED = 'v1.invoice.payment_action_required';
const SUBSCRIPTION_EVENT_PREFIX = 'v1.customer.subscription.';
const MANDATE_UPDATED = 'v1.mandate.updated';

/** The payment methods whose mandate a fan holds once, for all creators (F-64, point 3). */
export const MANDATE_METHODS: readonly string[] = ['twint'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The provider's events about subscriptions, their invoices and mandates. */
export function isMembershipEvent(type: string): boolean {
  return (
    type.startsWith(INVOICE_EVENT_PREFIX) ||
    type.startsWith(SUBSCRIPTION_EVENT_PREFIX) ||
    type === MANDATE_UPDATED
  );
}

/** Paid at the provider, but its payment is not booked there yet; a later attempt reads it again. */
export class InvoiceNotBookedYet extends Error {
  constructor(invoiceId: string) {
    super(`Invoice ${invoiceId} is paid, but its payment is not booked yet`);
    this.name = 'InvoiceNotBookedYet';
  }
}

/** The id of the e-mail about joining; the e-mail queue keeps it a day, against doubles. */
export function joinedMailJobId(subscriptionId: string): string {
  return `membership_joined_${subscriptionId}`;
}

// ── The provider's state in Aera's terms ──────────────────────────────

/**
 * What the provider says about a membership, in Aera's terms, with the
 * creator's prices (see `@aera/payments`).
 */
export function membershipStateOf(
  tenant: TenantDb,
  subscription: ProviderSubscription,
  at: Date,
): Promise<MembershipState> {
  return providerMembershipState(subscription, at, (id) => priceOfProviderPrice(tenant, id));
}

/** The booking of a paid invoice, at the standard fee (memberships are no tips). */
export function membershipJournal(
  platform: CheckoutPlatform,
  invoice: {
    readonly creatorId: string;
    readonly providerInvoiceId: string;
    readonly amount: number;
    readonly currency: string;
  },
  payment: Pick<InvoicePayment, 'tax' | 'fee' | 'paidAt'>,
): Journal {
  const gross = money(invoice.amount, invoice.currency);
  const tax = money(payment.tax, invoice.currency);
  return paymentJournal({
    creatorId: invoice.creatorId,
    idempotencyKey: membershipPaymentKey(invoice.providerInvoiceId),
    occurredAt: payment.paidAt,
    split: splitPayment({
      gross,
      tax,
      paymentFee: money(payment.fee, invoice.currency),
      platformFee: platformFeeOf(gross, tax, platform.fees.standardBps),
    }),
  });
}

// ── Finding the membership ─────────────────────────────────────────────

type Found =
  | { readonly kind: 'found'; readonly tenant: TenantDb; readonly membership: MembershipRow }
  | { readonly kind: 'none'; readonly note: string };

function refOf(
  noted: { id: string; creatorId: string } | null,
  subscriptionId: string | null,
  creatorId: string | null,
): { id: string; creatorId: string } | null {
  if (noted !== null) return noted;
  if (subscriptionId === null || creatorId === null) return null;
  if (!UUID.test(subscriptionId) || !UUID.test(creatorId)) return null;
  return { id: subscriptionId, creatorId };
}

/**
 * The membership behind the provider's subscription: by the subscription
 * it notes, else by the ids the subscription carries, for the provider may
 * tell of the subscription before the checkout's event comes. Then the
 * membership takes the subscription on. Its customer must be the one the
 * membership is billed to.
 */
async function membershipOfSubscription(
  deps: MembershipDeps,
  subscription: ProviderSubscription,
  log: Record<string, unknown>,
): Promise<Found> {
  const ref = refOf(
    await deps.db.memberships.byProviderSubscription(subscription.id),
    subscription.subscriptionId,
    subscription.creatorId,
  );
  if (ref === null) return { kind: 'none', note: 'The subscription belongs to no membership' };
  const tenant = deps.db.forCreator(ref.creatorId);
  let membership = await findMembership(tenant, ref.id);
  if (membership === null) {
    return { kind: 'none', note: 'The subscription names a membership Aera does not have' };
  }
  if (membership.providerSubscriptionId === null) {
    try {
      await attachProviderSubscription(tenant, membership.id, subscription.id);
    } catch (error) {
      if (!(error instanceof MembershipError)) throw error;
    }
    membership = (await findMembership(tenant, ref.id)) ?? membership;
  }
  if (
    membership.providerSubscriptionId !== subscription.id ||
    membership.providerCustomerId !== subscription.customerId
  ) {
    deps.logger.error(
      {
        ...log,
        subscriptionId: membership.id,
        otherSubscription: membership.providerSubscriptionId,
      },
      'subscription of a membership that has another subscription or customer',
    );
    return { kind: 'none', note: 'The membership does not belong to this subscription' };
  }
  return { kind: 'found', tenant, membership };
}

/** The membership a checkout opened: by the checkout it notes, else by the ids it carries. */
async function membershipOfCheckout(
  deps: MembershipDeps,
  checkout: ProviderCheckout,
): Promise<Found> {
  const ref = refOf(
    await deps.db.memberships.bySession(checkout.id),
    checkout.subscriptionId,
    checkout.creatorId,
  );
  if (ref === null) return { kind: 'none', note: 'The checkout belongs to no membership' };
  const tenant = deps.db.forCreator(ref.creatorId);
  let membership = await findMembership(tenant, ref.id);
  if (membership === null) {
    return { kind: 'none', note: 'The checkout names a membership Aera does not have' };
  }
  if (membership.providerSessionId === null) {
    try {
      await attachMembershipCheckout(tenant, membership.id, checkout.id);
    } catch (error) {
      // The subscription came first; it is what counts from here.
      if (!(error instanceof MembershipError)) throw error;
    }
    membership = (await findMembership(tenant, ref.id)) ?? membership;
  }
  return { kind: 'found', tenant, membership };
}

// ── Telling the fan's page ─────────────────────────────────────────────

const WATCHED = [
  'status',
  'userId',
  'tierId',
  'priceId',
  'periodEnd',
  'paidThrough',
  'cancelAt',
  'pauseAt',
  'resumeAt',
  'changePriceId',
  'pendingPriceId',
] as const satisfies readonly (keyof MembershipRow)[];

function plain(value: MembershipRow[(typeof WATCHED)[number]]): string | number | null {
  return value instanceof Date ? value.getTime() : value;
}

/** Whether a change shows on the fan's page or in the studio. */
export function seenChange(before: MembershipRow, after: MembershipRow): boolean {
  return WATCHED.some((key) => plain(before[key]) !== plain(after[key]));
}

/**
 * Tells a page that waits for the membership. The booking stands either
 * way: should Redis fail, the page learns it from its next look.
 */
async function announce(
  deps: MembershipDeps,
  membership: Pick<MembershipRow, 'id' | 'creatorId'>,
  log: Record<string, unknown>,
): Promise<void> {
  try {
    await deps.membershipEvents.changed({
      creatorId: membership.creatorId,
      subscriptionId: membership.id,
    });
  } catch (error) {
    deps.logger.warn(
      { ...log, reason: error instanceof Error ? error.message : String(error) },
      'membership change not announced',
    );
  }
}

// ── Taking over the provider's state ───────────────────────────────────

/**
 * Takes over the provider's state. Should the provider name a change into
 * a full tier that Aera did not plan, Aera keeps its own plans and says so
 * in the log: the seat stays with whoever holds it.
 */
async function takeState(
  deps: MembershipDeps,
  tenant: TenantDb,
  subscriptionId: string,
  state: MembershipState,
  log: Record<string, unknown>,
): Promise<MembershipRow> {
  try {
    return await applyMembershipState(tenant, subscriptionId, state);
  } catch (error) {
    if (!(error instanceof MembershipError) || error.code !== 'no_seat') throw error;
    deps.logger.error(log, 'provider names a change into a full tier; Aera keeps its own plans');
    return applyMembershipState(tenant, subscriptionId, state, { keepReservations: true });
  }
}

/** The member a guest's first payment makes: the account of the address they typed (F-64, F-55). */
async function memberOf(deps: MembershipDeps, membership: MembershipRow): Promise<string | null> {
  if (membership.userId !== null || membership.guestEmail === null) return membership.userId;
  const account = await deps.db.accounts.accountForPurchase(
    membership.guestEmail,
    membership.locale,
  );
  return account?.userId ?? null;
}

/** Aera's price an invoice paid for: its plan line, else the change it paid, else the plan now. */
async function priceOfInvoice(
  tenant: TenantDb,
  invoice: ProviderInvoice,
  subscription: ProviderSubscription,
): Promise<string> {
  const providerPriceId =
    invoice.priceId ?? subscription.pendingChange?.priceId ?? subscription.priceId;
  const priceId =
    providerPriceId === null ? null : await priceOfProviderPrice(tenant, providerPriceId);
  if (priceId === null) throw new ForeignPrice(providerPriceId);
  return priceId;
}

type Booked =
  | { readonly kind: 'paid'; readonly result: PaidInvoice }
  | { readonly kind: 'refused'; readonly note: string };

async function book(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow,
  subscription: ProviderSubscription,
  invoice: ProviderInvoice,
  payment: InvoicePayment,
  state: MembershipState,
  log: Record<string, unknown>,
): Promise<Booked> {
  const invoiceLog = { ...log, providerInvoiceId: invoice.id };
  const periodStart = invoice.periodStart ?? subscription.periodStart;
  const periodEnd = invoice.periodEnd ?? subscription.periodEnd;
  if (
    invoice.currency !== membership.currency ||
    (invoice.customerId !== null && invoice.customerId !== membership.providerCustomerId) ||
    periodStart === null ||
    periodEnd === null
  ) {
    deps.logger.error(
      { ...invoiceLog, currency: invoice.currency, customerId: invoice.customerId },
      'paid invoice differs from its membership',
    );
    return {
      kind: 'refused',
      note: 'Needs a look by hand: the invoice differs from its membership',
    };
  }
  let journal: Journal;
  let priceId: string;
  try {
    priceId = await priceOfInvoice(tenant, invoice, subscription);
    journal = membershipJournal(
      deps.platform,
      {
        creatorId: membership.creatorId,
        providerInvoiceId: invoice.id,
        amount: invoice.amountPaid,
        currency: invoice.currency,
      },
      payment,
    );
  } catch (error) {
    if (!(error instanceof PaymentRuleError) && !(error instanceof ForeignPrice)) throw error;
    deps.logger.error({ ...invoiceLog, reason: error.message }, 'paid invoice cannot be booked');
    return { kind: 'refused', note: `Needs a look by hand: ${error.message}` };
  }
  const paid = {
    subscriptionId: membership.id,
    userId: await memberOf(deps, membership),
    providerInvoiceId: invoice.id,
    providerPaymentId: payment.paymentId,
    providerChargeId: payment.chargeId,
    paymentMethod: payment.method,
    billingReason: invoice.billingReason ?? 'unknown',
    priceId,
    amount: invoice.amountPaid,
    periodStart,
    periodEnd,
    paidAt: payment.paidAt,
    journal,
  };
  try {
    try {
      return { kind: 'paid', result: await payMembershipInvoice(tenant, paid, state) };
    } catch (error) {
      if (!(error instanceof MembershipError) || error.code !== 'no_seat') throw error;
      deps.logger.error(
        invoiceLog,
        'provider names a change into a full tier; Aera keeps its own plans',
      );
      return {
        kind: 'paid',
        result: await payMembershipInvoice(tenant, paid, state, { keepReservations: true }),
      };
    }
  } catch (error) {
    if (
      error instanceof MembershipError &&
      (error.code === 'not_payable' ||
        error.code === 'buyer_missing' ||
        error.code === 'wrong_booking')
    ) {
      deps.logger.error(
        { ...invoiceLog, code: error.code },
        'invoice paid, but its membership cannot be paid',
      );
      return { kind: 'refused', note: `Needs a look by hand: ${error.message}` };
    }
    throw error;
  }
}

type Covered =
  | { readonly kind: 'covered'; readonly membership: MembershipRow; readonly began: boolean }
  | { readonly kind: 'refused'; readonly note: string };

/**
 * A period the member owes nothing for (F-92): it begins the membership,
 * or carries the access on, without a booking. One that is covered already
 * changes nothing.
 */
async function cover(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow,
  subscription: ProviderSubscription,
  invoice: ProviderInvoice,
  state: MembershipState,
  log: Record<string, unknown>,
): Promise<Covered> {
  const invoiceLog = { ...log, providerInvoiceId: invoice.id };
  const periodEnd = invoice.periodEnd ?? subscription.periodEnd;
  if (
    invoice.currency !== membership.currency ||
    (invoice.customerId !== null && invoice.customerId !== membership.providerCustomerId) ||
    periodEnd === null
  ) {
    deps.logger.error(invoiceLog, 'free invoice differs from its membership');
    return {
      kind: 'refused',
      note: 'Needs a look by hand: the invoice differs from its membership',
    };
  }
  if (membership.paidThrough !== null && membership.paidThrough >= periodEnd) {
    return { kind: 'covered', membership, began: false };
  }
  try {
    const after = await coverFreeInvoice(
      tenant,
      {
        subscriptionId: membership.id,
        userId: await memberOf(deps, membership),
        periodEnd,
        at: invoice.periodStart ?? state.at,
      },
      state,
    );
    deps.logger.info({ ...invoiceLog, status: after.status }, 'free period covered');
    return { kind: 'covered', membership: after, began: membership.startedAt === null };
  } catch (error) {
    if (
      error instanceof MembershipError &&
      (error.code === 'not_payable' || error.code === 'buyer_missing')
    ) {
      deps.logger.error({ ...invoiceLog, code: error.code }, 'free invoice cannot be covered');
      return { kind: 'refused', note: `Needs a look by hand: ${error.message}` };
    }
    throw error;
  }
}

// ── After a payment ────────────────────────────────────────────────────

/**
 * The mandate a TWINT payment used becomes the fan's one in use (F-64,
 * point 3); their other TWINT memberships move to its payment method. An
 * earlier mandate the provider no longer holds active is not taken up, so
 * that an event that comes late does not undo a newer mandate.
 */
async function takeMandate(
  deps: MembershipDeps,
  userId: string,
  membership: MembershipRow,
  payment: InvoicePayment,
  log: Record<string, unknown>,
): Promise<void> {
  const { mandateId, method } = payment;
  if (mandateId === null || method === null || !MANDATE_METHODS.includes(method)) return;
  let mandate: MandateRow | null = await deps.db.memberships.mandateOf(userId, method);
  if (mandate?.providerMandateId !== mandateId) {
    const held = await deps.provider.retrieveMandate(mandateId);
    if (held.status !== 'active') {
      deps.logger.info(
        { ...log, mandateId },
        'mandate of a payment no longer active; not taken up',
      );
      return;
    }
    const recorded = await deps.db.memberships.recordMandate({
      userId,
      type: method,
      providerMandateId: held.id,
      providerPaymentMethodId: held.paymentMethodId,
      providerCustomerId: membership.providerCustomerId,
      at: deps.now(),
    });
    if (recorded.replaced !== null) {
      deps.logger.info(
        { ...log, mandateId, replaced: recorded.replaced.providerMandateId },
        'new mandate replaces the fan’s earlier one',
      );
    }
    mandate = recorded.mandate;
  }
  if (mandate.endedAt !== null) return;
  await moveToMandate(deps, userId, mandate, log);
}

/** Moves a fan's memberships paid with the mandate's method onto its payment method. */
async function moveToMandate(
  deps: MembershipDeps,
  userId: string,
  mandate: MandateRow,
  log: Record<string, unknown>,
): Promise<void> {
  const paymentMethodId = mandate.providerPaymentMethodId;
  for (const other of await deps.db.memberships.paidWith(userId, mandate.type)) {
    if (
      other.providerSubscriptionId === null ||
      other.providerPaymentMethodId === paymentMethodId
    ) {
      continue;
    }
    const otherLog = { ...log, otherSubscriptionId: other.id, creatorId: other.creatorId };
    if (other.providerCustomerId !== mandate.providerCustomerId) {
      // The provider keeps a payment method with one customer (a guest's checkout made its own).
      deps.logger.warn(otherLog, 'membership on another customer cannot move to the new mandate');
      continue;
    }
    let moved: ProviderSubscription;
    try {
      moved = await deps.provider.setPaymentMethod({
        id: other.providerSubscriptionId,
        paymentMethodId,
        idempotencyKey: `membership/${other.id}/payment-method/${paymentMethodId}`,
      });
    } catch (error) {
      if (!(error instanceof ProviderError) || error.kind !== 'rejected') throw error;
      deps.logger.error(
        { ...otherLog, reason: error.message },
        'membership not moved to the new mandate',
      );
      continue;
    }
    const tenant = deps.db.forCreator(other.creatorId);
    const state = await membershipStateOf(tenant, moved, deps.now());
    await takeState(deps, tenant, other.id, state, otherLog);
    deps.logger.info(otherLog, 'membership moved to the new mandate');
  }
}

/** What the member pays at `at`: the price, less a promo code's discount that still runs (F-92). */
function nextAmountOf(membership: MembershipRow, at: Date): number {
  const { promo, startedAt } = membership;
  // A trial code (F-92, point 3) gives free days, no discount.
  if (
    promo === null ||
    promo.percent === null ||
    startedAt === null ||
    !discountRuns(startedAt, promo.months, at)
  ) {
    return membership.amount;
  }
  return discountedAmount(membership.amount, promo.percent);
}

/** Queues the e-mail about joining, once, after the first payment (F-64, point 4). */
async function sendJoined(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow & { readonly userId: string },
  log: Record<string, unknown>,
): Promise<void> {
  const [address] = await deps.db.mail.addressesOf([membership.userId]);
  if (address === undefined) {
    deps.logger.info(log, 'no e-mail about joining: the account is deleted');
    return;
  }
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true },
  });
  const tierName = await tierNameOf(tenant, membership.tierId);
  // The first payment set it: the day of the next payment.
  const next = membership.paidThrough;
  if (page === null || tierName === null || next === null) {
    deps.logger.error(log, 'e-mail about joining not sent: the page or the tier is gone');
    return;
  }
  const mail: MembershipNoticeMail = {
    kind: 'membership_notice',
    to: address.email,
    locale: membership.locale,
    event: 'joined',
    pageName: page.name,
    tierName,
    amount: formatMoney(
      money(nextAmountOf(membership, next), membership.currency),
      membership.locale,
    ),
    interval: membership.interval,
    date: next.toISOString(),
    from: null,
    timeZone: PLATFORM_TIME_ZONE,
    url: membershipsUrl(deps.platform.webOrigin),
    // F-65: a guest who joined with the address of a member.
    alsoMember: await hasOtherBilledMembership(tenant, membership.userId, membership.id),
    // F-92 point 3: the next payment is the first, at the end of the trial.
    trial: inTrial(membership.trialEndsAt, deps.now()),
  };
  await deps.emails.queue([{ id: joinedMailJobId(membership.id), data: mail }]);
  await markMembershipMailed(tenant, membership.id, deps.now());
}

/**
 * Steps 2 to 6 for a paid invoice; each finds itself done when it was. The
 * first payment of a membership raises its stream alert last (section 25).
 */
async function afterPayment(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow,
  payment: MembershipPaymentRow,
  provided: InvoicePayment,
  log: Record<string, unknown>,
): Promise<void> {
  await scheduleTransfer(deps.db, {
    creatorId: membership.creatorId,
    paymentId: payment.paymentId,
    sourceChargeId: payment.providerChargeId,
    dueAt: transferDueAt({
      paidAt: payment.paidAt,
      firstPaymentAt: (await firstPaymentAt(tenant)) ?? payment.paidAt,
      delayDays: deps.platform.newCreatorTransferDelayDays,
      newCreatorDays: deps.platform.newCreatorPeriodDays,
    }),
  });
  await deps.db.memberships.assignReceiptNumber({
    paymentId: payment.id,
    creatorId: membership.creatorId,
    year: yearInZurich(payment.paidAt),
  });
  await takeMandate(deps, payment.userId, membership, provided, log);
  const first = isFirstMembershipPayment({
    paidAt: payment.paidAt,
    startedAt: membership.startedAt,
  });
  if (first && membership.joinedMailedAt === null && membership.userId !== null) {
    await sendJoined(deps, tenant, { ...membership, userId: membership.userId }, log);
  }
  if (first) await raiseAlertOf(deps, tenant, payment.paymentId, { kind: 'member' }, log);
}

// ── Payment recovery (section 21) ──────────────────────────────────────

/**
 * A renewal whose payment failed: the subscription's latest invoice, open
 * after a refused attempt or one that waits for the fan, while the provider
 * holds the subscription for it (past due, unpaid, or paused when the
 * payment after a pause failed). A change to a dearer plan whose payment
 * failed leaves the subscription active and is none.
 */
export function isFailedRenewal(
  invoice: ProviderInvoice,
  subscription: ProviderSubscription,
): boolean {
  return (
    invoice.status === 'open' &&
    invoice.id === subscription.latestInvoiceId &&
    invoice.providerSubscriptionId === subscription.id &&
    (invoice.attempt?.state === 'failed' || invoice.attempt?.state === 'requires_action') &&
    (subscription.status === 'past_due' ||
      subscription.status === 'unpaid' ||
      subscription.status === 'paused')
  );
}

/** The facts of a failed invoice as the recovery keeps them; null when the invoice lacks them. */
export function failedInvoiceOf(
  membership: Pick<MembershipRow, 'id' | 'currency'>,
  subscription: ProviderSubscription,
  invoice: ProviderInvoice,
  failedAt: Date,
): FailedInvoice | null {
  const periodStart = invoice.periodStart ?? subscription.periodStart;
  const periodEnd = invoice.periodEnd ?? subscription.periodEnd;
  if (periodStart === null || periodEnd === null || invoice.currency !== membership.currency) {
    return null;
  }
  return {
    subscriptionId: membership.id,
    providerInvoiceId: invoice.id,
    amount: invoice.total - invoice.amountPaid,
    periodStart,
    periodEnd,
    failedAt,
    attemptCount: Math.max(1, invoice.attemptCount),
    nextAttemptAt: invoice.nextAttemptAt,
    failureCode: invoice.attempt?.failureCode ?? null,
  };
}

const FAILURE_NOTES: Readonly<Record<FailedInvoiceResult['status'], string>> = {
  opened: 'Payment failed; payment recovery opened',
  updated: 'Payment failed again; payment recovery updated',
  closed: 'Payment failed; its recovery is closed already',
  other_open: 'Payment failed; another invoice of the membership is in recovery',
  not_running: 'Payment failed; the membership is not running',
};

/** Seat first, as in takeState: a change into a full tier keeps Aera's plans. */
async function withSeat<T>(
  deps: MembershipDeps,
  log: Record<string, unknown>,
  run: (keepReservations: boolean) => Promise<T>,
): Promise<T> {
  try {
    return await run(false);
  } catch (error) {
    if (!(error instanceof MembershipError) || error.code !== 'no_seat') throw error;
    deps.logger.error(log, 'provider names a change into a full tier; Aera keeps its own plans');
    return run(true);
  }
}

async function recordFailure(
  deps: MembershipDeps,
  tenant: TenantDb,
  failed: FailedInvoice,
  state: MembershipState,
  log: Record<string, unknown>,
): Promise<FailedInvoiceResult | null> {
  try {
    return await withSeat(deps, log, (keepReservations) =>
      recordFailedInvoice(tenant, failed, {
        graceDays: deps.recovery.graceDays,
        state,
        ...(keepReservations ? { keepReservations } : {}),
      }),
    );
  } catch (error) {
    if (!(error instanceof RecoveryError)) throw error;
    deps.logger.error(
      { ...log, code: error.code, reason: error.message },
      'failed invoice not taken into payment recovery',
    );
    return null;
  }
}

interface Taken {
  readonly membership: MembershipRow;
  readonly note?: string;
}

/**
 * Takes over the provider's state, with what it means for payment
 * recovery: a failed renewal opens or moves on its recovery (always on a
 * failure, else when no recovery holds this invoice yet, e.g. the
 * subscription's event came first); an open recovery is lost when the
 * membership ends, or when the provider voids or gives up its invoice.
 */
async function takeStateWithRecovery(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow,
  subscription: ProviderSubscription,
  invoices: readonly ProviderInvoice[],
  open: RecoveryRow | null,
  state: MembershipState,
  options: SettleOptions,
  log: Record<string, unknown>,
): Promise<Taken> {
  const { failedAt } = options;
  const latest = invoices.find((invoice) => invoice.id === subscription.latestInvoiceId);
  if (
    latest !== undefined &&
    isFailedRenewal(latest, subscription) &&
    (open?.providerInvoiceId !== latest.id || failedAt !== undefined)
  ) {
    const failed = failedInvoiceOf(membership, subscription, latest, failedAt ?? deps.now());
    const recorded = failed === null ? null : await recordFailure(deps, tenant, failed, state, log);
    if (failed === null) {
      deps.logger.error(
        { ...log, providerInvoiceId: latest.id, currency: latest.currency },
        'failed invoice lacks its period or differs from its membership',
      );
    }
    if (recorded !== null) {
      if (recorded.status === 'opened' || recorded.status === 'updated') {
        deps.logger.info(
          {
            ...log,
            recoveryId: recorded.recovery.id,
            attempts: recorded.recovery.attemptCount,
          },
          recorded.status === 'opened' ? 'payment recovery opened' : 'payment recovery updated',
        );
        await sendRecoveryMail(deps, tenant, recorded.recovery, recorded.membership, 'failed');
      }
      return { membership: recorded.membership, note: FAILURE_NOTES[recorded.status] };
    }
  }
  if (open !== null) {
    const invoice = invoices.find((candidate) => candidate.id === open.providerInvoiceId);
    const ended = isEnded(state.status);
    const givenUp = invoice?.status === 'void' || invoice?.status === 'uncollectible';
    if (ended || givenUp) {
      const lost: LostRecovery = await withSeat(deps, log, (keepReservations) =>
        loseRecovery(tenant, {
          subscriptionId: membership.id,
          at: state.at,
          ...(ended ? {} : { providerInvoiceId: open.providerInvoiceId }),
          ...(ended && options.canceled === true ? { canceled: true } : {}),
          state,
          ...(keepReservations ? { keepReservations } : {}),
        }),
      );
      if (lost.status === 'lost') {
        deps.logger.info(
          { ...log, recoveryId: lost.recovery.id, reason: lost.recovery.lossReason },
          'payment recovery lost',
        );
        await sendRecoveryMail(deps, tenant, lost.recovery, lost.membership, 'ended');
        return { membership: lost.membership, note: 'Payment recovery lost' };
      }
      return { membership: lost.membership };
    }
  }
  return { membership: await takeState(deps, tenant, membership.id, state, log) };
}

// ── Settling a membership with the provider ────────────────────────────

export interface SettleOptions {
  readonly note?: string;
  /**
   * This settling follows a failed payment at that moment: the recovery of
   * a failed renewal takes its facts even if it is open already.
   */
  readonly failedAt?: Date;
  /**
   * Aera cancelled the membership on purpose (the page runs out, F-69): an
   * open recovery it ends is lost as cancelled, without the e-mail about
   * an end for want of payment.
   */
  readonly canceled?: boolean;
}

/**
 * Rounds of settling one membership while the provider's state keeps
 * changing under it; after the last, the job fails, and BullMQ or the
 * sweep tries again.
 */
export const SETTLE_ROUNDS = 3;

/**
 * Settles a membership with the provider (see `settleOnce`), then reads
 * the subscription again: while the provider says something else than the
 * state just taken, it settles anew with what the provider says now.
 *
 * The state is taken from a subscription read before it is stored, and
 * jobs about one membership run at once (PAYMENTS_CONCURRENCY): a job that
 * read before a payment may store after the payment's own job, and its
 * older state would stay (a recovered payment, and the member still past
 * due). Read again after each store, the last store is always followed by
 * a read that agrees with it.
 */
export async function settle(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow,
  subscription: ProviderSubscription,
  invoices: readonly ProviderInvoice[],
  log: Record<string, unknown>,
  options: SettleOptions = {},
): Promise<CheckoutHandled> {
  const first = await settleOnce(deps, tenant, membership, subscription, invoices, log, options);
  if (first.outcome === 'ignored') return first;
  const notes = first.note === undefined ? [] : [first.note];
  // The failure the first round took is not taken again.
  const later: SettleOptions = {
    ...(options.note === undefined ? {} : { note: options.note }),
    ...(options.canceled === undefined ? {} : { canceled: options.canceled }),
  };
  let used = subscription;
  for (let round = 1; ; round += 1) {
    const fresh = await deps.provider.retrieveSubscription(used.id);
    if (isDeepStrictEqual(fresh, used)) {
      return processed(notes.length === 0 ? undefined : notes.join('; '));
    }
    if (round === SETTLE_ROUNDS) {
      throw new Error(`Subscription ${used.id} kept changing while it was settled`);
    }
    deps.logger.info(
      { ...log, round },
      'subscription changed while it was settled; settling again',
    );
    const current = await findMembership(tenant, membership.id);
    if (current === null) throw new Error(`Membership ${membership.id} is gone`);
    const again = await settleOnce(deps, tenant, current, fresh, [], log, later);
    if (again.outcome === 'ignored') return again;
    if (again.note !== undefined && !notes.includes(again.note)) notes.push(again.note);
    used = fresh;
  }
}

/**
 * Books the paid invoices among `invoices`, the subscription's latest and
 * the one in recovery, then takes over the provider's state with what it
 * means for payment recovery; a membership whose first payment never came
 * expires.
 */
async function settleOnce(
  deps: MembershipDeps,
  tenant: TenantDb,
  membership: MembershipRow,
  subscription: ProviderSubscription,
  invoices: readonly ProviderInvoice[],
  log: Record<string, unknown>,
  options: SettleOptions,
): Promise<CheckoutHandled> {
  const { note } = options;
  let state: MembershipState;
  try {
    state = await membershipStateOf(tenant, subscription, deps.now());
  } catch (error) {
    if (!(error instanceof ForeignPrice)) throw error;
    deps.logger.error({ ...log, reason: error.message }, 'subscription with a foreign price');
    return ignored(`Needs a look by hand: ${error.message}`);
  }
  const all = [...invoices];
  const latest = subscription.latestInvoiceId;
  if (latest !== null && !all.some((invoice) => invoice.id === latest)) {
    all.push(await deps.provider.retrieveInvoice(latest));
  }
  const open = await openRecoveryOf(tenant, membership.id);
  if (open !== null && !all.some((invoice) => invoice.id === open.providerInvoiceId)) {
    // Paid meanwhile, e.g. by the fan on the page: booked below.
    all.push(await deps.provider.retrieveInvoice(open.providerInvoiceId));
  }
  const due = all.filter(
    (invoice) =>
      invoice.status === 'paid' &&
      invoice.amountPaid > 0 &&
      invoice.providerSubscriptionId === subscription.id,
  );
  // Nothing to pay, as a promo code of 100 % gives (F-92): the period is
  // covered without a payment.
  const free = all.filter(
    (invoice) =>
      invoice.status === 'paid' &&
      invoice.total === 0 &&
      invoice.amountPaid === 0 &&
      invoice.providerSubscriptionId === subscription.id,
  );
  if (
    membership.startedAt === null &&
    due.length === 0 &&
    free.length === 0 &&
    isEnded(state.status)
  ) {
    const change = await expireMembership(tenant, { subscriptionId: membership.id, at: state.at });
    if (change.status !== 'changed') return processed(note);
    await announce(deps, membership, log);
    return processed('Membership expired');
  }
  let after = membership;
  let paidNow = false;
  const refusals: string[] = [];
  for (const invoice of due) {
    const { payment } = invoice;
    if (payment === null) throw new InvoiceNotBookedYet(invoice.id);
    const booked = await book(deps, tenant, after, subscription, invoice, payment, state, log);
    if (booked.kind === 'refused') {
      refusals.push(booked.note);
      continue;
    }
    after = booked.result.membership;
    if (booked.result.status === 'paid') paidNow = true;
    await afterPayment(deps, tenant, after, booked.result.payment, payment, log);
  }
  for (const invoice of free) {
    const covered = await cover(deps, tenant, after, subscription, invoice, state, log);
    if (covered.kind === 'refused') {
      refusals.push(covered.note);
      continue;
    }
    if (covered.began) {
      after = covered.membership;
      paidNow = true;
      if (after.joinedMailedAt === null && after.userId !== null) {
        await sendJoined(deps, tenant, { ...after, userId: after.userId }, log);
      }
    } else if (covered.membership !== after) {
      after = covered.membership;
      paidNow = true;
    }
  }
  // A newly booked invoice took the state over with it; else it is taken here.
  let taken: string | undefined;
  if (!paidNow) {
    const result = await takeStateWithRecovery(
      deps,
      tenant,
      membership,
      subscription,
      all,
      open,
      state,
      options,
      log,
    );
    after = result.membership;
    taken = result.note;
  }
  if (seenChange(membership, after)) await announce(deps, after, log);
  if (refusals.length > 0) return ignored(refusals.join('; '));
  if (paidNow) {
    deps.logger.info({ ...log, status: after.status }, 'membership paid');
    return processed(note ?? 'Paid');
  }
  return processed(note ?? taken);
}

function isEnded(status: SubscriptionStatus): boolean {
  return status === 'expired' || status === 'canceled';
}

/** The provider's states of a subscription that has ended for good. */
export const ENDED_AT_PROVIDER: readonly ProviderSubscription['status'][] = [
  'canceled',
  'incomplete_expired',
];

/**
 * Ends a membership now, without another charge (a full refund or a
 * dispute, section 22): the provider cancels the subscription at once,
 * and settling takes the end over. A subscription that already ended is
 * only settled. `idempotencyKey` names the cause, so that asking again
 * changes nothing.
 */
export async function endMembershipNow(
  deps: MembershipDeps,
  tenant: TenantDb,
  subscriptionId: string,
  idempotencyKey: string,
  log: Record<string, unknown>,
): Promise<'ended' | 'skipped'> {
  const membership = await findMembership(tenant, subscriptionId);
  if (membership?.providerSubscriptionId == null) return 'skipped';
  let subscription = await deps.provider.retrieveSubscription(membership.providerSubscriptionId);
  if (!ENDED_AT_PROVIDER.includes(subscription.status)) {
    subscription = await deps.provider.cancelSubscription({
      id: subscription.id,
      at: 'now',
      idempotencyKey,
    });
  }
  await settle(deps, tenant, membership, subscription, [], { ...log, subscriptionId });
  deps.logger.info({ ...log, subscriptionId }, 'membership ended now');
  return 'ended';
}

// ── Events ─────────────────────────────────────────────────────────────

/** A checkout in which a fan joins a tier (from the checkout events, read in ./payments.ts). */
export async function membershipCheckoutEvent(
  deps: MembershipDeps,
  event: ProviderEventRow,
  checkout: ProviderCheckout,
): Promise<CheckoutHandled> {
  const log = { eventId: event.id, checkoutId: checkout.id };
  const found = await membershipOfCheckout(deps, checkout);
  if (found.kind === 'none') return ignored(found.note);
  const { tenant, membership } = found;
  const membershipLog = { ...log, subscriptionId: membership.id, creatorId: membership.creatorId };
  switch (checkout.status) {
    case 'open':
      return ignored('The checkout is still open');
    case 'expired': {
      if (membership.providerSessionId !== checkout.id) {
        deps.logger.error(membershipLog, 'expired checkout of a membership with another checkout');
        return ignored('The membership does not belong to this checkout');
      }
      const change = await expireMembership(tenant, {
        subscriptionId: membership.id,
        at: deps.now(),
      });
      if (change.status !== 'changed') return processed();
      await announce(deps, membership, membershipLog);
      return processed('Membership expired');
    }
    case 'complete': {
      if (checkout.providerSubscriptionId === null) {
        throw new Error(`Checkout ${checkout.id} is complete without a subscription`);
      }
      const subscription = await deps.provider.retrieveSubscription(
        checkout.providerSubscriptionId,
      );
      const held = await membershipOfSubscription(deps, subscription, membershipLog);
      if (held.kind === 'none') return ignored(held.note);
      if (held.membership.id !== membership.id) {
        deps.logger.error(membershipLog, 'checkout and subscription name different memberships');
        return ignored('The checkout and its subscription name different memberships');
      }
      return settle(deps, held.tenant, held.membership, subscription, [], membershipLog);
    }
  }
}

async function subscriptionSide(
  deps: MembershipDeps,
  subscription: ProviderSubscription,
  invoices: readonly ProviderInvoice[],
  log: Record<string, unknown>,
  options: SettleOptions = {},
): Promise<CheckoutHandled> {
  const found = await membershipOfSubscription(deps, subscription, log);
  if (found.kind === 'none') return ignored(found.note);
  const { tenant, membership } = found;
  return settle(
    deps,
    tenant,
    membership,
    subscription,
    invoices,
    { ...log, subscriptionId: membership.id, creatorId: membership.creatorId },
    options,
  );
}

/**
 * The first payment of a membership that never started failed, e.g. a TWINT
 * mandate the fan's bank refused. Nobody is asked to pay it again: the fan
 * joins anew in the checkout. Voiding the invoice ends the subscription at
 * once (`incomplete_expired`), so the membership frees its seat now rather
 * than after Stripe's 23 hours, and the invoice cannot be paid later. A
 * payment that is still on its way fails no invoice and is left alone.
 */
function isFailedStart(
  event: ProviderEventRow,
  invoice: ProviderInvoice,
  subscription: ProviderSubscription,
): boolean {
  return (
    event.type === INVOICE_FAILED &&
    invoice.status === 'open' &&
    invoice.billingReason === 'subscription_create' &&
    subscription.status === 'incomplete' &&
    subscription.latestInvoiceId === invoice.id
  );
}

async function invoiceEvent(
  deps: MembershipDeps,
  event: ProviderEventRow,
  invoiceId: string,
): Promise<CheckoutHandled> {
  let invoice = await deps.provider.retrieveInvoice(invoiceId);
  if (invoice.providerSubscriptionId === null) {
    return ignored('The invoice belongs to no subscription');
  }
  let subscription = await deps.provider.retrieveSubscription(invoice.providerSubscriptionId);
  const log = {
    eventId: event.id,
    providerInvoiceId: invoice.id,
    providerSubscriptionId: subscription.id,
  };
  let note: string | undefined;
  // A failure the event tells of, at the moment it happened (a late delivery keeps the deadline).
  const failedAt =
    (event.type === INVOICE_FAILED || event.type === INVOICE_ACTION_REQUIRED) &&
    invoice.status === 'open'
      ? new Date(Math.min(event.occurredAt.getTime(), deps.now().getTime()))
      : undefined;
  if (isFailedStart(event, invoice, subscription)) {
    const found = await membershipOfSubscription(deps, subscription, log);
    if (found.kind === 'none') return ignored(found.note);
    if (found.membership.startedAt === null) {
      try {
        invoice = await deps.provider.voidInvoice({
          id: invoice.id,
          idempotencyKey: `invoice/${invoice.id}/void-failed-start`,
        });
        note = 'First payment failed; the membership ends';
      } catch (error) {
        // Paid meanwhile, after all: the fresh reads below book it.
        if (!(error instanceof ProviderError && error.kind === 'rejected')) throw error;
        deps.logger.warn({ ...log, err: error }, 'failed first invoice could not be voided');
        invoice = await deps.provider.retrieveInvoice(invoice.id);
        note = undefined;
      }
      subscription = await deps.provider.retrieveSubscription(subscription.id);
    }
  }
  return subscriptionSide(deps, subscription, [invoice], log, {
    ...(note === undefined ? {} : { note }),
    ...(failedAt === undefined ? {} : { failedAt }),
  });
}

async function mandateEvent(
  deps: MembershipDeps,
  event: ProviderEventRow,
  mandateId: string,
): Promise<CheckoutHandled> {
  const mandate = await deps.provider.retrieveMandate(mandateId);
  if (mandate.status !== 'inactive') return processed();
  const ended = await deps.db.memberships.endMandate({
    providerMandateId: mandate.id,
    at: deps.now(),
  });
  if (ended === null) return ignored('Not a mandate Aera knows');
  deps.logger.warn(
    { eventId: event.id, mandateId: mandate.id },
    'mandate no longer active; memberships paid with it fail at their next payment',
  );
  return processed('Mandate ended');
}

/** Handles one event about a subscription, an invoice or a mandate of the platform. */
export async function membershipEvent(
  deps: MembershipDeps,
  event: ProviderEventRow,
): Promise<CheckoutHandled> {
  const objectId = event.relatedObjectId;
  if (objectId === null || event.accountId !== null) {
    return ignored('The event names nothing of the platform’s memberships');
  }
  if (event.type === MANDATE_UPDATED) return mandateEvent(deps, event, objectId);
  if (event.type.startsWith(INVOICE_EVENT_PREFIX)) return invoiceEvent(deps, event, objectId);
  const subscription = await deps.provider.retrieveSubscription(objectId);
  return subscriptionSide(deps, subscription, [], {
    eventId: event.id,
    providerSubscriptionId: subscription.id,
  });
}
