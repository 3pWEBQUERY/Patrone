import { addMonths, isPauseMonths, type MembershipInterval } from '@aera/domain';
import {
  ProviderError,
  type InvoicePayment,
  type InvoicePayResult,
  type NewCustomer,
  type NewMembershipCheckout,
  type NewPlanPrice,
  type NewRecoveryCheckout,
  type NewSubscription,
  type PaymentProvider,
  type ProviderCheckout,
  type ProviderInvoice,
  type ProviderMandate,
  type ProviderSubscription,
} from './provider.js';
import { promoCouponId, retentionCouponId } from './stripe-memberships.js';

/**
 * For the tests of the apps only: memberships in memory (section 20). It
 * keeps to what Stripe does where Aera depends on it, and lets a test move
 * time on: renew, start and end a pause, carry out a planned change, end a
 * cancelled membership.
 *
 * Amounts of changes are simplified: a change now charges the difference of
 * the two prices; Stripe charges the difference for the rest of the period.
 * A promo code's coupon (F-92) ends after its months, counted from the
 * start; the discount on cancelling runs on, as before. An invoice of 0 is
 * paid without a payment, as at Stripe. A trial (F-92, point 3) begins with
 * an invoice of 0 for its days; `renew` ends it with the first charge.
 */

type MembershipMethod =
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
  | 'retrieveMandate';

export interface MembershipContext {
  readonly tag: string;
  next(): number;
  enter(method: MembershipMethod, input: unknown): void;
  once<T>(key: string, make: () => T): T;
  readonly checkouts: Map<string, ProviderCheckout>;
}

/** How a payment the memory provider makes ends. */
export interface PaymentOptions {
  readonly method?: string;
  readonly fee?: number;
  readonly tax?: number;
  readonly at?: Date;
  /** The payment fails: the invoice stays open. */
  readonly fails?: boolean;
  /** Why it fails; `card_declined` unless given. */
  readonly failureCode?: string;
}

/** Days until the stand-in tries a failed invoice again, as Smart Retries would. */
export const MEMORY_RETRY_DAYS = 3;

/** How a payment method the fan gives in a recovery checkout behaves when charged. */
export type MemoryMethodBehaviour = 'pays' | 'declines' | 'needs_action';

export interface MemoryMemberships {
  readonly customers: Map<string, NewCustomer>;
  readonly planPrices: Map<string, NewPlanPrice>;
  readonly membershipCheckoutInputs: Map<string, NewMembershipCheckout>;
  readonly recoveryCheckoutInputs: Map<string, NewRecoveryCheckout>;
  readonly subscriptions: Map<string, ProviderSubscription>;
  readonly invoices: Map<string, ProviderInvoice>;
  readonly mandates: Map<string, ProviderMandate>;
  /** The next payment for a membership fails (once). */
  declineNextPayment(): void;
  /**
   * Ends an open membership checkout as the fan would: paid (TWINT leaves a
   * mandate), or expired. Returns the checkout and, if paid, its
   * subscription and first invoice.
   */
  completeMembershipCheckout(
    checkoutId: string,
    end: PaymentOptions & { readonly kind: 'paid' | 'expired' },
  ): {
    readonly checkout: ProviderCheckout;
    readonly subscription: ProviderSubscription | null;
    readonly invoice: ProviderInvoice | null;
  };
  /** A new period begins and is charged; past due if the payment fails. */
  renew(
    subscriptionId: string,
    options?: PaymentOptions,
  ): { readonly subscription: ProviderSubscription; readonly invoice: ProviderInvoice };
  /** The planned pause begins at the end of the period. */
  startPause(subscriptionId: string): ProviderSubscription;
  /** The pause ends as planned: charged, and active again once paid. */
  finishPause(
    subscriptionId: string,
    options?: PaymentOptions,
  ): { readonly subscription: ProviderSubscription; readonly invoice: ProviderInvoice };
  /** The planned change to a cheaper plan comes into force with a new period. */
  applyScheduledChange(
    subscriptionId: string,
    options?: PaymentOptions,
  ): { readonly subscription: ProviderSubscription; readonly invoice: ProviderInvoice };
  /** A cancelled membership reaches its end. */
  endCancelled(subscriptionId: string): ProviderSubscription;
  /** The payment waiting for a change to a dearer plan is made (or fails for good). */
  settlePendingChange(subscriptionId: string, paid: boolean): ProviderSubscription;
  /**
   * Ends an open recovery checkout as the fan would: a payment method set up
   * (TWINT leaves a mandate and ends the customer's earlier one), or
   * expired. `behaviour` says how the method fares when charged.
   */
  completeRecoveryCheckout(
    checkoutId: string,
    end:
      | {
          readonly kind: 'set_up';
          readonly method?: string;
          readonly behaviour?: MemoryMethodBehaviour;
        }
      | { readonly kind: 'expired' },
  ): ProviderCheckout;
  /** Makes charges to a payment method behave so, e.g. a stored card that declines. */
  setMethodBehaviour(paymentMethodId: string, behaviour: MemoryMethodBehaviour): void;
  /**
   * The provider tries a failed invoice again by its schedule: paid, or
   * failed once more (and then tried again later, unless `last`).
   */
  retryInvoice(
    invoiceId: string,
    options?: PaymentOptions & { readonly last?: boolean },
  ): { readonly subscription: ProviderSubscription; readonly invoice: ProviderInvoice };
  /** The fan confirms (or fails to confirm) a payment that waits for them. */
  confirmInvoicePayment(
    invoiceId: string,
    succeeded: boolean,
  ): { readonly subscription: ProviderSubscription; readonly invoice: ProviderInvoice };
  /** Changes a subscription as Stripe or the fan would elsewhere. */
  updateSubscription(
    subscriptionId: string,
    change: Partial<Omit<ProviderSubscription, 'id'>>,
  ): ProviderSubscription;
}

type Methods = Pick<PaymentProvider, MembershipMethod>;

const DAY = 86_400_000;

function end(start: Date, interval: MembershipInterval): Date {
  return addMonths(start, interval === 'year' ? 12 : 1);
}

export function memoryMemberships(context: MembershipContext): MemoryMemberships & Methods {
  const customers = new Map<string, NewCustomer>();
  const planPrices = new Map<string, NewPlanPrice>();
  const membershipCheckoutInputs = new Map<string, NewMembershipCheckout>();
  const subscriptions = new Map<string, ProviderSubscription>();
  const invoices = new Map<string, ProviderInvoice>();
  const recoveryCheckoutInputs = new Map<string, NewRecoveryCheckout>();
  const behaviours = new Map<string, MemoryMethodBehaviour>();
  const mandates = new Map<string, ProviderMandate>();
  let declineNext = false;

  function ref(): string {
    return `${context.tag}_${String(context.next())}`;
  }

  function subscription(id: string): ProviderSubscription {
    const found = subscriptions.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such subscription', { code: 'resource_missing' });
    }
    return found;
  }

  function plan(priceId: string): NewPlanPrice {
    const found = planPrices.get(priceId);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such price', { code: 'resource_missing' });
    }
    return found;
  }

  function save(next: ProviderSubscription): ProviderSubscription {
    subscriptions.set(next.id, next);
    return next;
  }

  function declined(options: PaymentOptions): boolean {
    if (options.fails === true) return true;
    if (!declineNext) return false;
    declineNext = false;
    return true;
  }

  /** An invoice for `amount`, paid unless the payment fails. */
  function bill(
    current: ProviderSubscription,
    input: {
      amount: number;
      reason: string;
      periodStart: Date;
      periodEnd: Date;
      priceId: string;
      paid: boolean;
    },
    options: PaymentOptions,
  ): ProviderInvoice {
    const price = plan(input.priceId);
    const number = ref();
    const at = options.at ?? new Date();
    const mandate = [...mandates.values()].find(
      (entry) => entry.paymentMethodId === current.paymentMethodId && entry.status === 'active',
    );
    const payment: InvoicePayment | null =
      input.paid && input.amount > 0
        ? {
            paymentId: `pi_mem${number}`,
            chargeId: `ch_mem${number}`,
            method: options.method ?? mandate?.type ?? 'card',
            tax: options.tax ?? 0,
            fee: options.fee ?? 60,
            paidAt: at,
            paymentMethodId: current.paymentMethodId,
            mandateId: mandate?.id ?? null,
          }
        : null;
    const invoice: ProviderInvoice = {
      id: `in_mem${number}`,
      providerSubscriptionId: current.id,
      subscriptionId: current.subscriptionId,
      customerId: current.customerId,
      status: input.paid ? 'paid' : 'open',
      billingReason: input.reason,
      number: `MEM-${number}`,
      currency: price.currency,
      total: input.amount,
      amountPaid: input.paid ? input.amount : 0,
      tax: options.tax ?? 0,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      priceId: input.priceId,
      clientSecret: input.paid ? null : `in_mem${number}_secret`,
      payment,
      attemptCount: 1,
      nextAttemptAt: input.paid ? null : new Date(at.getTime() + MEMORY_RETRY_DAYS * DAY),
      attempt: input.paid
        ? null
        : { state: 'failed', failureCode: options.failureCode ?? 'card_declined' },
    };
    invoices.set(invoice.id, invoice);
    return invoice;
  }

  function invoiceOf(id: string): ProviderInvoice {
    const found = invoices.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such invoice', { code: 'resource_missing' });
    }
    return found;
  }

  function behaviourOf(paymentMethodId: string | null): MemoryMethodBehaviour {
    return paymentMethodId === null ? 'declines' : (behaviours.get(paymentMethodId) ?? 'pays');
  }

  /**
   * An open invoice is paid with `paymentMethodId`; a subscription waiting
   * for it (past due, or paused until it is paid) is active again.
   */
  function settleInvoice(
    found: ProviderInvoice,
    paymentMethodId: string | null,
    at: Date,
  ): { subscription: ProviderSubscription; invoice: ProviderInvoice } {
    const number = ref();
    const mandate = [...mandates.values()].find(
      (entry) => entry.paymentMethodId === paymentMethodId && entry.status === 'active',
    );
    const paid: ProviderInvoice = {
      ...found,
      status: 'paid',
      amountPaid: found.total,
      clientSecret: null,
      nextAttemptAt: null,
      attempt: null,
      payment: {
        paymentId: `pi_mem${number}`,
        chargeId: `ch_mem${number}`,
        method: mandate?.type ?? 'card',
        tax: found.tax,
        fee: 60,
        paidAt: at,
        paymentMethodId,
        mandateId: mandate?.id ?? null,
      },
    };
    invoices.set(paid.id, paid);
    const current = subscription(found.providerSubscriptionId ?? '');
    const waiting =
      current.latestInvoiceId === found.id &&
      (current.status === 'past_due' || current.status === 'unpaid' || current.status === 'paused');
    return {
      invoice: paid,
      subscription: waiting ? save({ ...current, status: 'active' }) : current,
    };
  }

  /** When each subscription's promo coupon began (F-92). */
  const promoSince = new Map<string, Date>();

  function discounted(current: ProviderSubscription, amount: number, at: Date): number {
    const coupon = current.couponIds[0];
    if (coupon === undefined) return amount;
    const [, kind, percent, months] = coupon.split('-');
    const since = promoSince.get(current.id);
    if (
      kind === 'promo' &&
      months !== 'forever' &&
      since !== undefined &&
      at.getTime() >= addMonths(since, Number(months)).getTime()
    ) {
      return amount;
    }
    return Math.round((amount * (100 - Number(percent))) / 100);
  }

  /** Begins a trial of `days`: an invoice of 0 for them, as at Stripe (F-92, point 3). */
  function startTrial(
    current: ProviderSubscription,
    days: number,
    at: Date,
  ): { subscription: ProviderSubscription; invoice: ProviderInvoice } {
    const trialEnd = new Date(at.getTime() + days * DAY);
    const priceId = current.priceId ?? '';
    const invoice = bill(
      current,
      {
        amount: 0,
        reason: 'subscription_create',
        periodStart: at,
        periodEnd: trialEnd,
        priceId,
        paid: true,
      },
      { at },
    );
    return {
      invoice,
      subscription: save({
        ...current,
        status: 'trialing',
        periodStart: at,
        periodEnd: trialEnd,
        trialEnd,
        latestInvoiceId: invoice.id,
      }),
    };
  }

  /** Starts a new period with `priceId` and charges it. */
  function newPeriod(
    current: ProviderSubscription,
    priceId: string,
    reason: string,
    options: PaymentOptions,
  ): { subscription: ProviderSubscription; invoice: ProviderInvoice } {
    const price = plan(priceId);
    const start = options.at ?? current.periodEnd ?? new Date();
    const amount = discounted(current, price.amount, start);
    // Nothing to pay: Stripe closes the invoice as paid without a payment.
    const paid = amount === 0 || !declined(options);
    const invoice = bill(
      current,
      {
        amount,
        reason,
        periodStart: start,
        periodEnd: end(start, price.interval),
        priceId,
        paid,
      },
      options,
    );
    return {
      invoice,
      subscription: save({
        ...current,
        priceId,
        periodStart: start,
        periodEnd: end(start, price.interval),
        latestInvoiceId: invoice.id,
        status: paid ? 'active' : current.status === 'paused' ? 'paused' : 'past_due',
      }),
    };
  }

  const methods: Methods = {
    async createCustomer(input) {
      context.enter('createCustomer', input);
      return context.once(input.idempotencyKey, () => {
        const id = `cus_mem${ref()}`;
        customers.set(id, input);
        return id;
      });
    },
    async createPlanPrice(input) {
      context.enter('createPlanPrice', input);
      return context.once(input.idempotencyKey, () => {
        const id = `price_mem${ref()}`;
        planPrices.set(id, input);
        return id;
      });
    },
    async createMembershipCheckout(input) {
      context.enter('createMembershipCheckout', input);
      return context.once(input.idempotencyKey, () => {
        const price = plan(input.providerPriceId);
        const id = `cs_test_mem${ref()}`;
        const created: ProviderCheckout = {
          id,
          clientSecret: `${id}_secret`,
          status: 'open',
          paid: false,
          orderId: null,
          subscriptionId: input.subscriptionId,
          creatorId: input.creatorId,
          providerSubscriptionId: null,
          amount:
            input.trialDays !== undefined && input.trialDays !== null
              ? 0
              : input.discount == null
                ? price.amount
                : Math.round((price.amount * (100 - input.discount.percent)) / 100),
          currency: price.currency,
          expiresAt: input.expiresAt,
          payment: null,
          recoveryId: null,
          setup: null,
        };
        context.checkouts.set(id, created);
        membershipCheckoutInputs.set(id, input);
        return created;
      });
    },
    async createSubscription(input: NewSubscription) {
      context.enter('createSubscription', input);
      return context.once(input.idempotencyKey, () => {
        const blank: ProviderSubscription = {
          id: `sub_mem${ref()}`,
          subscriptionId: input.subscriptionId,
          creatorId: input.creatorId,
          customerId: input.customerId,
          status: 'incomplete',
          itemId: `si_mem${ref()}`,
          priceId: input.providerPriceId,
          periodStart: null,
          periodEnd: null,
          cancelAt: null,
          endedAt: null,
          paymentMethodId: input.paymentMethodId,
          pendingChange: null,
          couponIds: input.discount == null ? [] : [promoCouponId(input.discount)],
          trialEnd: null,
          giftUntil: null,
          latestInvoiceId: null,
          schedule: null,
        };
        if (input.discount != null) promoSince.set(blank.id, new Date());
        const { subscription: created } =
          input.trialDays === undefined || input.trialDays === null
            ? newPeriod(blank, input.providerPriceId, 'subscription_create', { at: new Date() })
            : startTrial(blank, input.trialDays, new Date());
        if (created.status === 'trialing') return created;
        return save({
          ...created,
          status: created.status === 'active' ? 'active' : 'incomplete',
        });
      });
    },
    async retrieveSubscription(id) {
      context.enter('retrieveSubscription', id);
      return subscription(id);
    },
    async changeSubscriptionNow(input) {
      context.enter('changeSubscriptionNow', input);
      return context.once(input.idempotencyKey, () => {
        const current = subscription(input.id);
        const from = plan(current.priceId ?? input.priceId);
        const to = plan(input.priceId);
        const now = new Date();
        const restart = from.interval !== to.interval;
        const periodStart = restart ? now : (current.periodStart ?? now);
        const periodEnd = restart ? end(now, to.interval) : (current.periodEnd ?? now);
        const paid = !declined({});
        const invoice = bill(
          current,
          {
            amount: Math.max(to.amount - from.amount, 0),
            reason: 'subscription_update',
            periodStart: now,
            periodEnd,
            priceId: input.priceId,
            paid,
          },
          { at: now },
        );
        return save(
          paid
            ? {
                ...current,
                priceId: input.priceId,
                periodStart,
                periodEnd,
                schedule: null,
                latestInvoiceId: invoice.id,
              }
            : {
                ...current,
                schedule: null,
                pendingChange: {
                  priceId: input.priceId,
                  expiresAt: new Date(now.getTime() + 23 * 3600_000),
                },
                latestInvoiceId: invoice.id,
              },
        );
      });
    },
    async scheduleSubscriptionChange(input) {
      context.enter('scheduleSubscriptionChange', input);
      const current = subscription(input.id);
      if (current.periodEnd === null) {
        throw new ProviderError('rejected', 'The subscription has no current period');
      }
      return save({
        ...current,
        schedule: {
          id: current.schedule?.id ?? `sub_sched_mem${ref()}`,
          status: 'active',
          pause: null,
          change: { priceId: input.priceId, startsAt: current.periodEnd },
        },
      });
    },
    async schedulePause(input) {
      context.enter('schedulePause', input);
      if (!isPauseMonths(input.months)) throw new RangeError('A pause lasts 1, 2 or 3 months');
      const current = subscription(input.id);
      if (current.periodEnd === null) {
        throw new ProviderError('rejected', 'The subscription has no current period');
      }
      return save({
        ...current,
        schedule: {
          id: current.schedule?.id ?? `sub_sched_mem${ref()}`,
          status: 'active',
          pause: {
            key: `pause_mem${ref()}`,
            pausesAt: current.periodEnd,
            pauseStatus: 'scheduled',
            resumesAt: addMonths(current.periodEnd, input.months),
            resumeStatus: 'scheduled',
          },
          change: null,
        },
      });
    },
    async endPause(input) {
      context.enter('endPause', input);
      const current = subscription(input.id);
      if (current.status === 'paused') {
        const { subscription: resumed } = newPeriod(
          current,
          current.priceId ?? '',
          'subscription_update',
          {
            at: new Date(),
          },
        );
        const pause = current.schedule?.pause;
        return save({
          ...resumed,
          schedule:
            current.schedule === null || pause === undefined || pause === null
              ? null
              : {
                  ...current.schedule,
                  pause: {
                    ...pause,
                    resumesAt: new Date(),
                    resumeStatus: resumed.status === 'active' ? 'succeeded' : 'pending',
                  },
                },
        });
      }
      if (current.schedule?.pause?.pauseStatus !== 'scheduled') {
        throw new ProviderError('rejected', 'The subscription has no pause to end', {
          code: 'no_pause',
        });
      }
      return save({ ...current, schedule: null });
    },
    async releaseSchedule(input) {
      context.enter('releaseSchedule', input);
      return save({ ...subscription(input.id), schedule: null });
    },
    async cancelSubscription(input) {
      context.enter('cancelSubscription', input);
      const current = subscription(input.id);
      if (input.at === 'now') {
        return save({ ...current, status: 'canceled', endedAt: new Date(), schedule: null });
      }
      if (current.periodEnd === null) {
        throw new ProviderError('rejected', 'The subscription has no current period');
      }
      return save({ ...current, cancelAt: current.periodEnd, schedule: null });
    },
    async undoCancel(input) {
      context.enter('undoCancel', input);
      return save({ ...subscription(input.id), cancelAt: null });
    },
    async moveNextPayment(input) {
      context.enter('moveNextPayment', input);
      const current = subscription(input.id);
      if (current.periodEnd === null) {
        throw new ProviderError('rejected', 'The subscription has no current period');
      }
      if (
        current.giftUntil?.getTime() === input.until.getTime() &&
        current.periodEnd.getTime() === input.until.getTime()
      ) {
        return current;
      }
      if (current.schedule !== null) {
        throw new ProviderError('rejected', 'A planned change waits on the subscription');
      }
      if (input.until <= current.periodEnd) {
        throw new ProviderError('rejected', 'The next payment moves only to a later day');
      }
      // As at Stripe: a trial up to the new day, opened with an invoice of 0.
      const at = new Date();
      const invoice = bill(
        current,
        {
          amount: 0,
          reason: 'subscription_update',
          periodStart: at,
          periodEnd: input.until,
          priceId: current.priceId ?? '',
          paid: true,
        },
        { at },
      );
      return save({
        ...current,
        status: 'trialing',
        periodStart: at,
        periodEnd: input.until,
        trialEnd: input.until,
        giftUntil: input.until,
        latestInvoiceId: invoice.id,
      });
    },
    async applyDiscount(input) {
      context.enter('applyDiscount', input);
      return save({
        ...subscription(input.id),
        couponIds: [retentionCouponId(input.percent, input.months)],
      });
    },
    async setPaymentMethod(input) {
      context.enter('setPaymentMethod', input);
      return save({ ...subscription(input.id), paymentMethodId: input.paymentMethodId });
    },
    async retrieveInvoice(id) {
      context.enter('retrieveInvoice', id);
      return invoiceOf(id);
    },
    async createRecoveryCheckout(input) {
      context.enter('createRecoveryCheckout', input);
      return context.once(input.idempotencyKey, () => {
        const id = `cs_test_rec${ref()}`;
        const created: ProviderCheckout = {
          id,
          clientSecret: `${id}_secret`,
          status: 'open',
          paid: false,
          orderId: null,
          subscriptionId: null,
          creatorId: input.creatorId,
          providerSubscriptionId: null,
          amount: null,
          currency: input.currency,
          expiresAt: input.expiresAt,
          payment: null,
          recoveryId: input.recoveryId,
          setup: { succeeded: false, paymentMethodId: null, mandateId: null },
        };
        context.checkouts.set(id, created);
        recoveryCheckoutInputs.set(id, input);
        return created;
      });
    },
    async payInvoice(input) {
      context.enter('payInvoice', input);
      return context.once(input.idempotencyKey, (): InvoicePayResult => {
        const found = invoiceOf(input.id);
        if (found.status === 'paid') return { outcome: 'paid', invoice: found, declineCode: null };
        if (found.status !== 'open') {
          throw new ProviderError('rejected', `The invoice is ${found.status}`, {
            code: 'invoice_not_open',
          });
        }
        const held = subscription(found.providerSubscriptionId ?? '');
        const paymentMethodId = input.paymentMethodId ?? held.paymentMethodId;
        const behaviour = declined({}) ? 'declines' : behaviourOf(paymentMethodId);
        if (behaviour === 'pays') {
          const { invoice } = settleInvoice(found, paymentMethodId, new Date());
          return { outcome: 'paid', invoice, declineCode: null };
        }
        if (behaviour === 'needs_action' && input.onSession) {
          const waiting: ProviderInvoice = {
            ...found,
            attempt: { state: 'requires_action', failureCode: 'authentication_required' },
          };
          invoices.set(waiting.id, waiting);
          return { outcome: 'requires_action', invoice: waiting, declineCode: null };
        }
        const code = behaviour === 'needs_action' ? 'authentication_required' : 'card_declined';
        const refused: ProviderInvoice = {
          ...found,
          attempt: { state: 'failed', failureCode: code },
        };
        invoices.set(refused.id, refused);
        return { outcome: 'declined', invoice: refused, declineCode: code };
      });
    },
    async voidInvoice(input) {
      context.enter('voidInvoice', input);
      const found = invoices.get(input.id);
      if (found === undefined) {
        throw new ProviderError('rejected', 'No such invoice', { code: 'resource_missing' });
      }
      if (found.status === 'void') return found;
      if (found.status !== 'open' && found.status !== 'uncollectible') {
        throw new ProviderError('rejected', `The invoice is ${found.status}`, {
          code: 'invoice_unexpected_state',
        });
      }
      const voided: ProviderInvoice = {
        ...found,
        status: 'void',
        clientSecret: null,
        nextAttemptAt: null,
        attempt: null,
      };
      invoices.set(voided.id, voided);
      const held =
        found.providerSubscriptionId === null
          ? undefined
          : subscriptions.get(found.providerSubscriptionId);
      if (held?.status === 'incomplete' && held.latestInvoiceId === found.id) {
        save({ ...held, status: 'incomplete_expired', endedAt: new Date() });
      }
      return voided;
    },
    async retrieveMandate(id) {
      context.enter('retrieveMandate', id);
      const found = mandates.get(id);
      if (found === undefined) {
        throw new ProviderError('rejected', 'No such mandate', { code: 'resource_missing' });
      }
      return found;
    },
  };

  return {
    ...methods,
    customers,
    planPrices,
    membershipCheckoutInputs,
    recoveryCheckoutInputs,
    subscriptions,
    invoices,
    mandates,
    completeRecoveryCheckout(checkoutId, outcome) {
      const open = context.checkouts.get(checkoutId);
      if (open === undefined || !recoveryCheckoutInputs.has(checkoutId) || open.status !== 'open') {
        throw new Error(`Checkout ${checkoutId} is no open recovery checkout`);
      }
      if (outcome.kind === 'expired') {
        const expired: ProviderCheckout = { ...open, clientSecret: null, status: 'expired' };
        context.checkouts.set(checkoutId, expired);
        return expired;
      }
      const paymentMethodId = `pm_mem${ref()}`;
      behaviours.set(paymentMethodId, outcome.behaviour ?? 'pays');
      let mandateId: string | null = null;
      if (outcome.method === 'twint') {
        // A new mandate revokes the customer's earlier one, as TWINT does.
        for (const mandate of mandates.values()) {
          if (mandate.status === 'active')
            mandates.set(mandate.id, { ...mandate, status: 'inactive' });
        }
        mandateId = `mandate_mem${ref()}`;
        mandates.set(mandateId, {
          id: mandateId,
          status: 'active',
          paymentMethodId,
          type: 'twint',
        });
      }
      const done: ProviderCheckout = {
        ...open,
        clientSecret: null,
        status: 'complete',
        setup: { succeeded: true, paymentMethodId, mandateId },
      };
      context.checkouts.set(checkoutId, done);
      return done;
    },
    setMethodBehaviour(paymentMethodId, behaviour) {
      behaviours.set(paymentMethodId, behaviour);
    },
    retryInvoice(invoiceId, options = {}) {
      const found = invoiceOf(invoiceId);
      if (found.status !== 'open') throw new Error(`Invoice ${invoiceId} is not open`);
      const held = subscription(found.providerSubscriptionId ?? '');
      const at = options.at ?? new Date();
      if (!declined(options) && behaviourOf(held.paymentMethodId) === 'pays') {
        return settleInvoice(found, held.paymentMethodId, at);
      }
      const failed: ProviderInvoice = {
        ...found,
        attemptCount: found.attemptCount + 1,
        nextAttemptAt:
          options.last === true ? null : new Date(at.getTime() + MEMORY_RETRY_DAYS * DAY),
        attempt: { state: 'failed', failureCode: options.failureCode ?? 'card_declined' },
      };
      invoices.set(failed.id, failed);
      return { subscription: held, invoice: failed };
    },
    confirmInvoicePayment(invoiceId, succeeded) {
      const found = invoiceOf(invoiceId);
      if (found.status !== 'open' || found.attempt?.state !== 'requires_action') {
        throw new Error(`Invoice ${invoiceId} waits for no confirmation`);
      }
      const held = subscription(found.providerSubscriptionId ?? '');
      if (succeeded) return settleInvoice(found, held.paymentMethodId, new Date());
      const failed: ProviderInvoice = {
        ...found,
        attempt: { state: 'failed', failureCode: 'payment_intent_authentication_failure' },
      };
      invoices.set(failed.id, failed);
      return { subscription: held, invoice: failed };
    },
    declineNextPayment() {
      declineNext = true;
    },
    completeMembershipCheckout(checkoutId, outcome) {
      const open = context.checkouts.get(checkoutId);
      const input = membershipCheckoutInputs.get(checkoutId);
      if (open === undefined || input === undefined || open.status !== 'open') {
        throw new Error(`Checkout ${checkoutId} is no open membership checkout`);
      }
      if (outcome.kind === 'expired') {
        const expired: ProviderCheckout = { ...open, clientSecret: null, status: 'expired' };
        context.checkouts.set(checkoutId, expired);
        return { checkout: expired, subscription: null, invoice: null };
      }
      const method = outcome.method ?? 'card';
      const paymentMethodId = `pm_mem${ref()}`;
      if (method === 'twint') {
        // A new mandate revokes the customer's earlier one, as TWINT does.
        for (const mandate of mandates.values()) {
          if (mandate.status === 'active')
            mandates.set(mandate.id, { ...mandate, status: 'inactive' });
        }
        const mandate: ProviderMandate = {
          id: `mandate_mem${ref()}`,
          status: 'active',
          paymentMethodId,
          type: 'twint',
        };
        mandates.set(mandate.id, mandate);
      }
      const at = outcome.at ?? new Date();
      const blank: ProviderSubscription = {
        id: `sub_mem${ref()}`,
        subscriptionId: input.subscriptionId,
        creatorId: input.creatorId,
        customerId: input.customerId,
        status: 'incomplete',
        itemId: `si_mem${ref()}`,
        priceId: input.providerPriceId,
        periodStart: null,
        periodEnd: null,
        cancelAt: null,
        endedAt: null,
        paymentMethodId,
        pendingChange: null,
        couponIds: input.discount == null ? [] : [promoCouponId(input.discount)],
        trialEnd: null,
        giftUntil: null,
        latestInvoiceId: null,
        schedule: null,
      };
      if (input.discount != null) promoSince.set(blank.id, at);
      const { subscription: created, invoice } =
        input.trialDays === undefined || input.trialDays === null
          ? newPeriod(blank, input.providerPriceId, 'subscription_create', {
              ...outcome,
              method,
              at,
              fails: false,
            })
          : startTrial(blank, input.trialDays, at);
      const checkout: ProviderCheckout = {
        ...open,
        clientSecret: null,
        status: 'complete',
        paid: true,
        providerSubscriptionId: created.id,
      };
      context.checkouts.set(checkoutId, checkout);
      return { checkout, subscription: created, invoice };
    },
    renew(subscriptionId, options = {}) {
      const current = subscription(subscriptionId);
      return newPeriod(current, current.priceId ?? '', 'subscription_cycle', options);
    },
    startPause(subscriptionId) {
      const current = subscription(subscriptionId);
      const pause = current.schedule?.pause;
      if (current.schedule === null || pause === undefined || pause === null) {
        throw new Error(`Subscription ${subscriptionId} has no planned pause`);
      }
      return save({
        ...current,
        status: 'paused',
        periodEnd: pause.pausesAt,
        schedule: { ...current.schedule, pause: { ...pause, pauseStatus: 'succeeded' } },
      });
    },
    finishPause(subscriptionId, options = {}) {
      const current = subscription(subscriptionId);
      const pause = current.schedule?.pause;
      if (
        current.status !== 'paused' ||
        current.schedule === null ||
        pause === undefined ||
        pause === null
      ) {
        throw new Error(`Subscription ${subscriptionId} is not paused by plan`);
      }
      const result = newPeriod(current, current.priceId ?? '', 'subscription_update', {
        ...options,
        at: options.at ?? pause.resumesAt ?? new Date(),
      });
      const resumed = save({
        ...result.subscription,
        schedule: {
          ...current.schedule,
          pause: {
            ...pause,
            resumeStatus: result.subscription.status === 'active' ? 'succeeded' : 'pending',
          },
        },
      });
      return { subscription: resumed, invoice: result.invoice };
    },
    applyScheduledChange(subscriptionId, options = {}) {
      const current = subscription(subscriptionId);
      const change = current.schedule?.change;
      if (change === undefined || change === null) {
        throw new Error(`Subscription ${subscriptionId} has no planned change`);
      }
      const result = newPeriod(
        { ...current, schedule: null },
        change.priceId,
        'subscription_cycle',
        {
          ...options,
          at: options.at ?? change.startsAt,
        },
      );
      return result;
    },
    endCancelled(subscriptionId) {
      const current = subscription(subscriptionId);
      if (current.cancelAt === null)
        throw new Error(`Subscription ${subscriptionId} is not cancelled`);
      return save({ ...current, status: 'canceled', endedAt: current.cancelAt });
    },
    settlePendingChange(subscriptionId, paid) {
      const current = subscription(subscriptionId);
      if (current.pendingChange === null) {
        throw new Error(`Subscription ${subscriptionId} has no pending change`);
      }
      const invoiceId = current.latestInvoiceId;
      const open = invoiceId === null ? undefined : invoices.get(invoiceId);
      if (open !== undefined && paid) {
        invoices.set(open.id, {
          ...open,
          status: 'paid',
          amountPaid: open.total,
          clientSecret: null,
          nextAttemptAt: null,
          attempt: null,
          payment: {
            paymentId: `pi_mem${ref()}`,
            chargeId: `ch_mem${ref()}`,
            method: 'card',
            tax: open.tax,
            fee: 60,
            paidAt: new Date(),
            paymentMethodId: current.paymentMethodId,
            mandateId: null,
          },
        });
      }
      return save({
        ...current,
        ...(paid && current.pendingChange.priceId !== null
          ? { priceId: current.pendingChange.priceId }
          : {}),
        pendingChange: null,
      });
    },
    updateSubscription(subscriptionId, change) {
      return save({ ...subscription(subscriptionId), ...change });
    },
  };
}
