import type {
  CapabilityStatus,
  MembershipInterval,
  PayoutHolder,
  PayoutInterval,
} from '@aera/domain';

/**
 * What Aera needs from a payment provider (PRD section 9 and 11): the
 * checkout in which fans pay, accounts for creators, the links into the
 * provider's own pages, the payout rhythm, transfers of creator shares,
 * payouts and events.
 * Stripe is the one provider (src/stripe.ts); tests use the same adapter
 * against a local server. Nothing outside this package talks to Stripe.
 */

/** A creator's account at the provider, as far as Aera keeps it. */
export interface ProviderAccount {
  readonly id: string;
  /** The creator it was opened for (stored with the account at the provider). */
  readonly creatorId: string | null;
  /** May it receive transfers; null until the provider says. */
  readonly transfers: CapabilityStatus | null;
  /** May it pay out to the holder's bank; null until the provider says. */
  readonly payouts: CapabilityStatus | null;
  /** The provider waits for the holder to give or correct something now. */
  readonly actionNeeded: boolean;
  /** When the earliest requirement falls due, if the provider set a date. */
  readonly deadline: Date | null;
  /** The provider's reasons for a status other than active. */
  readonly reasons: readonly string[];
  readonly closed: boolean;
}

export interface NewAccount {
  readonly creatorId: string;
  readonly holder: PayoutHolder;
  /** ISO 3166-1 alpha-2, upper case. */
  readonly country: string;
  /** Where the provider writes to the holder. */
  readonly email: string;
  /** The name the holder sees in the provider's pages, e.g. the page's name. */
  readonly displayName: string;
  /** Language of the provider's pages. */
  readonly locale: 'de-CH' | 'en';
  readonly idempotencyKey: string;
}

/**
 * Where a link into the provider's pages leads. There is no separate form to
 * correct given details: Stripe offers one only for accounts without a
 * Stripe-hosted dashboard, and Aera's accounts have the Express dashboard.
 */
export type LinkPurpose =
  /**
   * Giving what the provider asks for: the details of a new account, the
   * rest of them, or what it asks for later (Stripe's `account_onboarding`).
   */
  | 'onboarding'
  /** The provider's own overview of the account: payouts, bank account, details. */
  | 'dashboard';

export interface LinkRequest {
  readonly accountId: string;
  readonly purpose: LinkPurpose;
  /** Where the provider sends the holder when the link has expired or was used. */
  readonly refreshUrl: string;
  /** Where the provider sends the holder when done (not for the dashboard). */
  readonly returnUrl: string;
  readonly idempotencyKey: string;
}

export interface ProviderLink {
  readonly url: string;
  readonly expiresAt: Date;
}

export interface NewTransfer {
  /** Minor units, positive. */
  readonly amount: bigint;
  /** ISO 4217, upper case. */
  readonly currency: string;
  readonly destination: string;
  /** The charge the money comes from (separate charges and transfers). */
  readonly sourceCharge: string | null;
  /** Aera's transfer id, kept with the provider's transfer for reconciliation. */
  readonly transferId: string;
  readonly creatorId: string;
  readonly idempotencyKey: string;
}

export interface ProviderTransfer {
  readonly id: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly destination: string | null;
  /** Minor units taken back from the account so far. */
  readonly amountReversed: bigint;
  /** Aera's transfer id, if Aera made it. */
  readonly transferId: string | null;
  readonly createdAt: Date;
}

export type ProviderPayoutStatus = 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';

export interface ProviderPayout {
  readonly id: string;
  /** Minor units; negative when the provider took money from the bank. */
  readonly amount: bigint;
  readonly currency: string;
  readonly status: ProviderPayoutStatus;
  readonly arrivalAt: Date;
  readonly failureCode: string | null;
  readonly createdAt: Date;
}

/** An amount of an account's balance in one currency. */
export interface ProviderBalanceAmount {
  /** ISO 4217, upper case. */
  readonly currency: string;
  /** Minor units; negative when the account owes the provider. */
  readonly amount: bigint;
}

/** What a connected account holds at the provider, by currency (section 23, F-70 point 5). */
export interface ProviderBalance {
  /** Can be paid out now. */
  readonly available: readonly ProviderBalanceAmount[];
  /** On its way, not available yet. */
  readonly pending: readonly ProviderBalanceAmount[];
}

/** A one-off payment of a fan in the provider's embedded checkout (section 19). */
export interface NewCheckout {
  readonly orderId: string;
  readonly creatorId: string;
  /** What the fan sees they pay for, e.g. the post's title and the page's name. */
  readonly description: string;
  /** Minor units, positive; the final price, tax included (F-56). */
  readonly amount: number;
  /** ISO 4217, upper case. */
  readonly currency: string;
  /** Filled in and fixed in the checkout: the account's or the guest's address. */
  readonly email: string;
  readonly locale: 'de-CH' | 'en';
  /**
   * Where a payment method that leaves the page (TWINT) sends the fan back;
   * the provider fills in `{CHECKOUT_SESSION_ID}`.
   */
  readonly returnUrl: string;
  /** When the checkout ends unpaid; between 30 minutes and 24 hours ahead. */
  readonly expiresAt: Date;
  /** Stripe Tax (F-56); off until the registrations exist. */
  readonly automaticTax: boolean;
  readonly idempotencyKey: string;
}

export type CheckoutStatus = 'open' | 'complete' | 'expired';

/** A succeeded payment, as the provider booked it. */
export interface CheckoutPayment {
  readonly paymentId: string;
  /** The charge transfers to the creator draw from. */
  readonly chargeId: string;
  /** The provider's name of the payment method, e.g. `card` or `twint`. */
  readonly method: string | null;
  /** Tax within the amount, in minor units of the checkout's currency. */
  readonly tax: number;
  /**
   * The provider's fee in minor units of the checkout's currency; converted
   * at the provider's rate when it settles in another currency (F-52).
   */
  readonly fee: number;
  readonly paidAt: Date;
}

export interface ProviderCheckout {
  readonly id: string;
  /** For the browser to show the embedded checkout; null once it is over. */
  readonly clientSecret: string | null;
  readonly status: CheckoutStatus;
  /** The fan's money arrived (also for payment methods that take days). */
  readonly paid: boolean;
  /** Aera's ids, as stored with the checkout. */
  readonly orderId: string | null;
  /** Aera's membership a checkout for a membership opens (section 20). */
  readonly subscriptionId: string | null;
  readonly creatorId: string | null;
  /** The provider's subscription, once a checkout for a membership completed. */
  readonly providerSubscriptionId: string | null;
  readonly amount: number | null;
  readonly currency: string | null;
  readonly expiresAt: Date;
  /**
   * Set once paid and booked by the provider; null while paid but not yet
   * booked, which a later read finds.
   */
  readonly payment: CheckoutPayment | null;
  /** The payment recovery a checkout for a new payment method belongs to (section 21). */
  readonly recoveryId: string | null;
  /** What a checkout for a new payment method set up; null for a checkout that charges. */
  readonly setup: CheckoutSetup | null;
}

/** The payment method a checkout in setup mode saved for later payments. */
export interface CheckoutSetup {
  /** The payment method can be charged; until then it is on its way or was refused. */
  readonly succeeded: boolean;
  readonly paymentMethodId: string | null;
  /** The standing permission the method keeps (TWINT); null for a card. */
  readonly mandateId: string | null;
}

// ── Memberships (section 20) ──────────────────────────────────────────

/**
 * A fan's customer at the provider. A customer keeps one currency for its
 * subscriptions, so a fan has one per currency.
 */
export interface NewCustomer {
  /** The fan's account; null for a guest, who gets a customer of their own per checkout (F-64). */
  readonly userId: string | null;
  /** ISO 4217, upper case. */
  readonly currency: string;
  readonly email: string;
  readonly locale: 'de-CH' | 'en';
  readonly idempotencyKey: string;
}

/** A recurring price at the provider for one of Aera's prices of a tier. */
export interface NewPlanPrice {
  /** Aera's price; the provider's price never changes, as Aera's does not. */
  readonly priceId: string;
  readonly tierId: string;
  readonly creatorId: string;
  /** What the fan sees on the provider's pages, e.g. the tier and the page. */
  readonly name: string;
  /** Minor units, positive; tax included (F-56). */
  readonly amount: number;
  readonly currency: string;
  readonly interval: MembershipInterval;
  readonly idempotencyKey: string;
}

/**
 * A promo code's discount on a new membership (F-92): `percent` off for
 * `months` invoices' worth of time from the start, or for good (null).
 */
export interface MembershipDiscount {
  readonly percent: number;
  readonly months: number | null;
}

/** The embedded checkout in which a fan joins a tier. */
export interface NewMembershipCheckout {
  /** Aera's membership, waiting for this checkout. */
  readonly subscriptionId: string;
  readonly creatorId: string;
  readonly customerId: string;
  /** The provider's price (createPlanPrice). */
  readonly providerPriceId: string;
  readonly locale: 'de-CH' | 'en';
  /** As for NewCheckout. */
  readonly returnUrl: string;
  readonly expiresAt: Date;
  readonly automaticTax: boolean;
  /**
   * The fan has a TWINT mandate: TWINT is left out, as a second mandate
   * would revoke the first (PRD section 9, F-64).
   */
  readonly excludeTwint: boolean;
  /** A promo code's discount; none when left out. */
  readonly discount?: MembershipDiscount | null;
  /**
   * A promo code's trial in days (F-92, point 3): the fan gives a payment
   * method and pays nothing until it ends; none when left out.
   */
  readonly trialDays?: number | null;
  readonly idempotencyKey: string;
}

/** A membership paid with a payment method the fan has given before (criterion 3). */
/**
 * A checkout in which a fan gives a new payment method for a membership
 * whose payment failed (section 21). It charges nothing; the open invoice is
 * paid with the method afterwards.
 */
export interface NewRecoveryCheckout {
  readonly recoveryId: string;
  readonly creatorId: string;
  readonly customerId: string;
  /** The membership's currency: it decides which payment methods are offered. */
  readonly currency: string;
  readonly locale: 'de-CH' | 'en';
  readonly returnUrl: string;
  readonly expiresAt: Date;
  /** A fan with an active TWINT mandate cannot give a second one (F-64). */
  readonly excludeTwint: boolean;
  readonly idempotencyKey: string;
}

export interface NewSubscription {
  readonly subscriptionId: string;
  readonly creatorId: string;
  readonly customerId: string;
  readonly providerPriceId: string;
  readonly paymentMethodId: string;
  readonly automaticTax: boolean;
  /** A promo code's discount; none when left out. */
  readonly discount?: MembershipDiscount | null;
  /** A promo code's trial in days (F-92, point 3); none when left out. */
  readonly trialDays?: number | null;
  readonly idempotencyKey: string;
}

export const PROVIDER_SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'unpaid',
  'paused',
  'canceled',
] as const;
export type ProviderSubscriptionStatus = (typeof PROVIDER_SUBSCRIPTION_STATUSES)[number];

/** Where an action the provider plans stands. */
export type ScheduledActionStatus =
  | 'scheduled'
  /** Waiting for the payment that resumes the membership. */
  | 'pending'
  | 'requires_action'
  | 'succeeded'
  | 'error';

/** A pause the provider carries out on its own: it begins and ends at set times. */
export interface ProviderPause {
  /** The provider's key of the pause, to change it. */
  readonly key: string;
  readonly pausesAt: Date;
  readonly pauseStatus: ScheduledActionStatus;
  /** When billing starts again; null for a pause without end (section 21). */
  readonly resumesAt: Date | null;
  readonly resumeStatus: ScheduledActionStatus | null;
}

/** The provider's plan for a subscription: a pause or a change to come. */
export interface ProviderSchedule {
  readonly id: string;
  readonly status: 'not_started' | 'active' | 'completed' | 'released' | 'canceled';
  readonly pause: ProviderPause | null;
  /** A change to another price at a set time (to a cheaper plan, F-61). */
  readonly change: { readonly priceId: string; readonly startsAt: Date } | null;
}

export interface ProviderSubscription {
  readonly id: string;
  /** Aera's ids, as stored with the subscription. */
  readonly subscriptionId: string | null;
  readonly creatorId: string | null;
  readonly customerId: string;
  readonly status: ProviderSubscriptionStatus;
  /** The one item: what the fan pays for. */
  readonly itemId: string | null;
  readonly priceId: string | null;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  /** When it ends as cancelled; null while it runs on. */
  readonly cancelAt: Date | null;
  readonly endedAt: Date | null;
  readonly paymentMethodId: string | null;
  /** A change to a dearer plan that waits for its payment (F-61, point 1). */
  readonly pendingChange: { readonly priceId: string | null; readonly expiresAt: Date } | null;
  /** The provider's coupons on the subscription. */
  readonly couponIds: readonly string[];
  /** When a trial ends or ended (F-92, point 3); null without one. */
  readonly trialEnd: Date | null;
  /**
   * The day the last month given as a gift moved the next payment to (F-92,
   * point 4); null without a gift. The provider holds that month back as a
   * trial, so a `trialEnd` equal to it is no trial a code gave.
   */
  readonly giftUntil: Date | null;
  readonly latestInvoiceId: string | null;
  readonly schedule: ProviderSchedule | null;
}

export type ProviderInvoiceStatus = 'draft' | 'open' | 'paid' | 'uncollectible' | 'void';

/** How an invoice was paid; with the mandate if the method keeps one (TWINT). */
export interface InvoicePayment extends CheckoutPayment {
  readonly paymentMethodId: string | null;
  readonly mandateId: string | null;
}

export interface ProviderInvoice {
  readonly id: string;
  readonly providerSubscriptionId: string | null;
  /** Aera's membership, as stored with the subscription when it was billed. */
  readonly subscriptionId: string | null;
  readonly customerId: string | null;
  readonly status: ProviderInvoiceStatus;
  /** The provider's reason, e.g. `subscription_create` or `subscription_cycle`. */
  readonly billingReason: string | null;
  /** The provider's invoice number. */
  readonly number: string | null;
  readonly currency: string;
  /** Minor units, tax included, after discounts. */
  readonly total: number;
  readonly amountPaid: number;
  readonly tax: number;
  /** The span the invoice pays for, from its lines. */
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  /** The price of the line that is not a proration, if there is one. */
  readonly priceId: string | null;
  /** For the browser to confirm a payment that needs the fan (3-D Secure, TWINT app). */
  readonly clientSecret: string | null;
  /** Set once paid and booked; null while not, which a later read finds. */
  readonly payment: InvoicePayment | null;
  /**
   * Attempts the provider made by its retry schedule; a payment the fan
   * starts does not count after the first.
   */
  readonly attemptCount: number;
  /** When the provider tries again by itself; null when it does not. */
  readonly nextAttemptAt: Date | null;
  /** The latest attempt of an invoice that is not paid; null for a paid or void one. */
  readonly attempt: InvoiceAttempt | null;
}

/**
 * Where the latest payment of an unpaid invoice stands: refused, waiting
 * for the fan (3-D Secure, the TWINT app), on its way, or not tried yet.
 */
export type InvoiceAttemptState = 'failed' | 'requires_action' | 'processing' | 'pending';

export interface InvoiceAttempt {
  readonly state: InvoiceAttemptState;
  /** The provider's reason for a refusal, e.g. `insufficient_funds`. */
  readonly failureCode: string | null;
}

export interface InvoicePayInput {
  /** The provider's invoice. */
  readonly id: string;
  /** Pays with this method; null pays with the subscription's. */
  readonly paymentMethodId: string | null;
  /** The mandate the method keeps (TWINT), if it keeps one. */
  readonly mandateId: string | null;
  /** The fan is on the page and can confirm (3-D Secure); false for a payment without them. */
  readonly onSession: boolean;
  readonly idempotencyKey: string;
}

/** How paying an invoice ended. */
export type InvoicePayOutcome = 'paid' | 'requires_action' | 'processing' | 'declined';

export interface InvoicePayResult {
  readonly outcome: InvoicePayOutcome;
  /** The invoice after the attempt; for `requires_action` its client secret lets the fan confirm. */
  readonly invoice: ProviderInvoice;
  /** The provider's reason for a refusal, e.g. `card_declined`. */
  readonly declineCode: string | null;
}

/** A standing permission to charge a payment method again (TWINT). */
export interface ProviderMandate {
  readonly id: string;
  readonly status: 'active' | 'inactive' | 'pending';
  readonly paymentMethodId: string;
  /** The provider's name of the payment method, e.g. `twint`. */
  readonly type: string | null;
}

export interface SubscriptionAction {
  /** The provider's subscription. */
  readonly id: string;
  readonly idempotencyKey: string;
}

/** «Gratis-Monat schenken» (F-92, point 4): the next payment falls on `until`. */
export interface NextPaymentMove extends SubscriptionAction {
  readonly until: Date;
}

/** An event as the provider announces it; thin, so it carries no state. */
// Refunds, disputes and transfer reversals (section 22).

export interface NewRefund {
  /** The provider's payment (Stripe: the PaymentIntent). */
  readonly paymentId: string;
  /** Minor units, positive. */
  readonly amount: bigint;
  /** ISO 4217, upper case; the provider refuses another than the payment's. */
  readonly currency: string;
  /** Aera's refund id, kept with the provider's refund. */
  readonly refundId: string;
  readonly creatorId: string;
  readonly idempotencyKey: string;
}

/** Only `succeeded` is final money back; `failed` can follow it (the fan's bank refused). */
export type ProviderRefundStatus =
  'pending' | 'requires_action' | 'succeeded' | 'failed' | 'canceled';

export interface ProviderRefund {
  readonly id: string;
  /** The provider's payment it refunds; null if it names none. */
  readonly paymentId: string | null;
  readonly amount: bigint;
  readonly currency: string;
  readonly status: ProviderRefundStatus;
  /** Aera's refund, if Aera asked for it; null for one made in the provider's dashboard. */
  readonly refundId: string | null;
  /** The provider's reason once failed, e.g. `expired_or_canceled_card`. */
  readonly failureReason: string | null;
  readonly createdAt: Date;
}

export type ProviderDisputeOutcome = 'won' | 'lost' | 'closed';

export interface ProviderDispute {
  readonly id: string;
  /** The provider's payment the fan disputes; null if it names none. */
  readonly paymentId: string | null;
  /** What the fan disputes; it can differ from the payment. */
  readonly amount: bigint;
  readonly currency: string;
  /** The provider's reason, e.g. `fraudulent`. */
  readonly reason: string;
  /** The provider's own status, kept as it is, e.g. `needs_response`. */
  readonly status: string;
  /** An inquiry before a dispute: no money moves (Stripe: `warning_*`). */
  readonly inquiry: boolean;
  /** Null while it is open; `closed` for an inquiry that ended, or a dispute prevented. */
  readonly outcome: ProviderDisputeOutcome | null;
  readonly evidenceDueBy: Date | null;
  /** When the money was taken from the platform; null while it was not. */
  readonly withdrawnAt: Date | null;
  /** When the money came back; null while it did not. */
  readonly reinstatedAt: Date | null;
  /**
   * The provider's fees taken with the money, in minor units of the
   * dispute's currency (converted at the provider's rate, F-52).
   */
  readonly fee: bigint;
  /** The fees the provider gave back, in the same units. */
  readonly feeReturned: bigint;
  /** All fees of the dispute less those given back, in the same units. */
  readonly netFee: bigint;
  readonly createdAt: Date;
}

/**
 * An early fraud warning of Stripe Radar: the fan's card issuer reports a
 * payment as fraud, usually before a dispute (section 27; F-75, point 4).
 */
export interface ProviderFraudWarning {
  readonly id: string;
  /** The provider's payment it is about; null if it names none. */
  readonly paymentId: string | null;
  /** The issuer's kind of fraud, e.g. `made_with_stolen_card`. */
  readonly fraudType: string;
  /** A refund can still prevent a dispute: none was opened, and the payment is not fully refunded. */
  readonly actionable: boolean;
  readonly createdAt: Date;
}

export interface NewTransferReversal {
  /** The provider's transfer to take money back from. */
  readonly transferId: string;
  /** Minor units, positive, in the transfer's currency. */
  readonly amount: bigint;
  /** Aera's share recovery it is for. */
  readonly recoveryId: string;
  readonly creatorId: string;
  readonly idempotencyKey: string;
}

export interface ProviderTransferReversal {
  readonly id: string;
  /** The provider's transfer it took money back from. */
  readonly transferId: string;
  readonly amount: bigint;
  readonly currency: string;
  /** Aera's share recovery, if Aera made it. */
  readonly recoveryId: string | null;
  readonly createdAt: Date;
}

export interface ProviderEvent {
  readonly id: string;
  readonly type: string;
  readonly livemode: boolean;
  /** The connected account it happened on; null for the platform itself. */
  readonly accountId: string | null;
  /** The object it is about; read it from the provider for its state. */
  readonly relatedObject: { readonly id: string; readonly type: string } | null;
  readonly occurredAt: Date;
}

export interface PaymentProvider {
  /** True for real money (a live key); false for the sandbox. */
  readonly livemode: boolean;
  createCheckout(input: NewCheckout): Promise<ProviderCheckout>;
  retrieveCheckout(checkoutId: string): Promise<ProviderCheckout>;
  /**
   * Ends an open checkout unpaid, so that what it holds is free again; one
   * that has expired already comes back as it is. A completed checkout is
   * refused (`rejected`).
   */
  expireCheckout(checkoutId: string): Promise<ProviderCheckout>;
  createAccount(input: NewAccount): Promise<ProviderAccount>;
  retrieveAccount(accountId: string): Promise<ProviderAccount>;
  /** Every account of the platform, for the reconciliation. */
  listAccounts(): AsyncIterable<ProviderAccount>;
  link(request: LinkRequest): Promise<ProviderLink>;
  /** The rhythm the provider pays out in; null when it is not one of Aera's. */
  payoutInterval(accountId: string): Promise<PayoutInterval | null>;
  setPayoutInterval(
    accountId: string,
    interval: PayoutInterval,
    idempotencyKey: string,
  ): Promise<PayoutInterval | null>;
  createTransfer(input: NewTransfer): Promise<ProviderTransfer>;
  retrieveTransfer(transferId: string): Promise<ProviderTransfer>;
  /**
   * Transfers of the platform created at or after `from`, newest first;
   * with `destination`, only those to that account.
   */
  listTransfers(from: Date, destination?: string): AsyncIterable<ProviderTransfer>;
  retrievePayout(accountId: string, payoutId: string): Promise<ProviderPayout>;
  /** Payouts of an account created at or after `from`, newest first. */
  listPayouts(accountId: string, from: Date): AsyncIterable<ProviderPayout>;
  /** What a connected account holds, by currency in alphabetical order. */
  retrieveBalance(accountId: string): Promise<ProviderBalance>;
  /**
   * Closes a connected account for good, once its owner deleted their Aera
   * account (F-54 point 1). The provider refuses (`rejected`) while the
   * account still holds money; asked again later, it closes it then.
   */
  closeAccount(accountId: string, idempotencyKey: string): Promise<void>;
  // Memberships (section 20).
  /** Returns the provider's customer. */
  createCustomer(input: NewCustomer): Promise<string>;
  /** Returns the provider's price. */
  createPlanPrice(input: NewPlanPrice): Promise<string>;
  createMembershipCheckout(input: NewMembershipCheckout): Promise<ProviderCheckout>;
  /** Charges the stored payment method at once (off session). */
  createSubscription(input: NewSubscription): Promise<ProviderSubscription>;
  retrieveSubscription(subscriptionId: string): Promise<ProviderSubscription>;
  /**
   * To a dearer plan now: the difference for the rest of the period is
   * charged at once, and the change waits for that payment (F-61).
   */
  changeSubscriptionNow(
    input: SubscriptionAction & { readonly priceId: string },
  ): Promise<ProviderSubscription>;
  /** To a cheaper plan at the end of the period (F-61); undone by releaseSchedule. */
  scheduleSubscriptionChange(
    input: SubscriptionAction & { readonly priceId: string; readonly interval: MembershipInterval },
  ): Promise<ProviderSubscription>;
  /**
   * A pause from the end of the period for whole months; billing starts
   * again once a payment succeeds (F-60).
   */
  schedulePause(
    input: SubscriptionAction & { readonly months: number },
  ): Promise<ProviderSubscription>;
  /** «Pause beenden»: lifts a pause that has not begun, or resumes now. */
  endPause(input: SubscriptionAction): Promise<ProviderSubscription>;
  /** Drops the provider's plan: a waiting change, or what is left after a pause. */
  releaseSchedule(input: SubscriptionAction): Promise<ProviderSubscription>;
  /**
   * At the end of the period, or now (paused or unpaid, F-62). Drops a
   * plan that waits, as the membership ends.
   */
  cancelSubscription(
    input: SubscriptionAction & { readonly at: 'period_end' | 'now' },
  ): Promise<ProviderSubscription>;
  /** «Mitgliedschaft fortsetzen». */
  undoCancel(input: SubscriptionAction): Promise<ProviderSubscription>;
  /**
   * Moves the next payment to a later day without charging or crediting
   * anything for the days between; access runs on (F-92, point 4).
   */
  moveNextPayment(input: NextPaymentMove): Promise<ProviderSubscription>;
  /** The discount on cancelling (F-04, F-62). */
  applyDiscount(
    input: SubscriptionAction & { readonly percent: number; readonly months: number },
  ): Promise<ProviderSubscription>;
  /** Moves the subscription to another payment method, e.g. a new TWINT mandate. */
  setPaymentMethod(
    input: SubscriptionAction & { readonly paymentMethodId: string },
  ): Promise<ProviderSubscription>;
  retrieveInvoice(invoiceId: string): Promise<ProviderInvoice>;
  /** A checkout for a new payment method, for a membership whose payment failed (section 21). */
  createRecoveryCheckout(input: NewRecoveryCheckout): Promise<ProviderCheckout>;
  /**
   * Pays an open invoice now. A refusal is an outcome, not an error; an
   * invoice that is paid already comes back as paid, one that is void or
   * uncollectible is refused (`rejected`, code `invoice_not_open`).
   */
  payInvoice(input: InvoicePayInput): Promise<InvoicePayResult>;
  /**
   * Voids an open invoice; a void one comes back as it is, a paid one is
   * refused (`rejected`). Voiding the first invoice of an incomplete
   * subscription ends it as `incomplete_expired`, so nobody pays it later.
   */
  voidInvoice(input: {
    readonly id: string;
    readonly idempotencyKey: string;
  }): Promise<ProviderInvoice>;
  retrieveMandate(mandateId: string): Promise<ProviderMandate>;
  // Refunds, disputes and transfer reversals (section 22).
  /** Refunds part or all of a payment; Aera books it once the provider reports `succeeded`. */
  createRefund(input: NewRefund): Promise<ProviderRefund>;
  retrieveRefund(refundId: string): Promise<ProviderRefund>;
  /**
   * The refunds of a payment, of the charge of a payment, or all made
   * since a time (for the reconciliation); newest first.
   */
  listRefunds(
    of: { readonly paymentId: string } | { readonly chargeId: string } | { readonly since: Date },
  ): AsyncIterable<ProviderRefund>;
  /** A dispute with what it moved: money withdrawn and given back, fees. */
  retrieveDispute(disputeId: string): Promise<ProviderDispute>;
  /** The disputes opened since a time, newest first; for the reconciliation. */
  listDisputes(since: Date): AsyncIterable<ProviderDispute>;
  /** An early fraud warning of Radar, with the payment it is about (section 27). */
  retrieveFraudWarning(warningId: string): Promise<ProviderFraudWarning>;
  /** Takes part of a transfer back from the creator's account. */
  createTransferReversal(input: NewTransferReversal): Promise<ProviderTransferReversal>;
  /** The reversals of a transfer, newest first. */
  listTransferReversals(transferId: string): AsyncIterable<ProviderTransferReversal>;
  /** Checks the signature and reads the event; throws ProviderSignatureError. */
  parseEvent(payload: Buffer, signature: string): ProviderEvent;
}

/** The provider refused or could not be reached. Messages carry no secrets. */
export class ProviderError extends Error {
  readonly kind: 'rejected' | 'unavailable' | 'auth' | 'idempotency';
  /** The provider's code, e.g. `balance_insufficient`. */
  readonly code: string | null;
  /** Trying again later may work. */
  readonly retryable: boolean;

  constructor(
    kind: ProviderError['kind'],
    message: string,
    options: { code?: string | null; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProviderError';
    this.kind = kind;
    this.code = options.code ?? null;
    this.retryable = kind === 'unavailable';
  }
}

/** A webhook whose signature does not hold; answer 400 and store nothing. */
export class ProviderSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderSignatureError';
  }
}
