import { UUID } from './ids.js';

/**
 * Word that a conversation of the inbox changed (section 24, F-73 point
 * 10): a message came in, a paid message was opened, answered, refunded or
 * expired. The worker and every API instance say it; every API instance
 * hears it and tells the studio and the fan whose page is open.
 *
 * It goes over Redis pub/sub, which keeps nothing: a message that nobody
 * hears is gone, and the pages read the inbox afresh when they load. The
 * message therefore names the conversation and its two sides and nothing
 * of its content; whoever is told reads it again through the access check.
 */

/** The one channel; every API instance hears every conversation. */
export const INBOX_EVENTS_CHANNEL = 'aera:inbox:changed';

export interface InboxChanged {
  readonly creatorId: string;
  readonly conversationId: string;
  /** The fan of the conversation, whose own inbox spans every page. */
  readonly fanId: string;
}

export function encodeInboxChanged(event: InboxChanged): string {
  return JSON.stringify({
    creatorId: event.creatorId,
    conversationId: event.conversationId,
    fanId: event.fanId,
  });
}

/** The event in a message, or null for a message that is not one. */
export function decodeInboxChanged(message: string): InboxChanged | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { creatorId, conversationId, fanId } = value as Record<string, unknown>;
  for (const id of [creatorId, conversationId, fanId]) {
    if (typeof id !== 'string' || !UUID.test(id)) return null;
  }
  return {
    creatorId: creatorId as string,
    conversationId: conversationId as string,
    fanId: fanId as string,
  };
}
