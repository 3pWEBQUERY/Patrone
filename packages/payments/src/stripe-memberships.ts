import Stripe from 'stripe';
import { isPauseMonths, type MembershipInterval } from '@aera/domain';
import {
  PROVIDER_SUBSCRIPTION_STATUSES,
  ProviderError,
  type InvoiceAttempt,
  type InvoicePayOutcome,
  type MembershipDiscount,
  type NewCustomer,
  type NewMembershipCheckout,
  type NewPlanPrice,
  type NewRecoveryCheckout,
  type NewSubscription,
  type PaymentProvider,
  type ProviderCheckout,
  type ProviderInvoice,
  type ProviderInvoiceStatus,
  type ProviderMandate,
  type ProviderSchedule,
  type ProviderSubscription,
  type ProviderSubscriptionStatus,
  type ScheduledActionStatus,
  type SubscriptionAction,
} from './provider.js';
import {
  CREATOR_KEY,
  GIFT_KEY,
  PRICE_KEY,
  RECOVERY_KEY,
  SUBSCRIPTION_KEY,
  TIER_KEY,
  USER_KEY,
  bookedPayment,
  call,
  fromSeconds,
  idOf,
  metadataValue,
  toSeconds,
} from './stripe-common.js';

/**
 * Memberships with Stripe Billing (section 20; F-60 to F-64).
 *
 * - One customer per fan and currency: Stripe keeps one currency for a
 *   customer's subscriptions.
 * - Each of Aera's prices gets its own Stripe price (and product); prices
 *   never change, so a member keeps paying what they joined for (F-61).
 * - Subscriptions use flexible billing mode, which a true pause needs.
 * - A pause, and a change to a cheaper plan, are a subscription schedule:
 *   Stripe carries them out on time. A pause starts at the end of the paid
 *   period and resumes once the payment for the new period succeeds (F-60).
 * - A change to a dearer plan is charged at once and waits for its payment
 *   (`pending_if_incomplete`), so nothing changes if it fails (F-61).
 * - A cancellation sets a fixed end (`cancel_at`), not `cancel_at_period_end`:
 *   a pause moves the period's end, which would end the subscription early.
 * - The discount on cancelling is a coupon per percent and months, shared
 *   by all creators, as coupons are the platform's (F-04, F-62).
 *
 * - A payment that failed is recovered by Aera (section 21, F-66): a
 *   checkout in setup mode saves a new payment method, which becomes the
 *   subscription's, and the open invoice is paid with it at once.
 *
 * Every step that writes sends an idempotency key derived from the
 * caller's, so a retry of a whole action repeats nothing.
 */

/** Stripe's labels for these checkout flows in the Dashboard. */
const MEMBERSHIP_FLOW = 'aera_mitgliedschaft_vhkpwqzn';
const RECOVERY_FLOW = 'aera_zahlungsart_mxkqtwrb';
const CURRENCY_KEY = 'aera_currency';
const SUBSCRIPTION_EXPAND = ['schedule', 'discounts'];
const INVOICE_EXPAND = ['payments', 'confirmation_secret'];
const PAYMENT_EXPAND = ['latest_charge.balance_transaction'];

/** The coupon for a discount of `percent` for `months`. Exported for tests. */
export function retentionCouponId(percent: number, months: number): string {
  return `aera-retention-${String(percent)}-${String(months)}`;
}

/**
 * The coupon for a promo code's discount (F-92): `percent` for `months`,
 * or for good. Shared by every code with the same terms. Exported for tests.
 */
export function promoCouponId(discount: MembershipDiscount): string {
  return `aera-promo-${String(discount.percent)}-${discount.months === null ? 'forever' : String(discount.months)}`;
}

/**
 * A promo code's trial (F-92, point 3): days without payment; should the
 * payment method be missing at its end, the subscription ends rather than
 * waiting for a payment.
 */
function trialOf(days: number | null | undefined): {
  trial_period_days?: number;
  trial_settings?: { end_behavior: { missing_payment_method: 'cancel' } };
} {
  if (days === undefined || days === null) return {};
  wholePositive(days, 'A trial’s days', 730);
  return {
    trial_period_days: days,
    trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
  };
}

function known<T extends string>(
  values: readonly string[],
  value: string | null | undefined,
  what: string,
): T {
  if (value === null || value === undefined || !values.includes(value)) {
    throw new ProviderError('rejected', `Unknown ${what} ${String(value)}`);
  }
  return value as T;
}

const SCHEDULE_STATUSES = ['not_started', 'active', 'completed', 'released', 'canceled'];
const ACTION_STATUSES = ['scheduled', 'pending', 'requires_action', 'succeeded', 'error'];
const INVOICE_STATUSES = ['draft', 'open', 'paid', 'uncollectible', 'void'];
const MANDATE_STATUSES = ['active', 'inactive', 'pending'];

function priceOf(phase: Stripe.SubscriptionSchedule.Phase | undefined): string | null {
  return idOf(phase?.items[0]?.price);
}

/** Reads the pause and the change a schedule plans. Exported for tests. */
export function toSchedule(schedule: Stripe.SubscriptionSchedule): ProviderSchedule {
  const entry = schedule.pause_schedules[0];
  const current = schedule.current_phase;
  const now = schedule.phases.find((phase) => phase.start_date === current?.start_date);
  const next = schedule.phases.find((phase) => phase.start_date === current?.end_date);
  const nextPrice = priceOf(next);
  return {
    id: schedule.id,
    status: known(SCHEDULE_STATUSES, schedule.status, 'schedule status'),
    pause:
      entry === undefined
        ? null
        : {
            key: entry.key,
            pausesAt: new Date(entry.pause.pause_at * 1000),
            pauseStatus: known<ScheduledActionStatus>(
              ACTION_STATUSES,
              entry.pause.status.type,
              'pause status',
            ),
            resumesAt: entry.resume === null ? null : new Date(entry.resume.resume_at * 1000),
            resumeStatus:
              entry.resume === null
                ? null
                : known<ScheduledActionStatus>(
                    ACTION_STATUSES,
                    entry.resume.status.type,
                    'resume status',
                  ),
          },
    change:
      next === undefined || nextPrice === null || nextPrice === priceOf(now)
        ? null
        : { priceId: nextPrice, startsAt: new Date(next.start_date * 1000) },
  };
}

/** The day a month given as a gift moved the next payment to, as Aera noted it on the subscription. */
function giftUntilOf(metadata: Stripe.Metadata | null): Date | null {
  const value = metadataValue(metadata, GIFT_KEY);
  if (value === null || !/^[1-9][0-9]{0,11}$/.test(value)) return null;
  return fromSeconds(Number(value));
}

/** Reads what Aera keeps of a subscription. Exported for tests. */
export function toSubscription(subscription: Stripe.Subscription): ProviderSubscription {
  const status = known<ProviderSubscriptionStatus>(
    PROVIDER_SUBSCRIPTION_STATUSES,
    subscription.status,
    'subscription status',
  );
  const schedule = subscription.schedule;
  if (typeof schedule === 'string') {
    throw new ProviderError('rejected', 'The subscription was read without its schedule');
  }
  const coupons = subscription.discounts.map((discount) => {
    if (typeof discount === 'string') {
      throw new ProviderError('rejected', 'The subscription was read without its discounts');
    }
    return idOf(discount.source.coupon);
  });
  const item = subscription.items.data[0];
  const pending = subscription.pending_update;
  return {
    id: subscription.id,
    subscriptionId: metadataValue(subscription.metadata, SUBSCRIPTION_KEY),
    creatorId: metadataValue(subscription.metadata, CREATOR_KEY),
    customerId:
      typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id,
    status,
    itemId: item?.id ?? null,
    priceId: item?.price.id ?? null,
    periodStart: fromSeconds(item?.current_period_start),
    periodEnd: fromSeconds(item?.current_period_end),
    cancelAt: fromSeconds(subscription.cancel_at),
    endedAt: fromSeconds(subscription.ended_at),
    paymentMethodId: idOf(subscription.default_payment_method),
    pendingChange:
      pending === null
        ? null
        : {
            priceId: pending.subscription_items?.[0]?.price.id ?? null,
            expiresAt: new Date(pending.expires_at * 1000),
          },
    couponIds: coupons.filter((coupon): coupon is string => coupon !== null),
    trialEnd: fromSeconds(subscription.trial_end),
    giftUntil: giftUntilOf(subscription.metadata),
    latestInvoiceId: idOf(subscription.latest_invoice),
    schedule: schedule === null ? null : toSchedule(schedule),
  };
}

/** Stripe's codes; the SDK gives an empty string for one Stripe did not send. */
function given(code: string | null | undefined): string | null {
  return code === null || code === undefined || code === '' ? null : code;
}

/**
 * Where the latest payment of an unpaid invoice stands. Stripe keeps one
 * payment intent for an invoice and tries it again; a refusal leaves it
 * waiting for a payment method, with the reason. Exported for tests.
 */
export function toAttempt(intent: Stripe.PaymentIntent | null): InvoiceAttempt {
  if (intent === null) return { state: 'pending', failureCode: null };
  const error = intent.last_payment_error;
  const failureCode = error === null ? null : (given(error.decline_code) ?? given(error.code));
  switch (intent.status) {
    case 'requires_action':
      return { state: 'requires_action', failureCode };
    // On its way, or paid with the invoice following in a moment.
    case 'processing':
    case 'requires_capture':
    case 'succeeded':
      return { state: 'processing', failureCode: null };
    case 'requires_payment_method':
      return { state: error === null ? 'pending' : 'failed', failureCode };
    default:
      return { state: 'pending', failureCode };
  }
}

/**
 * Reads what Aera keeps of an invoice. `intent` is the payment of a paid
 * invoice with its charge and balance transaction, or the payment of an
 * unpaid one as it stands. Exported for tests.
 */
export function toInvoice(
  invoice: Stripe.Invoice,
  intent: Stripe.PaymentIntent | null,
): ProviderInvoice {
  const status = known<ProviderInvoiceStatus>(INVOICE_STATUSES, invoice.status, 'invoice status');
  const details = invoice.parent?.subscription_details ?? null;
  const lines = invoice.lines.data;
  const starts = lines.map((line) => line.period.start);
  const ends = lines.map((line) => line.period.end);
  const plan = lines.find((line) => line.parent?.subscription_item_details?.proration === false);
  const tax = (invoice.total_taxes ?? []).reduce((sum, entry) => sum + entry.amount, 0);
  const booked = status === 'paid' ? bookedPayment(intent, tax) : null;
  return {
    id: invoice.id,
    providerSubscriptionId: idOf(details?.subscription),
    subscriptionId: metadataValue(details?.metadata ?? null, SUBSCRIPTION_KEY),
    customerId: idOf(invoice.customer),
    status,
    billingReason: invoice.billing_reason,
    number: invoice.number,
    currency: invoice.currency.toUpperCase(),
    total: invoice.total,
    amountPaid: invoice.amount_paid,
    tax,
    periodStart: starts.length === 0 ? null : new Date(Math.min(...starts) * 1000),
    periodEnd: ends.length === 0 ? null : new Date(Math.max(...ends) * 1000),
    priceId: idOf(plan?.pricing?.price_details?.price),
    clientSecret: status === 'open' ? (invoice.confirmation_secret?.client_secret ?? null) : null,
    payment:
      booked === null
        ? null
        : {
            ...booked.payment,
            paymentMethodId: booked.charge.payment_method,
            mandateId: booked.charge.payment_method_details?.twint?.mandate ?? null,
          },
    attemptCount: invoice.attempt_count,
    nextAttemptAt: fromSeconds(invoice.next_payment_attempt),
    attempt: status === 'open' || status === 'uncollectible' ? toAttempt(intent) : null,
  };
}

/** What paying an invoice came to. Exported for tests. */
export function payOutcome(invoice: ProviderInvoice): InvoicePayOutcome {
  if (invoice.status === 'paid') return 'paid';
  switch (invoice.attempt?.state) {
    case 'requires_action':
      return 'requires_action';
    case 'processing':
      return 'processing';
    default:
      return 'declined';
  }
}

/** Reads what Aera keeps of a mandate. Exported for tests. */
export function toMandate(mandate: Stripe.Mandate): ProviderMandate {
  return {
    id: mandate.id,
    status: known(MANDATE_STATUSES, mandate.status, 'mandate status'),
    paymentMethodId:
      typeof mandate.payment_method === 'string'
        ? mandate.payment_method
        : mandate.payment_method.id,
    type: mandate.payment_method_details.type,
  };
}

function wholePositive(value: number, what: string, max = Number.MAX_SAFE_INTEGER): void {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) {
    throw new RangeError(`${what} must be a positive whole number up to ${String(max)}`);
  }
}

type MembershipMethods = Pick<
  PaymentProvider,
  | 'createCustomer'
  | 'createPlanPrice'
  | 'createMembershipCheckout'
  | 'createSubscription'
  | 'retrieveSubscription'
  | 'changeSubscriptionNow'
  | 'scheduleSubscriptionChange'
  | 'schedulePause'
  | 'endPause'
  | 'releaseSchedule'
  | 'cancelSubscription'
  | 'undoCancel'
  | 'moveNextPayment'
  | 'applyDiscount'
  | 'setPaymentMethod'
  | 'retrieveInvoice'
  | 'createRecoveryCheckout'
  | 'payInvoice'
  | 'voidInvoice'
  | 'retrieveMandate'
>;

/** How the names of the tests' clocks begin (F-82). */
export const TEST_CLOCK_PREFIX = 'aera-e2e';

/**
 * The name of a customer's test clock (F-82): the tests find a fan's clock
 * by it. Guests have no account; their clocks are only cleared away.
 */
export function testClockName(userId: string | null, currency: string): string {
  return `${TEST_CLOCK_PREFIX} ${userId ?? 'guest'} ${currency.toUpperCase()}`;
}

export function membershipMethods(
  stripe: Stripe,
  toCheckout: (session: Stripe.Checkout.Session) => ProviderCheckout,
  { testClocks }: { readonly testClocks: boolean },
): MembershipMethods {
  async function read(id: string): Promise<ProviderSubscription> {
    return toSubscription(await stripe.subscriptions.retrieve(id, { expand: SUBSCRIPTION_EXPAND }));
  }

  /** Makes a coupon of the platform once; one made before, for another membership, is used. */
  async function ensureCoupon(params: Stripe.CouponCreateParams & { id: string }): Promise<void> {
    try {
      await stripe.coupons.create(params, { idempotencyKey: `coupon:${params.id}` });
    } catch (error) {
      if (!(
        error instanceof Stripe.errors.StripeError && error.code === 'resource_already_exists'
      )) {
        throw error;
      }
    }
  }

  /** The coupon of a promo code's discount (F-92), made if needed. */
  async function promoCoupon(discount: MembershipDiscount): Promise<string> {
    wholePositive(discount.percent, 'A discount in percent', 100);
    if (discount.months !== null) wholePositive(discount.months, 'A discount’s months', 36);
    const id = promoCouponId(discount);
    await ensureCoupon(
      discount.months === null
        ? { id, percent_off: discount.percent, duration: 'forever' }
        : {
            id,
            percent_off: discount.percent,
            duration: 'repeating',
            duration_in_months: discount.months,
          },
    );
    return id;
  }

  /** Reads the subscription, does the work, and reads it again. */
  function act(
    input: SubscriptionAction,
    work: (current: ProviderSubscription) => Promise<unknown>,
  ): Promise<ProviderSubscription> {
    return call(async () => {
      await work(await read(input.id));
      return read(input.id);
    });
  }

  function release(scheduleId: string, idempotencyKey: string): Promise<unknown> {
    return stripe.subscriptionSchedules.release(scheduleId, {}, { idempotencyKey });
  }

  function periodEndOf(current: ProviderSubscription): Date {
    if (current.periodEnd === null) {
      throw new ProviderError('rejected', 'The subscription has no current period');
    }
    return current.periodEnd;
  }

  function locale(value: 'de-CH' | 'en'): 'de' | 'en' {
    return value === 'de-CH' ? 'de' : 'en';
  }

  /**
   * Reads an invoice with the payment that tells where it stands: the paid
   * one, booked, or the open one of an unpaid invoice.
   */
  async function readInvoice(id: string): Promise<ProviderInvoice> {
    const invoice = await stripe.invoices.retrieve(id, { expand: INVOICE_EXPAND });
    const entries = (invoice.payments?.data ?? []).filter(
      (entry) => entry.payment.type === 'payment_intent',
    );
    if (invoice.status === 'paid') {
      const paid = entries.find((entry) => entry.status === 'paid');
      const intentId = idOf(paid?.payment.payment_intent);
      const intent =
        intentId === null
          ? null
          : await stripe.paymentIntents.retrieve(intentId, { expand: PAYMENT_EXPAND });
      return toInvoice(invoice, intent);
    }
    if (invoice.status === 'open' || invoice.status === 'uncollectible') {
      const open = entries
        .filter((entry) => entry.status === 'open')
        .reduce<(typeof entries)[number] | null>(
          (latest, entry) => (latest === null || entry.created >= latest.created ? entry : latest),
          null,
        );
      const intentId = idOf(open?.payment.payment_intent);
      const intent = intentId === null ? null : await stripe.paymentIntents.retrieve(intentId);
      return toInvoice(invoice, intent);
    }
    return toInvoice(invoice, null);
  }

  return {
    createCustomer: (input: NewCustomer) =>
      call(async () => {
        // In the tests against Stripe's test mode each customer runs on a
        // clock of its own, which the tests move on (F-82). The name tells
        // them whose it is; the same key keeps a retry to one clock.
        const clock = testClocks
          ? await stripe.testHelpers.testClocks.create(
              {
                frozen_time: toSeconds(new Date()),
                name: testClockName(input.userId, input.currency),
              },
              { idempotencyKey: `${input.idempotencyKey}/clock` },
            )
          : null;
        const customer = await stripe.customers.create(
          {
            email: input.email,
            preferred_locales: [locale(input.locale)],
            metadata: {
              ...(input.userId === null ? {} : { [USER_KEY]: input.userId }),
              [CURRENCY_KEY]: input.currency.toUpperCase(),
            },
            ...(clock === null ? {} : { test_clock: clock.id }),
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return customer.id;
      }),

    createPlanPrice: (input: NewPlanPrice) =>
      call(async () => {
        wholePositive(input.amount, 'A price');
        const metadata = {
          [PRICE_KEY]: input.priceId,
          [TIER_KEY]: input.tierId,
          [CREATOR_KEY]: input.creatorId,
        };
        const price = await stripe.prices.create(
          {
            currency: input.currency.toLowerCase(),
            unit_amount: input.amount,
            recurring: { interval: input.interval },
            tax_behavior: 'inclusive',
            product_data: {
              name: input.name,
              metadata: { [TIER_KEY]: input.tierId, [CREATOR_KEY]: input.creatorId },
            },
            metadata,
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return price.id;
      }),

    createMembershipCheckout: (input: NewMembershipCheckout) =>
      call(async () => {
        const metadata = {
          [SUBSCRIPTION_KEY]: input.subscriptionId,
          [CREATOR_KEY]: input.creatorId,
        };
        const session = await stripe.checkout.sessions.create(
          {
            mode: 'subscription',
            ui_mode: 'embedded_page',
            redirect_on_completion: 'if_required',
            return_url: input.returnUrl,
            line_items: [{ price: input.providerPriceId, quantity: 1 }],
            customer: input.customerId,
            client_reference_id: input.subscriptionId,
            metadata,
            subscription_data: {
              billing_mode: { type: 'flexible' },
              metadata,
              ...trialOf(input.trialDays),
            },
            locale: locale(input.locale),
            expires_at: toSeconds(input.expiresAt),
            adaptive_pricing: { enabled: false },
            automatic_tax: { enabled: input.automaticTax },
            // Stripe Tax keeps the address the fan gives with the customer.
            ...(input.automaticTax ? { customer_update: { address: 'auto' as const } } : {}),
            ...(input.excludeTwint ? { excluded_payment_method_types: ['twint' as const] } : {}),
            ...(input.discount === undefined || input.discount === null
              ? {}
              : { discounts: [{ coupon: await promoCoupon(input.discount) }] }),
            // Even at 100 % or in a trial the fan gives a payment method for later.
            ...((input.discount ?? null) !== null || (input.trialDays ?? null) !== null
              ? { payment_method_collection: 'always' as const }
              : {}),
            integration_identifier: MEMBERSHIP_FLOW,
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toCheckout(session);
      }),

    createSubscription: (input: NewSubscription) =>
      call(async () => {
        const metadata = {
          [SUBSCRIPTION_KEY]: input.subscriptionId,
          [CREATOR_KEY]: input.creatorId,
        };
        const subscription = await stripe.subscriptions.create(
          {
            customer: input.customerId,
            items: [{ price: input.providerPriceId, quantity: 1 }],
            default_payment_method: input.paymentMethodId,
            off_session: true,
            // The subscription exists even if the payment fails or waits;
            // its first invoice tells, and the membership waits for it.
            payment_behavior: 'allow_incomplete',
            billing_mode: { type: 'flexible' },
            automatic_tax: { enabled: input.automaticTax },
            ...(input.discount === undefined || input.discount === null
              ? {}
              : { discounts: [{ coupon: await promoCoupon(input.discount) }] }),
            ...trialOf(input.trialDays),
            metadata,
            expand: SUBSCRIPTION_EXPAND,
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toSubscription(subscription);
      }),

    retrieveSubscription: (id) => call(() => read(id)),

    changeSubscriptionNow: (input) =>
      act(input, async (current) => {
        if (current.itemId === null) {
          throw new ProviderError('rejected', 'The subscription has no item');
        }
        // A schedule left from an earlier pause would hold the old plan.
        if (current.schedule !== null) {
          await release(current.schedule.id, `${input.idempotencyKey}:release`);
        }
        await stripe.subscriptions.update(
          input.id,
          {
            items: [{ id: current.itemId, price: input.priceId, quantity: 1 }],
            proration_behavior: 'always_invoice',
            payment_behavior: 'pending_if_incomplete',
          },
          { idempotencyKey: input.idempotencyKey },
        );
      }),

    scheduleSubscriptionChange: (input) =>
      act(input, async (current) => {
        periodEndOf(current);
        if (current.priceId === null) {
          throw new ProviderError('rejected', 'The subscription has no item');
        }
        const scheduleId =
          current.schedule?.id ??
          (
            await stripe.subscriptionSchedules.create(
              { from_subscription: input.id },
              { idempotencyKey: `${input.idempotencyKey}:schedule` },
            )
          ).id;
        const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
        const phase = schedule.current_phase;
        if (phase === null) {
          throw new ProviderError('rejected', 'The subscription schedule has no current phase');
        }
        // Discounts running now keep running after the change.
        const discounts = (
          schedule.phases.find((entry) => entry.start_date === phase.start_date)?.discounts ?? []
        ).flatMap((discount): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount[] => {
          const existing = idOf(discount.discount);
          const coupon = idOf(discount.coupon);
          return existing !== null ? [{ discount: existing }] : coupon !== null ? [{ coupon }] : [];
        });
        const interval: MembershipInterval = input.interval;
        await stripe.subscriptionSchedules.update(
          scheduleId,
          {
            end_behavior: 'release',
            phases: [
              {
                items: [{ price: current.priceId, quantity: 1 }],
                start_date: phase.start_date,
                end_date: phase.end_date,
                discounts,
              },
              {
                items: [{ price: input.priceId, quantity: 1 }],
                duration: { interval, interval_count: 1 },
                proration_behavior: 'none',
                discounts,
              },
            ],
          },
          { idempotencyKey: `${input.idempotencyKey}:phases` },
        );
      }),

    schedulePause: (input) =>
      act(input, async (current) => {
        if (!isPauseMonths(input.months)) {
          throw new RangeError('A pause lasts 1, 2 or 3 months');
        }
        const pause = {
          pause: {
            pause_at: { type: 'timestamp' as const, timestamp: toSeconds(periodEndOf(current)) },
            // Nothing of the paid period is left to credit at its end.
            settings: {
              bill_for: {
                unused_time_from: { type: 'none' as const },
                outstanding_usage_through: { type: 'none' as const },
              },
            },
          },
          resume: {
            resume_at: {
              type: 'duration' as const,
              duration: { interval: 'month' as const, interval_count: input.months },
            },
            // A new period starts when the member pays for it (F-60, point 3).
            settings: {
              billing_cycle_anchor: 'resume_at' as const,
              payment_behavior: 'resume_on_payment_success' as const,
              proration_behavior: 'create_prorations' as const,
            },
          },
        };
        if (current.schedule === null) {
          await stripe.subscriptionSchedules.create(
            { from_subscription: input.id, pause_schedules: [pause] },
            { idempotencyKey: input.idempotencyKey },
          );
        } else {
          await stripe.subscriptionSchedules.update(
            current.schedule.id,
            { pause_schedules: [pause] },
            { idempotencyKey: input.idempotencyKey },
          );
        }
      }),

    endPause: (input) =>
      act(input, async (current) => {
        const schedule = current.schedule;
        const pause = schedule?.pause ?? null;
        if (current.status === 'paused') {
          if (schedule !== null && pause !== null) {
            await stripe.subscriptionSchedules.update(
              schedule.id,
              { pause_schedules: [{ key: pause.key, resume: { resume_at: { type: 'now' } } }] },
              { idempotencyKey: input.idempotencyKey },
            );
          } else {
            // Paused without a schedule, e.g. by Stripe after a failed payment.
            await stripe.subscriptions.resume(
              input.id,
              {
                billing_cycle_anchor: { type: 'now' },
                payment_behavior: 'resume_on_payment_success',
              },
              { idempotencyKey: input.idempotencyKey },
            );
          }
          return;
        }
        if (schedule === null || pause === null || pause.pauseStatus !== 'scheduled') {
          throw new ProviderError('rejected', 'The subscription has no pause to end', {
            code: 'no_pause',
          });
        }
        await stripe.subscriptionSchedules.update(
          schedule.id,
          { pause_schedules: '' },
          { idempotencyKey: `${input.idempotencyKey}:clear` },
        );
        await release(schedule.id, `${input.idempotencyKey}:release`);
      }),

    releaseSchedule: (input) =>
      act(input, async (current) => {
        if (current.schedule !== null) await release(current.schedule.id, input.idempotencyKey);
      }),

    cancelSubscription: (input) =>
      act(input, async (current) => {
        if (input.at === 'now') {
          const options = { idempotencyKey: input.idempotencyKey };
          await (current.schedule === null
            ? stripe.subscriptions.cancel(input.id, { invoice_now: false, prorate: false }, options)
            : stripe.subscriptionSchedules.cancel(
                current.schedule.id,
                { invoice_now: false, prorate: false },
                options,
              ));
          return;
        }
        const periodEnd = periodEndOf(current);
        // The membership ends: a pause or change planned for later goes.
        if (current.schedule !== null) {
          await release(current.schedule.id, `${input.idempotencyKey}:release`);
        }
        await stripe.subscriptions.update(
          input.id,
          { cancel_at: toSeconds(periodEnd) },
          { idempotencyKey: input.idempotencyKey },
        );
      }),

    undoCancel: (input) =>
      act(input, () =>
        stripe.subscriptions.update(
          input.id,
          { cancel_at: '' },
          { idempotencyKey: input.idempotencyKey },
        ),
      ),

    // A trial up to the new day, without prorations: the days until then
    // cost nothing, and the billing goes on from that day (F-92, point 4).
    // The day is noted on the subscription, so that Aera tells it from a
    // trial a code gave. Done already, a retry changes nothing.
    moveNextPayment: (input) =>
      act(input, async (current) => {
        const periodEnd = periodEndOf(current);
        if (
          current.giftUntil?.getTime() === input.until.getTime() &&
          periodEnd.getTime() === input.until.getTime()
        ) {
          return;
        }
        if (current.schedule !== null) {
          throw new ProviderError('rejected', 'A planned change waits on the subscription');
        }
        if (input.until <= periodEnd) {
          throw new ProviderError('rejected', 'The next payment moves only to a later day');
        }
        const until = toSeconds(input.until);
        await stripe.subscriptions.update(
          input.id,
          {
            trial_end: until,
            proration_behavior: 'none',
            metadata: { [GIFT_KEY]: String(until) },
          },
          { idempotencyKey: input.idempotencyKey },
        );
      }),

    applyDiscount: (input) =>
      act(input, async () => {
        wholePositive(input.percent, 'A discount in percent', 100);
        wholePositive(input.months, 'A discount’s months', 36);
        const coupon = retentionCouponId(input.percent, input.months);
        await ensureCoupon({
          id: coupon,
          percent_off: input.percent,
          duration: 'repeating',
          duration_in_months: input.months,
        });
        await stripe.subscriptions.update(
          input.id,
          { discounts: [{ coupon }] },
          { idempotencyKey: input.idempotencyKey },
        );
      }),

    setPaymentMethod: (input) =>
      act(input, () =>
        stripe.subscriptions.update(
          input.id,
          { default_payment_method: input.paymentMethodId },
          { idempotencyKey: input.idempotencyKey },
        ),
      ),

    retrieveInvoice: (id) => call(() => readInvoice(id)),

    createRecoveryCheckout: (input: NewRecoveryCheckout) =>
      call(async () => {
        const metadata = { [RECOVERY_KEY]: input.recoveryId, [CREATOR_KEY]: input.creatorId };
        const session = await stripe.checkout.sessions.create(
          {
            mode: 'setup',
            ui_mode: 'embedded_page',
            redirect_on_completion: 'if_required',
            return_url: input.returnUrl,
            customer: input.customerId,
            // With the currency, Stripe offers the methods that can pay in it (TWINT in CHF).
            currency: input.currency.toLowerCase(),
            client_reference_id: input.recoveryId,
            metadata,
            setup_intent_data: { metadata },
            locale: locale(input.locale),
            expires_at: toSeconds(input.expiresAt),
            ...(input.excludeTwint ? { excluded_payment_method_types: ['twint' as const] } : {}),
            integration_identifier: RECOVERY_FLOW,
            expand: ['setup_intent'],
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toCheckout(session);
      }),

    payInvoice: (input) =>
      call(async () => {
        const current = await stripe.invoices.retrieve(input.id);
        if (current.status === 'paid') {
          return { outcome: 'paid', invoice: await readInvoice(input.id), declineCode: null };
        }
        if (current.status !== 'open') {
          throw new ProviderError('rejected', `The invoice is ${String(current.status)}`, {
            code: 'invoice_not_open',
          });
        }
        let declineCode: string | null = null;
        try {
          await stripe.invoices.pay(
            input.id,
            {
              ...(input.paymentMethodId === null ? {} : { payment_method: input.paymentMethodId }),
              ...(input.mandateId === null ? {} : { mandate: input.mandateId }),
              off_session: !input.onSession,
            },
            { idempotencyKey: input.idempotencyKey },
          );
        } catch (error) {
          if (!(error instanceof Stripe.errors.StripeError)) throw error;
          // A refusal and a payment the fan must confirm both answer 402 and
          // leave the invoice open; the invoice read below tells the rest.
          if (error instanceof Stripe.errors.StripeCardError) {
            if (error.code !== 'invoice_payment_intent_requires_action') {
              declineCode = given(error.decline_code) ?? given(error.code);
            }
          } else if (error.code !== 'invoice_payment_intent_requires_action') {
            // Paid meanwhile by another attempt (the fan's page and the worker both pay).
            const now = await stripe.invoices.retrieve(input.id);
            if (now.status !== 'paid') throw error;
          }
        }
        const invoice = await readInvoice(input.id);
        return {
          outcome: payOutcome(invoice),
          invoice,
          declineCode: declineCode ?? invoice.attempt?.failureCode ?? null,
        };
      }),

    // Nothing of a void invoice was paid; it needs no payment intent read.
    voidInvoice: (input) =>
      call(async () => {
        const current = await stripe.invoices.retrieve(input.id, { expand: INVOICE_EXPAND });
        if (current.status === 'void') return toInvoice(current, null);
        const voided = await stripe.invoices.voidInvoice(
          input.id,
          { expand: INVOICE_EXPAND },
          { idempotencyKey: input.idempotencyKey },
        );
        return toInvoice(voided, null);
      }),

    retrieveMandate: (id) => call(async () => toMandate(await stripe.mandates.retrieve(id))),
  };
}
