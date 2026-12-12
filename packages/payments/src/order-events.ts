/**
 * Word from the worker to the API that an order changed (section 19, M-10):
 * the buyer's browser lifts the frosted glass as soon as the payment is
 * booked, without a reload.
 *
 * It goes over Redis pub/sub, which keeps nothing: a message that nobody
 * hears is gone. The message therefore names the order and nothing else;
 * the API reads where it stands afresh, through the buyer check, and looks
 * again now and then by itself.
 */

/** The one channel; every API instance hears every order. */
export const ORDER_EVENTS_CHANNEL = 'aera:orders:changed';

export interface OrderChanged {
  readonly creatorId: string;
  readonly orderId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeOrderChanged(event: OrderChanged): string {
  return JSON.stringify({ creatorId: event.creatorId, orderId: event.orderId });
}

/** The event in a message, or null for a message that is not one. */
export function decodeOrderChanged(message: string): OrderChanged | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { creatorId, orderId } = value as Record<string, unknown>;
  if (typeof creatorId !== 'string' || !UUID.test(creatorId)) return null;
  if (typeof orderId !== 'string' || !UUID.test(orderId)) return null;
  return { creatorId, orderId };
}
