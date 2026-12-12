/**
 * Word from the worker to the API that a membership changed (section 20):
 * the fan's browser opens what belongs to the tier as soon as the first
 * payment is booked, and the studio sees a new member, without a reload.
 *
 * Like the word about orders it goes over Redis pub/sub, which keeps
 * nothing. The message therefore names the membership and nothing else; the
 * API reads where it stands afresh, through the member check.
 */

/** The one channel; every API instance hears every membership. */
export const MEMBERSHIP_EVENTS_CHANNEL = 'aera:memberships:changed';

export interface MembershipChanged {
  readonly creatorId: string;
  readonly subscriptionId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeMembershipChanged(event: MembershipChanged): string {
  return JSON.stringify({ creatorId: event.creatorId, subscriptionId: event.subscriptionId });
}

/** The event in a message, or null for a message that is not one. */
export function decodeMembershipChanged(message: string): MembershipChanged | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { creatorId, subscriptionId } = value as Record<string, unknown>;
  if (typeof creatorId !== 'string' || !UUID.test(creatorId)) return null;
  if (typeof subscriptionId !== 'string' || !UUID.test(subscriptionId)) return null;
  return { creatorId, subscriptionId };
}
