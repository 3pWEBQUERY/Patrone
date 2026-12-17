import Stripe from 'stripe';
import { ProviderError, type CheckoutPayment } from './provider.js';

/**
 * What both parts of the Stripe adapter share: the metadata keys Aera
 * stores with Stripe's objects, how Stripe's errors become provider errors,
 * and how a booked payment is read.
 */

/** Metadata keys on Stripe objects; values are Aera ids only. */
export const CREATOR_KEY = 'aera_creator_id';
export const HOLDER_KEY = 'aera_holder';
export const TRANSFER_KEY = 'aera_transfer_id';
export const ORDER_KEY = 'aera_order_id';
export const SUBSCRIPTION_KEY = 'aera_subscription_id';
/** On a subscription: the day, in seconds, a month given as a gift moved the next payment to. */
export const GIFT_KEY = 'aera_gift_until';
export const USER_KEY = 'aera_user_id';
export const PRICE_KEY = 'aera_price_id';
export const TIER_KEY = 'aera_tier_id';
export const RECOVERY_KEY = 'aera_recovery_id';
export const REFUND_KEY = 'aera_refund_id';
export const SHARE_RECOVERY_KEY = 'aera_share_recovery_id';

export function metadataValue(metadata: Stripe.Metadata | null, key: string): string | null {
  const value = metadata?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The id of an object Stripe may or may not have expanded. */
export function idOf(value: string | { readonly id: string } | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : value.id;
}

/** Seconds since the epoch, as Stripe counts them, to a date. */
export function fromSeconds(seconds: number | null | undefined): Date | null {
  return seconds === null || seconds === undefined ? null : new Date(seconds * 1000);
}

export function toSeconds(at: Date): number {
  return Math.floor(at.getTime() / 1000);
}

/**
 * Stripe's fee in minor units of the payment's currency. Stripe books in
 * the currency it settles in; when that differs, `exchange_rate` turns the
 * payment's currency into it, so the fee goes back at the same rate (F-52).
 * Exported for tests.
 */
export function feeInPaymentCurrency(
  transaction: Pick<Stripe.BalanceTransaction, 'fee' | 'currency' | 'exchange_rate'>,
  currency: string,
): number {
  if (transaction.currency.toLowerCase() === currency.toLowerCase()) return transaction.fee;
  if (transaction.exchange_rate === null || transaction.exchange_rate <= 0) {
    throw new ProviderError(
      'rejected',
      `Stripe booked in ${transaction.currency} without an exchange rate`,
    );
  }
  return Math.round(transaction.fee / transaction.exchange_rate);
}

/**
 * A payment Stripe has booked: the intent with its latest charge and that
 * charge's balance transaction expanded. Null while it is not (yet) booked.
 */
export function bookedPayment(
  intent: string | Stripe.PaymentIntent | null,
  tax: number,
): { readonly payment: CheckoutPayment; readonly charge: Stripe.Charge } | null {
  if (intent === null || typeof intent === 'string') return null;
  const charge = intent.latest_charge;
  if (charge === null || typeof charge === 'string' || charge.status !== 'succeeded') return null;
  const transaction = charge.balance_transaction;
  // Paid, but Stripe has not booked it yet: a later read finds it.
  if (transaction === null || typeof transaction === 'string') return null;
  return {
    payment: {
      paymentId: intent.id,
      chargeId: charge.id,
      method: charge.payment_method_details?.type ?? null,
      tax,
      fee: feeInPaymentCurrency(transaction, charge.currency),
      paidAt: new Date(charge.created * 1000),
    },
    charge,
  };
}

/** Turns Stripe's errors into ProviderError; anything else passes unchanged. */
export function providerError(error: unknown): unknown {
  if (!(error instanceof Stripe.errors.StripeError)) return error;
  const options = { code: error.code ?? null, cause: error };
  const message = `Stripe: ${error.message}`;
  if (error instanceof Stripe.errors.StripeIdempotencyError) {
    return new ProviderError('idempotency', message, options);
  }
  if (
    error instanceof Stripe.errors.StripeAuthenticationError ||
    error instanceof Stripe.errors.StripePermissionError
  ) {
    return new ProviderError('auth', message, options);
  }
  if (
    error instanceof Stripe.errors.StripeRateLimitError ||
    error instanceof Stripe.errors.StripeConnectionError ||
    error instanceof Stripe.errors.StripeAPIError ||
    (error.statusCode !== undefined && error.statusCode >= 500)
  ) {
    return new ProviderError('unavailable', message, options);
  }
  return new ProviderError('rejected', message, options);
}

export async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw providerError(error);
  }
}

export async function* paged<T, R>(list: AsyncIterable<T>, map: (item: T) => R): AsyncGenerator<R> {
  try {
    for await (const item of list) yield map(item);
  } catch (error) {
    throw providerError(error);
  }
}
