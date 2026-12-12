import { ProviderError } from '@aera/payments';

/**
 * Stripe keeps an idempotency key for at least 24 hours. Something asked
 * for longer ago than this may have been made under a key the provider
 * has forgotten: before making it, the worker looks for it.
 */
export const KEY_LIFETIME_MS = 23 * 60 * 60_000;

/** Stripe's answer while another request with the same key is still under way. */
export const KEY_IN_USE = 'idempotency_key_in_use';

/** The error's own words, for the log and the database; never a secret. */
export function reasonOf(error: unknown): string {
  if (error instanceof ProviderError) {
    return `${error.kind}${error.code === null ? '' : ` ${error.code}`}: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * The provider refused for good: nothing was made, and asking again with
 * the same request is refused again. A key still in use is not a refusal.
 */
export function isRefusal(error: unknown): error is ProviderError {
  return error instanceof ProviderError && error.kind === 'rejected' && error.code !== KEY_IN_USE;
}
