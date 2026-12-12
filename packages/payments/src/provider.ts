import type { CapabilityStatus, PayoutHolder, PayoutInterval } from '@aera/domain';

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

/** Where a link into the provider's pages leads. */
export type LinkPurpose =
  /** Giving the details for a new account. */
  | 'onboarding'
  /** Giving or correcting details for an account that has them. */
  | 'update'
  /** The provider's own overview of the account (payouts, bank account). */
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
  readonly creatorId: string | null;
  readonly amount: number | null;
  readonly currency: string | null;
  readonly expiresAt: Date;
  /**
   * Set once paid and booked by the provider; null while paid but not yet
   * booked, which a later read finds.
   */
  readonly payment: CheckoutPayment | null;
}

/** An event as the provider announces it; thin, so it carries no state. */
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
