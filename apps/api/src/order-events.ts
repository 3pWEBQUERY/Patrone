import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { decodeOrderChanged } from '@aera/payments';

/**
 * What the worker says about orders, heard by this API instance (M-10).
 * One Redis connection subscribes to the one channel; the listeners of an
 * order are kept here, so a message reaches only the pages that wait for it.
 */
export interface OrderEvents {
  /**
   * Calls `listener` whenever the worker reports that the order changed.
   * Resolves once the channel is heard, so a look at the order after it
   * misses nothing; returns the function that stops listening.
   */
  listen(orderId: string, listener: () => void): Promise<() => void>;
  /** Stops hearing the channel; for the shutdown of the API. */
  close(): void;
}

export function createRedisOrderEvents(
  subscriber: Redis,
  channel: string,
  log: FastifyBaseLogger,
): OrderEvents {
  const listeners = new Map<string, Set<() => void>>();
  let subscribed: Promise<unknown> | null = null;

  subscriber.on('message', (from: string, message: string) => {
    if (from !== channel) return;
    const event = decodeOrderChanged(message);
    if (event === null) {
      log.warn({ channel }, 'message on the order channel that is not an order event');
      return;
    }
    for (const listener of listeners.get(event.orderId) ?? []) listener();
  });
  // Without this, a lost connection would end the process; ioredis connects
  // again and subscribes anew by itself. What is said meanwhile is lost; the
  // pages look at their orders again by themselves.
  subscriber.on('error', (error: Error) => {
    log.warn({ reason: error.message }, 'order events: Redis connection failed');
  });

  return {
    async listen(orderId, listener) {
      subscribed ??= subscriber.subscribe(channel).catch((error: unknown) => {
        subscribed = null;
        throw error;
      });
      await subscribed;
      let held = listeners.get(orderId);
      if (held === undefined) {
        held = new Set();
        listeners.set(orderId, held);
      }
      const set = held;
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(orderId) === set) listeners.delete(orderId);
      };
    },
    close() {
      listeners.clear();
      subscriber.disconnect();
    },
  };
}
