import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { isUuid } from '@aera/db';

/**
 * Word that something changed in a page's chat channels (F-98 point 1),
 * between every instance of the API and the open pages: a message was
 * written, edited or deleted. Whoever hears it reads the message again
 * through the one access check; only ids go over it.
 *
 * It goes over Redis pub/sub, which keeps nothing: what is said while a page
 * is not listening is gone, and the page reads its channel afresh when it
 * opens or hears again.
 */

/** The one channel of Redis; every API instance hears every page. */
export const CHANNEL_EVENTS_CHANNEL = 'aera:channels:changed';

export interface ChannelChanged {
  readonly creatorId: string;
  readonly channelId: string;
  readonly messageId: string;
  /** The message a thread answer answers; null for a message of the channel. */
  readonly parentId: string | null;
}

export function encodeChannelChanged(event: ChannelChanged): string {
  return JSON.stringify({
    creatorId: event.creatorId,
    channelId: event.channelId,
    messageId: event.messageId,
    parentId: event.parentId,
  });
}

/** The event in a message, or null for a message that is not one. */
export function decodeChannelChanged(message: string): ChannelChanged | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { creatorId, channelId, messageId, parentId } = value as Record<string, unknown>;
  for (const id of [creatorId, channelId, messageId]) {
    if (typeof id !== 'string' || !isUuid(id)) return null;
  }
  if (parentId !== null && (typeof parentId !== 'string' || !isUuid(parentId))) return null;
  return {
    creatorId: creatorId as string,
    channelId: channelId as string,
    messageId: messageId as string,
    parentId: parentId as string | null,
  };
}

export interface ChannelEvents {
  /** This instance stored a change; every instance hears it, this one too. */
  say(event: ChannelChanged): Promise<void>;
  /**
   * Calls `listener` with each change in the channels of this creator.
   * Resolves once the channel of Redis is heard; returns the function that
   * stops listening.
   */
  listen(creatorId: string, listener: (event: ChannelChanged) => void): Promise<() => void>;
  close(): void;
}

export function createRedisChannelEvents(
  publisher: Redis,
  subscriber: Redis,
  channel: string,
  log: FastifyBaseLogger,
): ChannelEvents {
  const listeners = new Map<string, Set<(event: ChannelChanged) => void>>();
  let subscribed: Promise<unknown> | null = null;

  subscriber.on('message', (from: string, message: string) => {
    if (from !== channel) return;
    const event = decodeChannelChanged(message);
    if (event === null) {
      log.warn({ channel }, 'message on the channel events that is not a channel event');
      return;
    }
    for (const listener of listeners.get(event.creatorId) ?? []) listener(event);
  });
  // ioredis connects and subscribes again by itself; what is said meanwhile is lost.
  subscriber.on('error', (error: Error) => {
    log.warn({ reason: error.message }, 'channel events: Redis connection failed');
  });

  return {
    async say(event) {
      await publisher.publish(channel, encodeChannelChanged(event));
    },
    async listen(creatorId, listener) {
      subscribed ??= subscriber.subscribe(channel).catch((error: unknown) => {
        subscribed = null;
        throw error;
      });
      await subscribed;
      let held = listeners.get(creatorId);
      if (held === undefined) {
        held = new Set();
        listeners.set(creatorId, held);
      }
      const set = held;
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(creatorId) === set) listeners.delete(creatorId);
      };
    },
    close() {
      listeners.clear();
      subscriber.disconnect();
    },
  };
}
