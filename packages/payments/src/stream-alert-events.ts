/**
 * Word to the API that a page has a new stream alert (section 25, F-74):
 * from the worker once a payment is booked, and from the API itself for a
 * test of the studio. Every API instance hears it and wakes the browser
 * sources it holds for that page.
 *
 * The API also says over it that a page's link or settings changed, so
 * that every instance closes the sources of an old link and the others
 * load the new colours, picture and sound.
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

/** The page's link was renewed, or its settings saved. */
export interface StreamSourceChanged {
  readonly creatorId: string;
  readonly change: 'link' | 'settings';
}

/** What goes over the channel. */
export type StreamAlertEvent =
  | ({ readonly type: 'raised' } & StreamAlertRaised)
  | ({ readonly type: 'changed' } & StreamSourceChanged);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeStreamAlertRaised(event: StreamAlertRaised): string {
  return JSON.stringify({ creatorId: event.creatorId, alertId: event.alertId });
}

export function encodeStreamSourceChanged(event: StreamSourceChanged): string {
  return JSON.stringify({ creatorId: event.creatorId, change: event.change });
}

function fieldsOf(message: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** The new alert in a message, or null for a message that is not one. */
export function decodeStreamAlertRaised(message: string): StreamAlertRaised | null {
  const event = decodeStreamAlertEvent(message);
  return event?.type === 'raised' ? { creatorId: event.creatorId, alertId: event.alertId } : null;
}

/** Either event in a message, or null for a message that is neither. */
export function decodeStreamAlertEvent(message: string): StreamAlertEvent | null {
  const fields = fieldsOf(message);
  if (fields === null) return null;
  const { creatorId, alertId, change } = fields;
  if (typeof creatorId !== 'string' || !UUID.test(creatorId)) return null;
  if (alertId !== undefined) {
    if (typeof alertId !== 'string' || !UUID.test(alertId) || change !== undefined) return null;
    return { type: 'raised', creatorId, alertId };
  }
  if (change === 'link' || change === 'settings') return { type: 'changed', creatorId, change };
  return null;
}
