import {
  FraudWarningMismatch,
  recordFraudWarning,
  type Database,
  type ProviderEventRow,
} from '@aera/db';
import type { PaymentProvider } from '@aera/payments';
import type { Logger } from 'pino';
import type { CheckoutHandled } from './checkout.js';

/**
 * Early fraud warnings of Stripe Radar (section 27; F-75, point 4): the
 * fan's card issuer reports a payment as fraud, often weeks before a
 * dispute. The worker records each warning with the payment it is about,
 * for the admin's overview «Betrugsverdacht». Nothing is booked, refunded
 * or held on it: what to do is a person's decision.
 *
 * Stripe sends `created` when the issuer reports, and `updated` when the
 * warning stops being actionable (the payment was disputed or fully
 * refunded). Like the other events, they carry only the warning's id; the
 * worker reads the warning as it is now, so their order does not matter.
 */

export interface FraudWarningDeps {
  readonly db: Database;
  readonly provider: PaymentProvider;
  readonly logger: Logger;
}

const FRAUD_WARNING_EVENT_PREFIX = 'v1.radar.early_fraud_warning.';

/** `v1.radar.early_fraud_warning.created` and `.updated`. */
export function isFraudWarningEvent(type: string): boolean {
  return type.startsWith(FRAUD_WARNING_EVENT_PREFIX);
}

const processed = (note: string): CheckoutHandled => ({ outcome: 'processed', note });
const ignored = (note: string): CheckoutHandled => ({ outcome: 'ignored', note });

/** Records the warning an event names; one about a payment of somebody else is ignored. */
export async function fraudWarningEvent(
  deps: FraudWarningDeps,
  event: ProviderEventRow,
): Promise<CheckoutHandled> {
  // Aera's payments are the platform's own; a connected account takes none.
  if (event.accountId !== null) return ignored('Not about a payment of the platform');
  if (event.relatedObjectId === null) return ignored('The event names no early fraud warning');
  const warning = await deps.provider.retrieveFraudWarning(event.relatedObjectId);
  if (warning.paymentId === null) return ignored('The warning names no payment');
  const payment = await deps.db.reversals.paymentByProviderPayment(warning.paymentId);
  if (payment === null) return ignored('Not a payment of Aera');
  const tenant = deps.db.forCreator(payment.creatorId);
  const log = {
    eventId: event.id,
    creatorId: payment.creatorId,
    paymentId: payment.paymentId,
    providerWarningId: warning.id,
  };
  try {
    const recorded = await recordFraudWarning(tenant, {
      paymentId: payment.paymentId,
      providerWarningId: warning.id,
      fraudType: warning.fraudType,
      actionable: warning.actionable,
      warnedAt: warning.createdAt,
    });
    if (recorded.created) {
      deps.logger.warn({ ...log, fraudType: warning.fraudType }, 'early fraud warning recorded');
      return processed('Early fraud warning recorded');
    }
    return processed(
      recorded.warning.actionable
        ? 'Early fraud warning known; a refund can still prevent a dispute'
        : 'Early fraud warning known; no longer actionable',
    );
  } catch (error) {
    if (!(error instanceof FraudWarningMismatch)) throw error;
    deps.logger.error(log, 'early fraud warning names another payment than recorded');
    return ignored('Needs a look by hand: the warning names another payment than recorded');
  }
}
