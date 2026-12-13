import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import {
  decodeInboxChanged,
  encodeInboxChanged,
  type InboxChanged,
} from '@aera/email/inbox-events';

/**
 * Word that a conversation of the inbox changed (section 24, F-73 point 10),
 * between the worker, every instance of the API and the open pages.
 *
 * - `say`: this instance stored a message, an answer or a read mark; every
 *   instance hears it, this one too, over the one Redis channel.
 * - `listen`: an open page hears the conversations of one side: the team of
 *   a page (`creator`) or a fan across every page (`fan`).
 *
 * Redis keeps nothing: what is said while a page is not listening is gone,
 * and the page reads the inbox afresh when it opens. Only ids go over it.
 */
export interface InboxEvents {
  say(event: InboxChanged): Promise<void>;
  /**
   * Calls `listener` with each change of a conversation of this creator or
   * fan. Resolves once the channel is heard; returns the function that stops
   * listening.
   */
  listen(
    side: { readonly creatorId: string } | { readonly fanId: string },
    listener: (event: InboxChanged) => void,
  ): Promise<() => void>;
  close(): void;
}

const keyOf = (side: { readonly creatorId: string } | { readonly fanId: string }) =>
  'creatorId' in side ? `creator:${side.creatorId}` : `fan:${side.fanId}`;

export function createRedisInboxEvents(
  publisher: Redis,
  subscriber: Redis,
  channel: string,
  log: FastifyBaseLogger,
): InboxEvents {
  const listeners = new Map<string, Set<(event: InboxChanged) => void>>();
  let subscribed: Promise<unknown> | null = null;

  subscriber.on('message', (from: string, message: string) => {
    if (from !== channel) return;
    const event = decodeInboxChanged(message);
    if (event === null) {
      log.warn({ channel }, 'message on the inbox channel that is not an inbox event');
      return;
    }
    for (const key of [keyOf({ creatorId: event.creatorId }), keyOf({ fanId: event.fanId })]) {
      for (const listener of listeners.get(key) ?? []) listener(event);
    }
  });
  // ioredis connects and subscribes again by itself; what is said meanwhile is lost.
  subscriber.on('error', (error: Error) => {
    log.warn({ reason: error.message }, 'inbox events: Redis connection failed');
  });

  return {
    async say(event) {
      await publisher.publish(channel, encodeInboxChanged(event));
    },
    async listen(side, listener) {
      subscribed ??= subscriber.subscribe(channel).catch((error: unknown) => {
        subscribed = null;
        throw error;
      });
      await subscribed;
      const key = keyOf(side);
      let held = listeners.get(key);
      if (held === undefined) {
        held = new Set();
        listeners.set(key, held);
      }
      const set = held;
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(key) === set) listeners.delete(key);
      };
    },
    close() {
      listeners.clear();
      subscriber.disconnect();
    },
  };
}
