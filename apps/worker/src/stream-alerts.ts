import type { Logger } from 'pino';
import { raiseStreamAlert, streamAlertSettingsOf, type Database, type TenantDb } from '@aera/db';
import { raisesAlert, type StreamAlertSource } from '@aera/domain';
import type { StreamAlertRaised } from '@aera/payments';

/**
 * Stream alerts (section 25, F-74 point 2): once a payment is booked, the
 * worker raises the alert of a tip from the minimum on, of a post or
 * product bought, or of a membership's first payment, and tells the API.
 * Messages and attachments raise none; a refund later takes nothing back.
 *
 * A page whose browser source has no link yet gets no alert: nobody could
 * see it. Whether an open source may show it (page locked, «Stream» off)
 * the one access check decides when the API sends it.
 *
 * An alert is a show on the stream, never part of the payment: it is the
 * last step after a payment, and an alert that fails is logged, never a
 * reason to handle the payment again.
 */

export interface StreamAlertDeps {
  readonly db: Pick<Database, 'exchangeRates'>;
  /** Tells the API that a page has a new alert (aera:stream-alerts:changed). */
  readonly streamAlertEvents: { changed(event: StreamAlertRaised): Promise<void> };
  readonly logger: Logger;
  readonly now: () => Date;
}

export type StreamAlertOutcome =
  /** Raised now and announced. */
  | 'raised'
  /** Raised before for this payment (an event delivered twice). */
  | 'raised_before'
  /** The page has no link for a browser source. */
  | 'no_source'
  /** The trigger is off, or a tip below the minimum. */
  | 'not_raised'
  /** Something failed; logged. */
  | 'failed';

/** Raises and announces the alert of one booked payment, when it raises one. */
export async function raiseAlertOf(
  deps: StreamAlertDeps,
  tenant: TenantDb,
  paymentId: string,
  source: StreamAlertSource,
  log: Record<string, unknown>,
): Promise<StreamAlertOutcome> {
  try {
    const creator = await tenant.creator.findUniqueOrThrow({
      where: { id: tenant.creatorId },
      select: { currency: true },
    });
    const { settings, linkIssuedAt } = await streamAlertSettingsOf(tenant, creator.currency.trim());
    if (linkIssuedAt === null) return 'no_source';
    const rates =
      source.kind === 'tip' && source.currency !== settings.minTipCurrency
        ? await deps.db.exchangeRates.latest()
        : null;
    if (!raisesAlert(settings, source, rates)) return 'not_raised';
    const { alert, created } = await raiseStreamAlert(tenant, {
      kind: source.kind,
      paymentId,
      at: deps.now(),
    });
    if (!created) return 'raised_before';
    await announce(deps, { creatorId: tenant.creatorId, alertId: alert.id }, log);
    return 'raised';
  } catch (error) {
    deps.logger.error(
      { ...log, paymentId, reason: error instanceof Error ? error.message : String(error) },
      'stream alert not raised',
    );
    return 'failed';
  }
}

/**
 * Tells the API's open sources. The alert stands either way: should Redis
 * fail, a source finds it at its next look.
 */
async function announce(
  deps: StreamAlertDeps,
  event: StreamAlertRaised,
  log: Record<string, unknown>,
): Promise<void> {
  try {
    await deps.streamAlertEvents.changed(event);
  } catch (error) {
    deps.logger.warn(
      {
        ...log,
        alertId: event.alertId,
        reason: error instanceof Error ? error.message : String(error),
      },
      'stream alert not announced',
    );
  }
}
