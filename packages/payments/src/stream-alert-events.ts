/**
 * Word to the API that a page has a new stream alert (section 25, F-74):
 * from the worker once a payment is booked, and from the API itself for a
 * test of the studio. Every API instance hears it and wakes the browser
 * sources it holds for that page.
 *
 * Like the word about orders it goes over Redis pub/sub, which keeps
 * nothing. The message therefore names the page and the alert and nothing
 * else: no amount, no message, no person. The API reads what a source
 * shows afresh, and its sources look again now and then by themselves.
 */

/** The one channel; every API instance hears every page's alerts. */
export const STREAM_ALERT_EVENTS_CHANNEL = 'aera:stream-alerts:changed';

export interface StreamAlertRaised {
  readonly creatorId: string;
  readonly alertId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeStreamAlertRaised(event: StreamAlertRaised): string {
  return JSON.stringify({ creatorId: event.creatorId, alertId: event.alertId });
}

/** The event in a message, or null for a message that is not one. */
export function decodeStreamAlertRaised(message: string): StreamAlertRaised | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { creatorId, alertId } = value as Record<string, unknown>;
  if (typeof creatorId !== 'string' || !UUID.test(creatorId)) return null;
  if (typeof alertId !== 'string' || !UUID.test(alertId)) return null;
  return { creatorId, alertId };
}
