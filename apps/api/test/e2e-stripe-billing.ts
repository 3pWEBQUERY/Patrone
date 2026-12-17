import type { IncomingMessage, ServerResponse } from 'node:http';
import { addMonths } from '@aera/domain';
import {
  entries,
  expandsOf,
  id,
  invalid,
  json,
  missing,
  nestedForm,
  part,
  readBody,
  seconds,
  stringsOf,
  stripeError,
  testFee,
  text,
  type Call,
  type Field,
  type Outbox,
  type Reply,
} from './e2e-stripe-kit.js';

/**
 * Stripe Billing in the local stand-in (BAUPLAN section 20): customers,
 * prices, subscriptions with flexible billing, invoices and their payment
 * intents, TWINT mandates, coupons, and subscription schedules with phases
 * and pause schedules. It answers the calls the adapter in
 * packages/payments/src/stripe-memberships.ts makes, in Stripe's shapes,
 * and sends the thin events Stripe sends (v1.invoice.*,
 * v1.customer.subscription.*).
 *
 * Time: each customer has its own clock, as Stripe's test clocks belong to
 * customers. A test moves it forward (/e2e/billing/clock); what falls due
 * on the way happens in order: a pause begins, a paused membership resumes
 * with a paid invoice, a period renews (with the next phase's price), a
 * cancellation takes effect. A customer's clock may also start a month
 * behind real time (/e2e/billing/behind), as a test clock created in the
 * past does: the first renewal of a monthly membership then falls on real
 * now, so that what Aera does on real time (the grace period of a failed
 * renewal, access) lines up with the customer's time.
 *
 * Payments: a card pays at once; a card marked «authenticate» asks for
 * 3-D Secure on every payment outside the checkout, as Stripe's test card
 * 4000 0027 6000 3184 does. The stand-in's Stripe.js confirms such a
 * payment through /e2e/billing/intent/confirm. TWINT pays with its mandate
 * while the mandate is active. A test can make a payment method refuse
 * every payment from a moment on (/e2e/billing/decline), as a blocked card
 * or an empty account does.
 *
 * Failed renewals (section 21): Stripe keeps one payment intent per invoice
 * and tries it again. The stand-in's Smart Retries try a renewal again 1, 3
 * and 6 days after its first failure, on the customer's clock, with the
 * subscription's payment method of that moment; after the last failed try
 * the subscription is cancelled (the setting of F-66, point 1). An open
 * invoice can be paid with another method (POST /v1/invoices/:id/pay); as
 * at Stripe, only the first attempt and the automatic retries count.
 *
 * Simplifications, named: no taxes, no customer balance (a credit larger
 * than a change's charge is dropped), and a proration is computed on whole
 * seconds of the current period.
 */

export type Method = 'card' | 'twint';
type Interval = 'month' | 'year';

interface Customer {
  readonly id: string;
  readonly email: string;
  readonly created: number;
  readonly metadata: Record<string, string>;
  readonly locales: readonly string[];
  /** Seconds this customer's clock runs ahead of real time (behind when negative). */
  ahead: number;
}

interface Price {
  readonly id: string;
  readonly product: string;
  readonly currency: string;
  readonly amount: number;
  readonly interval: Interval;
  readonly metadata: Record<string, string>;
  readonly created: number;
}

interface PaymentMethod {
  readonly id: string;
  readonly customer: string;
  readonly type: Method;
  readonly mandate: string | null;
  /** Asks for 3-D Secure on every payment outside the checkout. */
  readonly authenticate: boolean;
  /** From this time on the customer's clock every payment with it is refused. */
  declinesFrom: number | null;
}

interface Mandate {
  readonly id: string;
  readonly paymentMethod: string;
  status: 'active' | 'inactive';
}

interface Charge {
  readonly id: string;
  readonly created: number;
  readonly fee: number;
  readonly paymentMethod: string;
  readonly type: Method;
  readonly mandate: string | null;
}

type IntentStatus = 'requires_payment_method' | 'requires_action' | 'succeeded' | 'canceled';

interface PaymentError {
  readonly code: string;
  readonly declineCode: string | null;
}

interface Intent {
  readonly id: string;
  readonly clientSecret: string;
  readonly amount: number;
  readonly currency: string;
  readonly customer: string;
  paymentMethod: string | null;
  readonly invoice: string;
  readonly created: number;
  status: IntentStatus;
  charge: Charge | null;
  /** Why the latest attempt was refused; cleared when it succeeds. */
  lastError: PaymentError | null;
}

interface Line {
  readonly amount: number;
  readonly start: number;
  readonly end: number;
  readonly price: string;
  readonly proration: boolean;
}

/** What paying the invoice does to its subscription. */
type Purpose =
  | { readonly kind: 'start' }
  | { readonly kind: 'cycle' }
  /** The invoice of 0 that opens a trial on a running subscription (F-92, point 4). */
  | { readonly kind: 'trial' }
  | { readonly kind: 'resume'; readonly start: number; readonly end: number }
  | {
      readonly kind: 'change';
      readonly price: string;
      readonly start: number;
      readonly end: number;
    };

interface Invoice {
  readonly id: string;
  readonly subscription: string;
  readonly customer: string;
  readonly metadata: Record<string, string>;
  readonly currency: string;
  readonly billingReason: string;
  readonly number: string;
  readonly lines: readonly Line[];
  readonly discount: number;
  readonly created: number;
  readonly purpose: Purpose;
  readonly intents: string[];
  status: 'open' | 'paid' | 'void';
  /** The first attempt and the automatic retries, as Stripe counts them. */
  attemptCount: number;
  /** When the first attempt failed; the retries are counted from it. */
  firstFailure: number | null;
  /** The next automatic retry; null when none is left. */
  nextAttempt: number | null;
}

interface Discount {
  readonly id: string;
  readonly coupon: string;
  readonly start: number;
  /** Null: for good (a coupon «forever»). */
  readonly end: number | null;
}

type SubscriptionStatus =
  'incomplete' | 'incomplete_expired' | 'trialing' | 'active' | 'past_due' | 'paused' | 'canceled';

interface Subscription {
  readonly id: string;
  readonly customer: string;
  readonly metadata: Record<string, string>;
  readonly itemId: string;
  readonly created: number;
  status: SubscriptionStatus;
  price: string;
  periodStart: number;
  periodEnd: number;
  cancelAt: number | null;
  endedAt: number | null;
  /** The end of a trial (F-92, points 3 and 4); null without one. */
  trialEnd: number | null;
  paymentMethod: string | null;
  pending: { price: string; expiresAt: number; invoice: string } | null;
  discount: Discount | null;
  latestInvoice: string | null;
  schedule: string | null;
}

type ActionStatus = 'scheduled' | 'pending' | 'succeeded';

interface Pause {
  readonly key: string;
  readonly pauseAt: number;
  pauseStatus: ActionStatus;
  resumeAt: number;
  resumeStatus: ActionStatus;
}

interface Phase {
  readonly start: number;
  readonly end: number;
  readonly price: string;
  readonly discounts: readonly { coupon: string | null; discount: string | null }[];
}

interface Schedule {
  readonly id: string;
  readonly subscription: string;
  readonly customer: string;
  readonly created: number;
  status: 'active' | 'released' | 'canceled' | 'completed';
  endBehavior: string;
  phases: Phase[];
  pause: Pause | null;
}

interface Coupon {
  readonly id: string;
  readonly percentOff: number;
  /** Null: «forever». */
  readonly months: number | null;
  readonly created: number;
}

/** Whether a discount has run out by `at`. */
const discountOver = (discount: Discount, at: number) =>
  discount.end !== null && discount.end <= at;

const realNow = () => seconds(new Date());

const DAY = 86_400;

/** The stand-in's Smart Retries: days after the first failure of a renewal. */
const RETRY_DAYS = [1, 3, 6] as const;

/** Ways an invoice is paid: in a checkout, by Stripe itself, or through invoices.pay. */
type Way = 'checkout' | 'automatic' | 'on_session' | 'off_session';

const intervalOf = (value: string | undefined): Interval | null =>
  value === 'month' || value === 'year' ? value : null;

/** The end of a period of `interval` that starts at `start`. */
function endOf(start: number, interval: Interval, count = 1): number {
  const months = interval === 'year' ? 12 * count : count;
  return seconds(addMonths(new Date(start * 1000), months));
}

export function createBilling(outbox: Outbox) {
  const customers = new Map<string, Customer>();
  const prices = new Map<string, Price>();
  const methods = new Map<string, PaymentMethod>();
  const mandates = new Map<string, Mandate>();
  const intents = new Map<string, Intent>();
  const invoices = new Map<string, Invoice>();
  const subscriptions = new Map<string, Subscription>();
  const schedules = new Map<string, Schedule>();
  const coupons = new Map<string, Coupon>();
  let invoiceCount = 0;
  /** E-mails whose next new customer starts its clock a month behind. */
  const behind = new Set<string>();

  /** The time on a customer's clock. */
  const nowOf = (customerId: string) => realNow() + (customers.get(customerId)?.ahead ?? 0);

  function priceOf(priceId: string): Price {
    const price = prices.get(priceId);
    if (price === undefined) throw new Error(`The stand-in has no price ${priceId}`);
    return price;
  }

  function event(type: string, objectId: string, objectType: string): void {
    outbox.queue(type, { id: objectId, type: objectType });
  }

  const subscriptionEvent = (subscription: Subscription, what: string) =>
    event(`v1.customer.subscription.${what}`, subscription.id, 'subscription');

  function invoiceEvent(invoice: Invoice): void {
    const intent = lastIntent(invoice);
    const what =
      invoice.status === 'paid'
        ? 'paid'
        : invoice.status === 'void'
          ? 'voided'
          : intent?.status === 'requires_action'
            ? 'payment_action_required'
            : 'payment_failed';
    event(`v1.invoice.${what}`, invoice.id, 'invoice');
  }

  function lastIntent(invoice: Invoice): Intent | undefined {
    const last = invoice.intents.at(-1);
    return last === undefined ? undefined : intents.get(last);
  }

  const totalOf = (invoice: Invoice) =>
    invoice.lines.reduce((sum, line) => sum + line.amount, 0) - invoice.discount;

  function activeSchedule(subscription: Subscription): Schedule | null {
    const schedule = subscription.schedule === null ? null : schedules.get(subscription.schedule);
    return schedule?.status === 'active' ? schedule : null;
  }

  /** A coupon on a subscription from `start`, for its months or for good. */
  function discountFrom(coupon: Coupon, start: number): Discount {
    return {
      id: id('di'),
      coupon: coupon.id,
      start,
      end: coupon.months === null ? null : endOf(start, 'month', coupon.months),
    };
  }

  function discountOn(subscription: Subscription, amount: number, at: number): number {
    const discount = subscription.discount;
    if (discount === null || discountOver(discount, at)) return 0;
    const coupon = coupons.get(discount.coupon);
    return coupon === undefined ? 0 : Math.round((amount * coupon.percentOff) / 100);
  }

  // ── Invoices and their payments ─────────────────────────────────────

  function bill(
    subscription: Subscription,
    lines: readonly Line[],
    billingReason: string,
    purpose: Purpose,
    discount = 0,
  ): Invoice {
    invoiceCount += 1;
    const invoice: Invoice = {
      id: id('in'),
      subscription: subscription.id,
      customer: subscription.customer,
      metadata: subscription.metadata,
      currency: priceOf(subscription.price).currency,
      billingReason,
      number: `E2E-${String(invoiceCount).padStart(4, '0')}`,
      lines,
      discount,
      created: nowOf(subscription.customer),
      purpose,
      intents: [],
      status: 'open',
      attemptCount: 0,
      firstFailure: null,
      nextAttempt: null,
    };
    invoices.set(invoice.id, invoice);
    subscription.latestInvoice = invoice.id;
    return invoice;
  }

  function succeed(intent: Intent, method: PaymentMethod): void {
    intent.status = 'succeeded';
    intent.lastError = null;
    intent.charge = {
      id: id('ch'),
      created: nowOf(intent.customer),
      fee: testFee(intent.amount),
      paymentMethod: method.id,
      type: method.type,
      mandate: method.mandate,
    };
  }

  /** The invoice's payment intent: Stripe keeps one per invoice and tries it again. */
  function intentFor(invoice: Invoice, amount: number, methodId: string | null): Intent {
    const last = lastIntent(invoice);
    if (last?.status === 'requires_payment_method' || last?.status === 'requires_action') {
      last.paymentMethod = methodId;
      return last;
    }
    const intentId = id('pi');
    const intent: Intent = {
      id: intentId,
      clientSecret: `${intentId}_secret_${id('s').slice(-12)}`,
      amount,
      currency: invoice.currency,
      customer: invoice.customer,
      paymentMethod: methodId,
      invoice: invoice.id,
      created: nowOf(invoice.customer),
      status: 'requires_payment_method',
      charge: null,
      lastError: null,
    };
    intents.set(intent.id, intent);
    invoice.intents.push(intent.id);
    return intent;
  }

  /** Why a payment with `method` is refused now; null when nothing stands in its way. */
  function refusal(method: PaymentMethod, now: number): PaymentError | null {
    if (method.mandate !== null && mandates.get(method.mandate)?.status !== 'active') {
      return { code: 'payment_intent_mandate_invalid', declineCode: null };
    }
    if (method.declinesFrom !== null && method.declinesFrom <= now) {
      return method.type === 'twint'
        ? { code: 'payment_method_provider_decline', declineCode: null }
        : { code: 'card_declined', declineCode: 'insufficient_funds' };
    }
    return null;
  }

  /** After a failed attempt of a renewal: the next retry, or none after the last. */
  function scheduleRetry(invoice: Invoice, now: number): void {
    if (invoice.purpose.kind !== 'cycle') return;
    invoice.firstFailure ??= now;
    const days = RETRY_DAYS[invoice.attemptCount - 1];
    invoice.nextAttempt = days === undefined ? null : invoice.firstFailure + days * DAY;
  }

  /**
   * Collects an invoice from a payment method. In the checkout the fan is
   * there: a card that asks for 3-D Secure has had it. Only the first
   * attempt and Stripe's own retries count, as at Stripe.
   */
  function collect(invoice: Invoice, methodId: string | null, way: Way = 'automatic'): void {
    const amount = totalOf(invoice);
    if (amount <= 0) {
      invoice.status = 'paid';
      settled(invoice);
      return;
    }
    const intent = intentFor(invoice, amount, methodId);
    const method = methodId === null ? undefined : methods.get(methodId);
    if (method === undefined || method.customer !== invoice.customer) return;
    const now = nowOf(invoice.customer);
    const first = invoice.attemptCount === 0;
    if (first || way === 'automatic') invoice.attemptCount += 1;
    const refused = refusal(method, now);
    if (refused !== null) {
      intent.status = 'requires_payment_method';
      intent.lastError = refused;
    } else if (method.authenticate && way !== 'checkout') {
      intent.status = 'requires_action';
    } else {
      succeed(intent, method);
      invoice.status = 'paid';
      invoice.nextAttempt = null;
      settled(invoice);
      return;
    }
    if (first || way === 'automatic') scheduleRetry(invoice, now);
  }

  /** What a paid invoice does to its subscription. */
  function settled(invoice: Invoice): void {
    const subscription = subscriptions.get(invoice.subscription);
    if (subscription === undefined) return;
    const { purpose } = invoice;
    switch (purpose.kind) {
      case 'start':
      case 'cycle':
        if (subscription.status === 'past_due' || subscription.status === 'trialing') {
          subscription.status = 'active';
          subscriptionEvent(subscription, 'updated');
        } else if (subscription.status === 'incomplete') {
          // A trial's first invoice is over nothing: the trial starts with it.
          subscription.status = subscription.trialEnd === null ? 'active' : 'trialing';
        }
        return;
      case 'trial':
        return;
      case 'resume': {
        const pause = activeSchedule(subscription)?.pause ?? null;
        subscription.status = 'active';
        subscription.periodStart = purpose.start;
        subscription.periodEnd = purpose.end;
        if (pause !== null) {
          pause.resumeAt = purpose.start;
          pause.resumeStatus = 'succeeded';
        }
        subscriptionEvent(subscription, 'resumed');
        tidySchedule(subscription, purpose.start);
        return;
      }
      case 'change': {
        // The same rhythm keeps the period; a new rhythm starts a new one.
        subscription.price = purpose.price;
        subscription.periodStart = purpose.start;
        subscription.periodEnd = purpose.end;
        subscription.pending = null;
        subscriptionEvent(subscription, 'updated');
        return;
      }
    }
  }

  /** A schedule ends once its phases are over and its pause has resumed. */
  function tidySchedule(subscription: Subscription, at: number): void {
    const schedule = activeSchedule(subscription);
    if (schedule === null) return;
    const phasesOver = schedule.phases.every((phase) => phase.end <= at);
    const pauseOver = schedule.pause === null || schedule.pause.resumeStatus === 'succeeded';
    if (phasesOver && pauseOver) {
      schedule.status = schedule.endBehavior === 'release' ? 'released' : 'completed';
      subscription.schedule = null;
    }
  }

  // ── Time passing ────────────────────────────────────────────────────

  function startPause(subscription: Subscription, pause: Pause): void {
    subscription.status = 'paused';
    pause.pauseStatus = 'succeeded';
    subscriptionEvent(subscription, 'paused');
  }

  function resume(subscription: Subscription, at: number): void {
    const price = priceOf(subscription.price);
    const end = endOf(at, price.interval);
    const invoice = bill(
      subscription,
      [{ amount: price.amount, start: at, end, price: price.id, proration: false }],
      'subscription_cycle',
      { kind: 'resume', start: at, end },
      discountOn(subscription, price.amount, at),
    );
    const pause = activeSchedule(subscription)?.pause ?? null;
    if (pause !== null) pause.resumeStatus = 'pending';
    collect(invoice, subscription.paymentMethod);
    invoiceEvent(invoice);
  }

  function renew(subscription: Subscription, at: number): void {
    const schedule = activeSchedule(subscription);
    const phase = schedule?.phases.find((entry) => entry.start === at);
    const price = priceOf(phase?.price ?? subscription.price);
    const end = endOf(at, price.interval);
    if (subscription.discount !== null && discountOver(subscription.discount, at)) {
      subscription.discount = null;
    }
    subscription.price = price.id;
    subscription.periodStart = at;
    subscription.periodEnd = end;
    const invoice = bill(
      subscription,
      [{ amount: price.amount, start: at, end, price: price.id, proration: false }],
      'subscription_cycle',
      { kind: 'cycle' },
      discountOn(subscription, price.amount, at),
    );
    collect(invoice, subscription.paymentMethod);
    if (invoice.status !== 'paid') subscription.status = 'past_due';
    invoiceEvent(invoice);
    subscriptionEvent(subscription, 'updated');
    tidySchedule(subscription, at);
  }

  /**
   * Stripe's retry of a failed renewal, with the subscription's payment
   * method of now. After the last failed retry the subscription ends (F-66,
   * point 1); its invoice stays open, as Stripe leaves it.
   */
  function retry(subscription: Subscription, invoice: Invoice, at: number): void {
    invoice.nextAttempt = null;
    collect(invoice, subscription.paymentMethod);
    invoiceEvent(invoice);
    if (invoice.status === 'open' && invoice.nextAttempt === null) end(subscription, at);
  }

  function end(subscription: Subscription, at: number): void {
    subscription.status = 'canceled';
    subscription.endedAt = at;
    subscription.pending = null;
    const schedule = activeSchedule(subscription);
    if (schedule !== null) schedule.status = 'canceled';
    subscriptionEvent(subscription, 'deleted');
  }

  interface Due {
    readonly at: number;
    readonly rank: number;
    readonly run: () => void;
  }

  function nextDue(customerId: string, now: number): Due | null {
    const due: Due[] = [];
    for (const subscription of subscriptions.values()) {
      if (subscription.customer !== customerId) continue;
      const pause = activeSchedule(subscription)?.pause ?? null;
      if (
        subscription.status === 'active' ||
        subscription.status === 'trialing' ||
        subscription.status === 'past_due'
      ) {
        const { cancelAt, periodEnd } = subscription;
        if (cancelAt !== null && cancelAt <= now) {
          due.push({ at: cancelAt, rank: 0, run: () => end(subscription, cancelAt) });
        }
        if (pause?.pauseStatus === 'scheduled' && pause.pauseAt <= now) {
          due.push({ at: pause.pauseAt, rank: 1, run: () => startPause(subscription, pause) });
        }
        if (periodEnd <= now) {
          due.push({ at: periodEnd, rank: 2, run: () => renew(subscription, periodEnd) });
        }
      }
      if (subscription.status === 'past_due') {
        for (const invoice of invoices.values()) {
          const at = invoice.nextAttempt;
          if (invoice.subscription !== subscription.id || invoice.status !== 'open') continue;
          if (at === null || at > now) continue;
          due.push({ at, rank: 2, run: () => retry(subscription, invoice, at) });
        }
      }
      if (
        subscription.status === 'paused' &&
        pause?.resumeStatus === 'scheduled' &&
        pause.resumeAt <= now
      ) {
        due.push({ at: pause.resumeAt, rank: 1, run: () => resume(subscription, pause.resumeAt) });
      }
      const pending = subscription.pending;
      if (pending !== null && pending.expiresAt <= now) {
        due.push({
          at: pending.expiresAt,
          rank: 3,
          run: () => {
            subscription.pending = null;
            subscriptionEvent(subscription, 'updated');
          },
        });
      }
    }
    due.sort((a, b) => a.at - b.at || a.rank - b.rank);
    return due[0] ?? null;
  }

  /** Moves a customer's clock to `to` and lets what falls due on the way happen. */
  function advance(customer: Customer, to: number): void {
    if (to > nowOf(customer.id)) customer.ahead = to - realNow();
    for (let round = 0; round < 100; round += 1) {
      const due = nextDue(customer.id, nowOf(customer.id));
      if (due === null) return;
      due.run();
    }
    throw new Error('The clock does not settle');
  }

  // ── Shapes ──────────────────────────────────────────────────────────

  function priceJson(price: Price): Record<string, unknown> {
    return {
      id: price.id,
      object: 'price',
      active: true,
      currency: price.currency,
      unit_amount: price.amount,
      recurring: { interval: price.interval, interval_count: 1, usage_type: 'licensed' },
      type: 'recurring',
      tax_behavior: 'inclusive',
      product: price.product,
      metadata: price.metadata,
      created: price.created,
      livemode: false,
    };
  }

  function scheduleJson(schedule: Schedule): Record<string, unknown> {
    const now = nowOf(schedule.customer);
    const current =
      schedule.status === 'active'
        ? schedule.phases.find((phase) => phase.start <= now && now < phase.end)
        : undefined;
    const pause = schedule.pause;
    return {
      id: schedule.id,
      object: 'subscription_schedule',
      status: schedule.status,
      subscription: schedule.subscription,
      customer: schedule.customer,
      created: schedule.created,
      end_behavior: schedule.endBehavior,
      livemode: false,
      current_phase:
        current === undefined ? null : { start_date: current.start, end_date: current.end },
      phases: schedule.phases.map((phase) => ({
        start_date: phase.start,
        end_date: phase.end,
        items: [{ price: phase.price, quantity: 1 }],
        discounts: phase.discounts.map((discount) => ({ ...discount, promotion_code: null })),
        proration_behavior: 'create_prorations',
      })),
      pause_schedules:
        pause === null
          ? []
          : [
              {
                key: pause.key,
                pause: {
                  pause_at: pause.pauseAt,
                  settings: null,
                  status: { type: pause.pauseStatus },
                },
                resume: {
                  resume_at: pause.resumeAt,
                  settings: {
                    billing_cycle_anchor: 'resume_at',
                    payment_behavior: 'resume_on_payment_success',
                  },
                  status: { type: pause.resumeStatus },
                },
              },
            ],
    };
  }

  function discountJson(discount: Discount, subscription: Subscription): Record<string, unknown> {
    return {
      id: discount.id,
      object: 'discount',
      source: { type: 'coupon', coupon: discount.coupon },
      start: discount.start,
      end: discount.end,
      subscription: subscription.id,
      customer: subscription.customer,
    };
  }

  function subscriptionJson(
    subscription: Subscription,
    expand: ReadonlySet<string>,
  ): Record<string, unknown> {
    const schedule = subscription.schedule === null ? null : schedules.get(subscription.schedule);
    const pending = subscription.pending;
    return {
      id: subscription.id,
      object: 'subscription',
      status: subscription.status,
      customer: subscription.customer,
      metadata: subscription.metadata,
      currency: priceOf(subscription.price).currency,
      created: subscription.created,
      livemode: false,
      billing_mode: { type: 'flexible' },
      items: {
        object: 'list',
        data: [
          {
            id: subscription.itemId,
            object: 'subscription_item',
            quantity: 1,
            current_period_start: subscription.periodStart,
            current_period_end: subscription.periodEnd,
            price: priceJson(priceOf(subscription.price)),
          },
        ],
        has_more: false,
        url: `/v1/subscription_items?subscription=${subscription.id}`,
      },
      cancel_at: subscription.cancelAt,
      cancel_at_period_end: false,
      ended_at: subscription.endedAt,
      trial_end: subscription.trialEnd,
      default_payment_method: subscription.paymentMethod,
      pending_update:
        pending === null
          ? null
          : {
              expires_at: pending.expiresAt,
              billing_cycle_anchor: null,
              trial_end: null,
              trial_from_plan: null,
              subscription_items: [
                {
                  id: subscription.itemId,
                  object: 'subscription_item',
                  quantity: 1,
                  price: priceJson(priceOf(pending.price)),
                },
              ],
            },
      discounts:
        subscription.discount === null
          ? []
          : [
              expand.has('discounts')
                ? discountJson(subscription.discount, subscription)
                : subscription.discount.id,
            ],
      latest_invoice: subscription.latestInvoice,
      schedule:
        schedule === undefined || schedule === null
          ? null
          : expand.has('schedule')
            ? scheduleJson(schedule)
            : schedule.id,
    };
  }

  function chargeJson(intent: Intent, charge: Charge): Record<string, unknown> {
    return {
      id: charge.id,
      object: 'charge',
      amount: intent.amount,
      currency: intent.currency,
      created: charge.created,
      status: 'succeeded',
      paid: true,
      payment_intent: intent.id,
      payment_method: charge.paymentMethod,
      payment_method_details:
        charge.type === 'twint'
          ? { type: 'twint', twint: charge.mandate === null ? {} : { mandate: charge.mandate } }
          : { type: 'card', card: { brand: 'visa', last4: '4242' } },
      balance_transaction: {
        id: id('txn'),
        object: 'balance_transaction',
        amount: intent.amount,
        currency: intent.currency,
        exchange_rate: null,
        fee: charge.fee,
        net: intent.amount - charge.fee,
      },
    };
  }

  function intentJson(intent: Intent, expand: ReadonlySet<string>): Record<string, unknown> {
    const charge = intent.charge;
    return {
      id: intent.id,
      object: 'payment_intent',
      amount: intent.amount,
      currency: intent.currency,
      status: intent.status,
      client_secret: intent.clientSecret,
      customer: intent.customer,
      payment_method: intent.paymentMethod,
      created: intent.created,
      livemode: false,
      next_action:
        intent.status === 'requires_action' ? { type: 'use_stripe_sdk', use_stripe_sdk: {} } : null,
      last_payment_error:
        intent.lastError === null
          ? null
          : {
              type: intent.lastError.declineCode === null ? 'invalid_request_error' : 'card_error',
              code: intent.lastError.code,
              decline_code: intent.lastError.declineCode,
              message: 'The stand-in refused the payment',
            },
      latest_charge:
        charge === null
          ? null
          : expand.has('latest_charge.balance_transaction') || expand.has('latest_charge')
            ? chargeJson(intent, charge)
            : charge.id,
    };
  }

  function invoiceJson(invoice: Invoice, expand: ReadonlySet<string>): Record<string, unknown> {
    const total = totalOf(invoice);
    const latest = lastIntent(invoice);
    const subscription = subscriptions.get(invoice.subscription);
    return {
      id: invoice.id,
      object: 'invoice',
      status: invoice.status,
      billing_reason: invoice.billingReason,
      number: invoice.number,
      currency: invoice.currency,
      customer: invoice.customer,
      created: invoice.created,
      livemode: false,
      subtotal: total + invoice.discount,
      total,
      amount_due: total,
      amount_paid: invoice.status === 'paid' ? total : 0,
      amount_remaining: invoice.status === 'open' ? total : 0,
      attempt_count: invoice.attemptCount,
      attempted: invoice.attemptCount > 0,
      next_payment_attempt: invoice.status === 'open' ? invoice.nextAttempt : null,
      total_taxes: [],
      parent: {
        type: 'subscription_details',
        quote_details: null,
        subscription_details: { subscription: invoice.subscription, metadata: invoice.metadata },
      },
      lines: {
        object: 'list',
        data: invoice.lines.map((line, index) => ({
          id: `il_${invoice.id}_${String(index)}`,
          object: 'line_item',
          amount: line.amount,
          currency: invoice.currency,
          period: { start: line.start, end: line.end },
          parent: {
            type: 'subscription_item_details',
            subscription_item_details: {
              proration: line.proration,
              subscription: invoice.subscription,
              subscription_item: subscription?.itemId ?? null,
            },
          },
          pricing: {
            type: 'price_details',
            price_details: { price: line.price, product: priceOf(line.price).product },
          },
        })),
        has_more: false,
        url: `/v1/invoices/${invoice.id}/lines`,
      },
      ...(expand.has('confirmation_secret')
        ? {
            confirmation_secret:
              invoice.status === 'open' && latest !== undefined
                ? { client_secret: latest.clientSecret, type: 'payment_intent' }
                : null,
          }
        : {}),
      ...(expand.has('payments')
        ? {
            payments: {
              object: 'list',
              data: invoice.intents.flatMap((intentId) => {
                const intent = intents.get(intentId);
                if (intent === undefined) return [];
                return [
                  {
                    id: `inpay_${intent.id}`,
                    object: 'invoice_payment',
                    created: intent.created,
                    status:
                      intent.status === 'succeeded'
                        ? 'paid'
                        : intent.status === 'canceled'
                          ? 'canceled'
                          : 'open',
                    payment: { type: 'payment_intent', payment_intent: intent.id },
                  },
                ];
              }),
              has_more: false,
              url: '/v1/invoice_payments',
            },
          }
        : {}),
    };
  }

  // ── Making things ───────────────────────────────────────────────────

  function newMethod(customer: string, type: Method, authenticate: boolean): PaymentMethod {
    const methodId = id('pm');
    let mandate: string | null = null;
    if (type === 'twint') {
      mandate = id('mandate');
      mandates.set(mandate, { id: mandate, paymentMethod: methodId, status: 'active' });
    }
    const method: PaymentMethod = {
      id: methodId,
      customer,
      type,
      mandate,
      authenticate,
      declinesFrom: null,
    };
    methods.set(method.id, method);
    return method;
  }

  function newSubscription(input: {
    customer: string;
    price: Price;
    metadata: Record<string, string>;
    paymentMethod: string | null;
    coupon: Coupon | null;
    /** A trial's free days (F-92, point 3): its first invoice is over nothing. */
    trialDays: number | null;
  }): { subscription: Subscription; invoice: Invoice } {
    const now = nowOf(input.customer);
    const trialEnd = input.trialDays === null ? null : now + input.trialDays * DAY;
    const subscription: Subscription = {
      id: id('sub'),
      customer: input.customer,
      metadata: input.metadata,
      itemId: id('si'),
      created: now,
      status: 'incomplete',
      price: input.price.id,
      periodStart: now,
      periodEnd: trialEnd ?? endOf(now, input.price.interval),
      cancelAt: null,
      endedAt: null,
      trialEnd,
      paymentMethod: input.paymentMethod,
      pending: null,
      discount: input.coupon === null ? null : discountFrom(input.coupon, now),
      latestInvoice: null,
      schedule: null,
    };
    subscriptions.set(subscription.id, subscription);
    const invoice = bill(
      subscription,
      [
        {
          amount: trialEnd === null ? input.price.amount : 0,
          start: subscription.periodStart,
          end: subscription.periodEnd,
          price: input.price.id,
          proration: false,
        },
      ],
      'subscription_create',
      { kind: 'start' },
      trialEnd === null ? discountOn(subscription, input.price.amount, now) : 0,
    );
    return { subscription, invoice };
  }

  /**
   * A fan pays a checkout in subscription mode: the payment method (with a
   * mandate for TWINT), the subscription and its paid first invoice.
   */
  function subscribeInCheckout(input: {
    customer: string;
    price: string;
    metadata: Record<string, string>;
    method: Method;
    authenticate: boolean;
    /** A promo code's coupon (F-92), as the checkout was opened with it. */
    coupon: string | null;
    /** A trial code's free days (F-92, point 3). */
    trialDays: number | null;
  }): string {
    const method = newMethod(input.customer, input.method, input.authenticate);
    const { subscription, invoice } = newSubscription({
      customer: input.customer,
      price: priceOf(input.price),
      metadata: input.metadata,
      paymentMethod: method.id,
      coupon: input.coupon === null ? null : (coupons.get(input.coupon) ?? null),
      trialDays: input.trialDays,
    });
    collect(invoice, method.id, 'checkout');
    subscriptionEvent(subscription, 'created');
    invoiceEvent(invoice);
    return subscription.id;
  }

  // ── API calls ───────────────────────────────────────────────────────

  function createCustomer(call: Call): Reply {
    const form = nestedForm(call.form);
    const email = text(form, 'email') ?? '';
    const now = realNow();
    // A month back on the calendar, so a month's period ends at real now.
    const ahead = behind.delete(email) ? endOf(now, 'month', -1) - now : 0;
    const customer: Customer = {
      id: id('cus'),
      email,
      created: now + ahead,
      metadata: stringsOf(form.metadata),
      locales: entries(form.preferred_locales).filter((value) => typeof value === 'string'),
      ahead,
    };
    customers.set(customer.id, customer);
    return {
      status: 200,
      body: {
        id: customer.id,
        object: 'customer',
        email: customer.email,
        metadata: customer.metadata,
        preferred_locales: customer.locales,
        created: customer.created,
        livemode: false,
      },
    };
  }

  function createPrice(call: Call): Reply {
    const form = nestedForm(call.form);
    const amount = Number(text(form, 'unit_amount'));
    const currency = text(form, 'currency');
    const interval = intervalOf(text(form, 'recurring', 'interval'));
    if (!Number.isSafeInteger(amount) || amount <= 0 || currency === undefined) {
      return invalid('A price needs a whole amount and a currency');
    }
    if (interval === null) return invalid('The stand-in knows prices by month or year only');
    if (text(form, 'product_data', 'name') === undefined) return invalid('A product is needed');
    const price: Price = {
      id: id('price'),
      product: id('prod'),
      currency: currency.toLowerCase(),
      amount,
      interval,
      metadata: stringsOf(form.metadata),
      created: realNow(),
    };
    prices.set(price.id, price);
    return { status: 200, body: priceJson(price) };
  }

  function createSubscription(call: Call): Reply {
    const form = nestedForm(call.form);
    const customer = customers.get(text(form, 'customer') ?? '');
    if (customer === undefined) return missing('customer');
    const price = prices.get(text(form, 'items', '0', 'price') ?? '');
    if (price === undefined) return missing('price');
    const methodId = text(form, 'default_payment_method') ?? null;
    const method = methodId === null ? undefined : methods.get(methodId);
    if (methodId !== null && method?.customer !== customer.id) {
      return invalid('The payment method does not belong to the customer');
    }
    if (text(form, 'payment_behavior') !== 'allow_incomplete') {
      return invalid('The stand-in creates subscriptions with allow_incomplete only');
    }
    const couponId = text(form, 'discounts', '0', 'coupon');
    const coupon = couponId === undefined ? null : (coupons.get(couponId) ?? null);
    if (couponId !== undefined && coupon === null) return missing('coupon');
    const trial = text(form, 'trial_period_days');
    const trialDays = trial === undefined ? null : Number(trial);
    if (trialDays !== null && (!Number.isSafeInteger(trialDays) || trialDays < 1)) {
      return invalid('Invalid trial_period_days');
    }
    if (
      trialDays !== null &&
      text(form, 'trial_settings', 'end_behavior', 'missing_payment_method') !== 'cancel'
    ) {
      return invalid('A trial ends without a method by canceling');
    }
    const { subscription, invoice } = newSubscription({
      customer: customer.id,
      price,
      metadata: stringsOf(form.metadata),
      paymentMethod: methodId,
      coupon,
      trialDays,
    });
    collect(invoice, methodId);
    subscriptionEvent(subscription, 'created');
    invoiceEvent(invoice);
    return { status: 200, body: subscriptionJson(subscription, expandsOf(call)) };
  }

  /** A change of plan now: prorated in the current period, or a new period for a new rhythm. */
  function changeNow(subscription: Subscription, priceId: string, form: Field): Reply | null {
    const next = prices.get(priceId);
    if (next === undefined) return missing('price');
    const old = priceOf(subscription.price);
    if (next.currency !== old.currency) return invalid('A subscription keeps its currency');
    if (subscription.status !== 'active') return invalid('Only an active subscription changes');
    if (subscription.pending !== null) return invalid('A change waits for its payment already');
    if (text(form, 'payment_behavior') !== 'pending_if_incomplete') {
      return invalid('The stand-in changes plans with pending_if_incomplete only');
    }
    const now = nowOf(subscription.customer);
    const sameRhythm = old.interval === next.interval;
    const length = subscription.periodEnd - subscription.periodStart;
    const share = length > 0 ? Math.max(0, subscription.periodEnd - now) / length : 0;
    const end = sameRhythm ? subscription.periodEnd : endOf(now, next.interval);
    const lines: Line[] = [
      {
        amount: -Math.round(old.amount * share),
        start: now,
        end: subscription.periodEnd,
        price: old.id,
        proration: true,
      },
      {
        amount: sameRhythm ? Math.round(next.amount * share) : next.amount,
        start: now,
        end,
        price: next.id,
        proration: sameRhythm,
      },
    ];
    const start = sameRhythm ? subscription.periodStart : now;
    const invoice = bill(subscription, lines, 'subscription_update', {
      kind: 'change',
      price: next.id,
      start,
      end,
    });
    collect(invoice, subscription.paymentMethod);
    if (invoice.status !== 'paid') {
      subscription.pending = { price: next.id, expiresAt: now + 23 * 3600, invoice: invoice.id };
      subscriptionEvent(subscription, 'updated');
    }
    invoiceEvent(invoice);
    return null;
  }

  function updateSubscription(call: Call, subscription: Subscription): Reply {
    const form = nestedForm(call.form);
    const item = part(form, 'items', '0');
    if (item !== undefined) {
      if (text(item, 'id') !== subscription.itemId) return missing('subscription_item');
      const refused = changeNow(subscription, text(item, 'price') ?? '', form);
      if (refused !== null) return refused;
    }
    const trialEnd = text(form, 'trial_end');
    if (trialEnd !== undefined) {
      const refused = trialUntil(subscription, trialEnd, form);
      if (refused !== null) return refused;
    }
    const cancelAt = text(form, 'cancel_at');
    if (cancelAt !== undefined) {
      const at = Number(cancelAt);
      if (cancelAt !== '' && (!Number.isSafeInteger(at) || at <= nowOf(subscription.customer))) {
        return invalid('cancel_at must lie ahead');
      }
      subscription.cancelAt = cancelAt === '' ? null : at;
    }
    const coupon = text(form, 'discounts', '0', 'coupon');
    if (coupon !== undefined) {
      const found = coupons.get(coupon);
      if (found === undefined) return missing('coupon');
      subscription.discount = discountFrom(found, nowOf(subscription.customer));
    }
    const methodId = text(form, 'default_payment_method');
    if (methodId !== undefined) {
      if (methods.get(methodId)?.customer !== subscription.customer) {
        return invalid('The payment method does not belong to the customer');
      }
      subscription.paymentMethod = methodId;
    }
    if (item === undefined) subscriptionEvent(subscription, 'updated');
    return { status: 200, body: subscriptionJson(subscription, expandsOf(call)) };
  }

  /**
   * A trial on a running subscription, as Aera moves the next payment with
   * it (F-92, point 4): from now to the day, without prorations, opened with
   * a paid invoice of 0; the billing goes on from that day. The metadata of
   * the same call are merged in, as at Stripe.
   */
  function trialUntil(subscription: Subscription, value: string, form: Field): Reply | null {
    if (text(form, 'proration_behavior') !== 'none') {
      return invalid('The stand-in sets a trial without prorations only');
    }
    if (subscription.status !== 'active' && subscription.status !== 'trialing') {
      return invalid('Only a running subscription gets a trial');
    }
    const now = nowOf(subscription.customer);
    const until = Number(value);
    if (!Number.isSafeInteger(until) || until <= now) return invalid('trial_end must lie ahead');
    const metadata = part(form, 'metadata');
    if (metadata !== undefined && typeof metadata !== 'string') {
      for (const [key, entry] of Object.entries(metadata)) {
        if (typeof entry === 'string') subscription.metadata[key] = entry;
      }
    }
    subscription.trialEnd = until;
    subscription.status = 'trialing';
    subscription.periodStart = now;
    subscription.periodEnd = until;
    const invoice = bill(
      subscription,
      [{ amount: 0, start: now, end: until, price: subscription.price, proration: false }],
      'subscription_update',
      { kind: 'trial' },
    );
    collect(invoice, subscription.paymentMethod);
    invoiceEvent(invoice);
    return null;
  }

  function cancelSubscription(call: Call, subscription: Subscription): Reply {
    if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired') {
      return invalid('The subscription has ended already');
    }
    end(subscription, nowOf(subscription.customer));
    return { status: 200, body: subscriptionJson(subscription, expandsOf(call)) };
  }

  function resumeSubscription(call: Call, subscription: Subscription): Reply {
    if (subscription.status !== 'paused') return invalid('Only a paused subscription resumes');
    resume(subscription, nowOf(subscription.customer));
    return { status: 200, body: subscriptionJson(subscription, expandsOf(call)) };
  }

  /** A pause schedule as the adapter sends it: at a time, back after whole months. */
  function pauseOf(entry: Field, now: number): Pause | Reply {
    const pauseAt = Number(text(entry, 'pause', 'pause_at', 'timestamp'));
    if (
      text(entry, 'pause', 'pause_at', 'type') !== 'timestamp' ||
      !Number.isSafeInteger(pauseAt)
    ) {
      return invalid('The stand-in pauses at a timestamp only');
    }
    if (pauseAt < now) return invalid('A pause cannot begin in the past');
    const resumeAt = part(entry, 'resume', 'resume_at');
    const count = Number(text(resumeAt, 'duration', 'interval_count'));
    if (
      text(resumeAt, 'type') !== 'duration' ||
      text(resumeAt, 'duration', 'interval') !== 'month' ||
      !Number.isSafeInteger(count) ||
      count < 1
    ) {
      return invalid('The stand-in resumes after whole months only');
    }
    if (text(entry, 'resume', 'settings', 'payment_behavior') !== 'resume_on_payment_success') {
      return invalid('The stand-in resumes on a successful payment only');
    }
    return {
      key: id('ps'),
      pauseAt,
      pauseStatus: 'scheduled',
      resumeAt: endOf(pauseAt, 'month', count),
      resumeStatus: 'scheduled',
    };
  }

  /** Applies pause_schedules from a form; a reply if it refuses them. */
  function applyPauses(schedule: Schedule, subscription: Subscription, form: Field): Reply | null {
    const field = typeof form === 'string' ? undefined : form.pause_schedules;
    if (field === undefined) return null;
    if (field === '') {
      schedule.pause = null;
      return null;
    }
    const [entry] = entries(field);
    if (entry === undefined) return invalid('An empty pause schedule');
    const key = text(entry, 'key');
    if (key !== undefined) {
      if (schedule.pause?.key !== key) return missing('pause schedule');
      if (text(entry, 'resume', 'resume_at', 'type') !== 'now') {
        return invalid('The stand-in changes a pause only to resume it now');
      }
      if (subscription.status !== 'paused') return invalid('The subscription is not paused');
      resume(subscription, nowOf(subscription.customer));
      return null;
    }
    if (subscription.status !== 'active') return invalid('Only an active subscription pauses');
    const pause = pauseOf(entry, nowOf(subscription.customer));
    if ('status' in pause) return pause;
    schedule.pause = pause;
    return null;
  }

  function createSchedule(call: Call): Reply {
    const form = nestedForm(call.form);
    const subscription = subscriptions.get(text(form, 'from_subscription') ?? '');
    if (subscription === undefined) return missing('subscription');
    if (activeSchedule(subscription) !== null) {
      return invalid('The subscription is managed by a subscription schedule already');
    }
    const schedule: Schedule = {
      id: id('sub_sched'),
      subscription: subscription.id,
      customer: subscription.customer,
      created: nowOf(subscription.customer),
      status: 'active',
      endBehavior: 'release',
      phases: [
        {
          start: subscription.periodStart,
          end: subscription.periodEnd,
          price: subscription.price,
          discounts:
            subscription.discount === null
              ? []
              : [{ coupon: null, discount: subscription.discount.id }],
        },
      ],
      pause: null,
    };
    const refused = applyPauses(schedule, subscription, form);
    if (refused !== null) return refused;
    schedules.set(schedule.id, schedule);
    subscription.schedule = schedule.id;
    subscriptionEvent(subscription, 'updated');
    return { status: 200, body: scheduleJson(schedule) };
  }

  function phasesOf(field: Field, now: number): Phase[] | Reply {
    const phases: Phase[] = [];
    for (const entry of entries(field)) {
      const price = text(entry, 'items', '0', 'price');
      if (price === undefined || !prices.has(price)) return missing('price');
      const previous = phases.at(-1);
      const start = Number(text(entry, 'start_date') ?? previous?.end ?? now);
      const endDate = text(entry, 'end_date');
      const interval = intervalOf(text(entry, 'duration', 'interval'));
      const count = Number(text(entry, 'duration', 'interval_count') ?? '1');
      const end =
        endDate !== undefined
          ? Number(endDate)
          : interval === null
            ? NaN
            : endOf(start, interval, count);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) {
        return invalid('A phase needs a start and an end or a duration');
      }
      if (previous !== undefined && start !== previous.end) {
        return invalid('Phases follow one another without a gap');
      }
      const discounts = entries(part(entry, 'discounts')).map((discount) => ({
        coupon: text(discount, 'coupon') ?? null,
        discount: text(discount, 'discount') ?? null,
      }));
      phases.push({ start, end, price, discounts });
    }
    return phases;
  }

  function updateSchedule(call: Call, schedule: Schedule): Reply {
    const subscription = subscriptions.get(schedule.subscription);
    if (subscription === undefined) return missing('subscription');
    if (schedule.status !== 'active') return invalid('The schedule is no longer active');
    const form = nestedForm(call.form);
    if (form.phases !== undefined) {
      const phases = phasesOf(form.phases, nowOf(subscription.customer));
      if ('status' in phases) return phases;
      schedule.phases = phases;
    }
    const endBehavior = text(form, 'end_behavior');
    if (endBehavior !== undefined) schedule.endBehavior = endBehavior;
    const refused = applyPauses(schedule, subscription, form);
    if (refused !== null) return refused;
    subscriptionEvent(subscription, 'updated');
    return { status: 200, body: scheduleJson(schedule) };
  }

  function releaseSchedule(schedule: Schedule): Reply {
    if (schedule.status !== 'active') return invalid('The schedule is no longer active');
    schedule.status = 'released';
    const subscription = subscriptions.get(schedule.subscription);
    if (subscription !== undefined) {
      subscription.schedule = null;
      subscriptionEvent(subscription, 'updated');
    }
    return { status: 200, body: scheduleJson(schedule) };
  }

  function cancelSchedule(schedule: Schedule): Reply {
    if (schedule.status !== 'active') return invalid('The schedule is no longer active');
    const subscription = subscriptions.get(schedule.subscription);
    if (subscription !== undefined) end(subscription, nowOf(subscription.customer));
    schedule.status = 'canceled';
    return { status: 200, body: scheduleJson(schedule) };
  }

  function createCoupon(call: Call): Reply {
    const form = nestedForm(call.form);
    const couponId = text(form, 'id') ?? id('coupon');
    if (coupons.has(couponId)) {
      return stripeError(
        400,
        'invalid_request_error',
        'Coupon already exists.',
        'resource_already_exists',
      );
    }
    const percentOff = Number(text(form, 'percent_off'));
    const duration = text(form, 'duration');
    const months = duration === 'forever' ? null : Number(text(form, 'duration_in_months'));
    if (
      (duration !== 'repeating' && duration !== 'forever') ||
      (months !== null && (!Number.isSafeInteger(months) || months < 1))
    ) {
      return invalid('The stand-in knows repeating and forever coupons only');
    }
    if (!Number.isSafeInteger(percentOff) || percentOff < 1 || percentOff > 100) {
      return invalid('percent_off must be 1 to 100');
    }
    const coupon: Coupon = { id: couponId, percentOff, months, created: realNow() };
    coupons.set(coupon.id, coupon);
    return {
      status: 200,
      body: {
        id: coupon.id,
        object: 'coupon',
        percent_off: percentOff,
        duration: months === null ? 'forever' : 'repeating',
        duration_in_months: months,
        valid: true,
        created: coupon.created,
        livemode: false,
      },
    };
  }

  /**
   * Pays an open invoice now (section 21): with the payment method given,
   * else the subscription's. A refusal and a payment that asks for 3-D
   * Secure answer 402 as at Stripe, and the invoice stays open.
   */
  function payInvoice(call: Call, invoice: Invoice): Reply {
    if (invoice.status === 'paid') {
      return stripeError(
        400,
        'invalid_request_error',
        'Invoice is already paid',
        'invoice_already_paid',
      );
    }
    if (invoice.status !== 'open') {
      return stripeError(
        400,
        'invalid_request_error',
        'You can only pay open invoices',
        'invoice_not_open',
      );
    }
    const form = nestedForm(call.form);
    const methodId =
      text(form, 'payment_method') ??
      subscriptions.get(invoice.subscription)?.paymentMethod ??
      null;
    const method = methodId === null ? undefined : methods.get(methodId);
    if (method === undefined || method.customer !== invoice.customer) {
      return invalid('The payment method does not belong to the customer');
    }
    const mandate = text(form, 'mandate');
    if (mandate !== undefined && mandate !== method.mandate) {
      return invalid('The mandate does not belong to the payment method');
    }
    collect(
      invoice,
      method.id,
      text(form, 'off_session') === 'true' ? 'off_session' : 'on_session',
    );
    invoiceEvent(invoice);
    // collect() changed the status the checks above narrowed.
    const status: Invoice['status'] = invoices.get(invoice.id)?.status ?? 'open';
    if (status === 'paid') return { status: 200, body: invoiceJson(invoice, expandsOf(call)) };
    const intent = lastIntent(invoice);
    if (intent?.status === 'requires_action') {
      return stripeError(
        402,
        'card_error',
        'The payment needs the customer to confirm it',
        'invoice_payment_intent_requires_action',
      );
    }
    const refused = intent?.lastError ?? { code: 'card_declined', declineCode: null };
    return {
      status: 402,
      body: {
        error: {
          type: 'card_error',
          message: 'The payment was refused',
          code: refused.code,
          ...(refused.declineCode === null ? {} : { decline_code: refused.declineCode }),
          payment_intent: intent === undefined ? null : intentJson(intent, new Set()),
        },
      },
    };
  }

  function voidInvoice(call: Call, invoice: Invoice): Reply {
    if (invoice.status !== 'open') return invalid('You can only void open invoices');
    invoice.status = 'void';
    for (const intentId of invoice.intents) {
      const intent = intents.get(intentId);
      if (intent !== undefined && intent.status !== 'succeeded') intent.status = 'canceled';
    }
    const subscription = subscriptions.get(invoice.subscription);
    invoiceEvent(invoice);
    if (subscription?.status === 'incomplete' && invoice.billingReason === 'subscription_create') {
      subscription.status = 'incomplete_expired';
      subscription.endedAt = nowOf(subscription.customer);
      subscriptionEvent(subscription, 'deleted');
    }
    return { status: 200, body: invoiceJson(invoice, expandsOf(call)) };
  }

  function mandateJson(mandate: Mandate): Record<string, unknown> {
    return {
      id: mandate.id,
      object: 'mandate',
      status: mandate.status,
      type: 'multi_use',
      payment_method: mandate.paymentMethod,
      payment_method_details: { type: 'twint', twint: {} },
      livemode: false,
    };
  }

  /** The calls of Stripe Billing; null for a call that is not one of them. */
  function answer(call: Call): Reply | null {
    const { method, path } = call;
    const at = (pattern: RegExp) => pattern.exec(path)?.[1] ?? null;
    if (method === 'POST' && path === '/v1/customers') return createCustomer(call);
    if (method === 'POST' && path === '/v1/prices') return createPrice(call);
    if (method === 'POST' && path === '/v1/coupons') return createCoupon(call);
    if (method === 'POST' && path === '/v1/subscriptions') return createSubscription(call);
    if (method === 'POST' && path === '/v1/subscription_schedules') return createSchedule(call);

    const subscriptionId = at(/^\/v1\/subscriptions\/([^/]+)(?:\/resume)?$/);
    if (subscriptionId !== null) {
      const subscription = subscriptions.get(subscriptionId);
      if (subscription === undefined) return missing('subscription');
      if (path.endsWith('/resume')) {
        return method === 'POST' ? resumeSubscription(call, subscription) : null;
      }
      if (method === 'GET') {
        return { status: 200, body: subscriptionJson(subscription, expandsOf(call)) };
      }
      if (method === 'POST') return updateSubscription(call, subscription);
      if (method === 'DELETE') return cancelSubscription(call, subscription);
      return null;
    }

    const scheduleId = at(/^\/v1\/subscription_schedules\/([^/]+)(?:\/release|\/cancel)?$/);
    if (scheduleId !== null) {
      const schedule = schedules.get(scheduleId);
      if (schedule === undefined) return missing('subscription_schedule');
      if (method === 'GET') return { status: 200, body: scheduleJson(schedule) };
      if (method !== 'POST') return null;
      if (path.endsWith('/release')) return releaseSchedule(schedule);
      if (path.endsWith('/cancel')) return cancelSchedule(schedule);
      return updateSchedule(call, schedule);
    }

    const invoiceId = at(/^\/v1\/invoices\/([^/]+)(?:\/void|\/pay)?$/);
    if (invoiceId !== null) {
      const invoice = invoices.get(invoiceId);
      if (invoice === undefined) return missing('invoice');
      if (method === 'POST' && path.endsWith('/void')) return voidInvoice(call, invoice);
      if (method === 'POST' && path.endsWith('/pay')) return payInvoice(call, invoice);
      if (method === 'GET') return { status: 200, body: invoiceJson(invoice, expandsOf(call)) };
      return null;
    }

    const intentId = at(/^\/v1\/payment_intents\/([^/]+)$/);
    if (intentId !== null && method === 'GET') {
      const intent = intents.get(intentId);
      return intent === undefined
        ? missing('payment_intent')
        : { status: 200, body: intentJson(intent, expandsOf(call)) };
    }

    const mandateId = at(/^\/v1\/mandates\/([^/]+)$/);
    if (mandateId !== null && method === 'GET') {
      const mandate = mandates.get(mandateId);
      return mandate === undefined
        ? missing('mandate')
        : { status: 200, body: mandateJson(mandate) };
    }
    return null;
  }

  // ── For the tests and the stand-in's Stripe.js ──────────────────────

  function ofMembership(membershipId: string | null): Subscription | undefined {
    if (membershipId === null) return undefined;
    return [...subscriptions.values()].find(
      (subscription) => subscription.metadata.aera_subscription_id === membershipId,
    );
  }

  function stateOf(subscription: Subscription): Record<string, unknown> {
    const price = priceOf(subscription.price);
    const method =
      subscription.paymentMethod === null ? undefined : methods.get(subscription.paymentMethod);
    const pause = activeSchedule(subscription)?.pause ?? null;
    const coupon =
      subscription.discount === null ? undefined : coupons.get(subscription.discount.coupon);
    const iso = (at: number | null) => (at === null ? null : new Date(at * 1000).toISOString());
    return {
      id: subscription.id,
      status: subscription.status,
      amount: price.amount,
      currency: price.currency.toUpperCase(),
      interval: price.interval,
      periodStart: iso(subscription.periodStart),
      periodEnd: iso(subscription.periodEnd),
      cancelAt: iso(subscription.cancelAt),
      clock: iso(nowOf(subscription.customer)),
      method: method?.type ?? null,
      methodId: subscription.paymentMethod,
      declining: method?.declinesFrom !== null && method?.declinesFrom !== undefined,
      mandate:
        method?.mandate === null || method?.mandate === undefined
          ? null
          : { id: method.mandate, status: mandates.get(method.mandate)?.status ?? null },
      pause:
        pause === null
          ? null
          : {
              pausesAt: iso(pause.pauseAt),
              pauseStatus: pause.pauseStatus,
              resumesAt: iso(pause.resumeAt),
              resumeStatus: pause.resumeStatus,
            },
      pending: subscription.pending !== null,
      discount:
        subscription.discount === null || coupon === undefined
          ? null
          : {
              percentOff: coupon.percentOff,
              until: subscription.discount.end === null ? null : iso(subscription.discount.end),
            },
      invoices: [...invoices.values()]
        .filter((invoice) => invoice.subscription === subscription.id)
        .map((invoice) => ({
          id: invoice.id,
          status: invoice.status,
          billingReason: invoice.billingReason,
          total: totalOf(invoice),
          periodStart: iso(Math.min(...invoice.lines.map((line) => line.start))),
          attemptCount: invoice.attemptCount,
          nextAttempt: iso(invoice.status === 'open' ? invoice.nextAttempt : null),
        })),
    };
  }

  /** The 3-D Secure step of a payment, as Stripe.js runs it in the browser. */
  function confirm(intent: Intent, pass: boolean): void {
    if (intent.status !== 'requires_action') return;
    const method = intent.paymentMethod === null ? undefined : methods.get(intent.paymentMethod);
    const invoice = invoices.get(intent.invoice);
    if (!pass || method === undefined || invoice === undefined || invoice.status !== 'open') {
      intent.status = 'requires_payment_method';
      intent.lastError = { code: 'payment_intent_authentication_failure', declineCode: null };
      if (invoice !== undefined) invoiceEvent(invoice);
      return;
    }
    succeed(intent, method);
    invoice.status = 'paid';
    invoice.nextAttempt = null;
    settled(invoice);
    invoiceEvent(invoice);
  }

  /**
   * - POST clock {membership, to}: moves the clock of the membership's
   *   customer to 'period_end', 'resume', 'next_attempt' (the next retry of
   *   an open invoice; each a minute after) or a time in seconds, and sends
   *   what happened on the way.
   * - POST decline {membership}: the membership's payment method of now
   *   refuses every payment from the customer's now on.
   * - POST behind {email}: the next customer created with this e-mail
   *   starts its clock a month behind real time.
   * - GET state?membership=…: what the stand-in knows of the membership.
   * - GET intent?secret=…, POST intent/confirm {clientSecret, pass}: for
   *   the stand-in's Stripe.js (retrievePaymentIntent, handleNextAction).
   */
  async function testRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    const body = await readBody(request);
    const action = url.pathname.slice('/e2e/billing/'.length);
    const input = (body === '' ? {} : JSON.parse(body)) as {
      membership?: string;
      email?: string;
      to?: string | number;
      clientSecret?: string;
      pass?: boolean;
    };
    if (request.method === 'GET' && action === 'state') {
      const subscription = ofMembership(url.searchParams.get('membership'));
      if (subscription === undefined) {
        json(response, 404, { error: 'No such membership' });
        return;
      }
      json(response, 200, stateOf(subscription));
      return;
    }
    if (request.method === 'GET' && action === 'intent') {
      const secret = url.searchParams.get('secret');
      const intent = [...intents.values()].find((entry) => entry.clientSecret === secret);
      if (intent === undefined) {
        json(response, 404, {
          error: { type: 'invalid_request_error', message: 'No such intent' },
        });
        return;
      }
      json(response, 200, {
        paymentIntent: { ...intentJson(intent, new Set()), latest_charge: null },
      });
      return;
    }
    if (request.method !== 'POST') {
      json(response, 405, { error: 'POST only' });
      return;
    }
    if (action === 'clock') {
      const subscription = ofMembership(input.membership ?? null);
      const customer =
        subscription === undefined ? undefined : customers.get(subscription.customer);
      if (subscription === undefined || customer === undefined) {
        json(response, 404, { error: 'No such membership' });
        return;
      }
      const pause = activeSchedule(subscription)?.pause ?? null;
      const retryAt = [...invoices.values()]
        .filter((invoice) => invoice.subscription === subscription.id && invoice.status === 'open')
        .map((invoice) => invoice.nextAttempt)
        .filter((at): at is number => at !== null)
        .sort((a, b) => a - b)[0];
      const to =
        input.to === 'period_end'
          ? subscription.periodEnd + 60
          : input.to === 'resume' && pause !== null
            ? pause.resumeAt + 60
            : input.to === 'next_attempt' && retryAt !== undefined
              ? retryAt + 60
              : typeof input.to === 'number'
                ? input.to
                : null;
      if (to === null) {
        json(response, 400, {
          error: 'to: period_end, resume, next_attempt (when one is due) or a time in seconds',
        });
        return;
      }
      advance(customer, to);
      await outbox.flush();
      json(response, 200, stateOf(subscription));
      return;
    }
    if (action === 'behind') {
      if (typeof input.email !== 'string' || input.email === '') {
        json(response, 400, { error: 'email is required' });
        return;
      }
      behind.add(input.email);
      json(response, 200, { email: input.email });
      return;
    }
    if (action === 'decline') {
      const subscription = ofMembership(input.membership ?? null);
      const method =
        subscription?.paymentMethod === null || subscription === undefined
          ? undefined
          : methods.get(subscription.paymentMethod);
      if (subscription === undefined || method === undefined) {
        json(response, 404, { error: 'No such membership or no payment method' });
        return;
      }
      method.declinesFrom = nowOf(subscription.customer);
      json(response, 200, stateOf(subscription));
      return;
    }
    if (action === 'intent/confirm') {
      const intent = [...intents.values()].find(
        (entry) => entry.clientSecret === input.clientSecret,
      );
      if (intent === undefined) {
        json(response, 404, {
          error: { type: 'invalid_request_error', message: 'No such intent' },
        });
        return;
      }
      confirm(intent, input.pass !== false);
      await outbox.flush();
      json(response, 200, {
        paymentIntent: { ...intentJson(intent, new Set()), latest_charge: null },
      });
      return;
    }
    json(response, 404, { error: `Unknown action ${action}` });
  }

  return {
    answer,
    testRoute,
    subscribeInCheckout,
    /**
     * A checkout in setup mode saves a payment method for the customer (with
     * a mandate for TWINT); Aera then moves the subscription to it.
     */
    saveMethod: (customer: string, type: Method, authenticate: boolean) => {
      const method = newMethod(customer, type, authenticate);
      return { id: method.id, mandate: method.mandate };
    },
    /** A price the checkout sells, by its id. */
    price: (priceId: string) => {
      const price = prices.get(priceId);
      return price === undefined ? undefined : { amount: price.amount, currency: price.currency };
    },
    hasCustomer: (customerId: string) => customers.has(customerId),
    /** The percentage of a coupon a checkout is opened with (F-92). */
    couponPercent: (couponId: string) => coupons.get(couponId)?.percentOff,
    /** An invoice's payment that went through, by its intent or charge (section 22). */
    paidCharge: (
      of: { readonly intent: string } | { readonly charge: string },
    ): { intent: string; charge: string; amount: number; currency: string } | null => {
      for (const intent of intents.values()) {
        const charge = intent.charge;
        if (intent.status !== 'succeeded' || charge === null) continue;
        if ('intent' in of ? intent.id !== of.intent : charge.id !== of.charge) continue;
        return {
          intent: intent.id,
          charge: charge.id,
          amount: intent.amount,
          currency: intent.currency,
        };
      }
      return null;
    },
  };
}

export type Billing = ReturnType<typeof createBilling>;
