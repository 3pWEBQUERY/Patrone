import type { CapabilityStatus, PayoutHolder, PayoutInterval } from '@aera/domain';

/**
 * What Aera needs from a payment provider for payouts (PRD section 9 and
 * 11): accounts for creators, the links into the provider's own pages,
 * the payout rhythm, transfers of creator shares, payouts and events.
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
