import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import {
  decodeStreamAlertEvent,
  encodeStreamAlertRaised,
  encodeStreamSourceChanged,
  type StreamAlertEvent,
  type StreamAlertRaised,
  type StreamSourceChanged,
} from '@aera/payments';

/**
 * Word about a page's stream alerts (section 25, F-74), between the worker,
 * every instance of the API and the open browser sources.
 *
 * - `raised`: a test of the studio raised an alert (the worker says the same
 *   for a payment).
 * - `changed`: the page's link was renewed or its settings saved; sources of
 *   an old link close, the others load the new look.
 * - `listen`: an open source hears the events of its page.
 *
 * Redis keeps nothing: a source that was not listening reads what it missed
 * from the database when it connects, and looks again on its heartbeat.
 */
export interface StreamAlertEvents {
  raised(event: StreamAlertRaised): Promise<void>;
  changed(event: StreamSourceChanged): Promise<void>;
  /**
   * Calls `listener` with each event of this page. Resolves once the
   * channel is heard; returns the function that stops listening.
   */
  listen(creatorId: string, listener: (event: StreamAlertEvent) => void): Promise<() => void>;
  close(): void;
}

export function createRedisStreamAlertEvents(
  publisher: Redis,
  subscriber: Redis,
  channel: string,
  log: FastifyBaseLogger,
): StreamAlertEvents {
  const listeners = new Map<string, Set<(event: StreamAlertEvent) => void>>();
  let subscribed: Promise<unknown> | null = null;

  subscriber.on('message', (from: string, message: string) => {
    if (from !== channel) return;
    const event = decodeStreamAlertEvent(message);
    if (event === null) {
      log.warn({ channel }, 'message on the stream alert channel that is not a stream alert event');
      return;
    }
    for (const listener of listeners.get(event.creatorId) ?? []) listener(event);
  });
  // ioredis connects and subscribes again by itself; what is said meanwhile is lost.
  subscriber.on('error', (error: Error) => {
    log.warn({ reason: error.message }, 'stream alert events: Redis connection failed');
  });

  return {
    async raised(event) {
      await publisher.publish(channel, encodeStreamAlertRaised(event));
    },
    async changed(event) {
      await publisher.publish(channel, encodeStreamSourceChanged(event));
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
