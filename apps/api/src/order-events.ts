import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { decodeMembershipChanged, decodeOrderChanged } from '@aera/payments';

/**
 * What the worker says about orders and memberships, heard by this API
 * instance (M-10). One Redis connection subscribes to one channel; the
 * listeners of each order or membership are kept here, so a message reaches
 * only the pages that wait for it.
 */
export interface ChangeEvents {
  /**
   * Calls `listener` whenever the worker reports that the order or
   * membership `id` changed. Resolves once the channel is heard, so a look
   * at it after this misses nothing; returns the function that stops
   * listening.
   */
  listen(id: string, listener: () => void): Promise<() => void>;
  /** Stops hearing the channel; for the shutdown of the API. */
  close(): void;
}

/** What the worker says about orders. */
export type OrderEvents = ChangeEvents;
/** What the worker says about memberships (section 20). */
export type MembershipEvents = ChangeEvents;

/**
 * Hears one channel. `idOf` reads the id a message is about, or null for a
 * message that is not one of this channel's; `what` names it in the log.
 */
export function createRedisChangeEvents(
  subscriber: Redis,
  channel: string,
  idOf: (message: string) => string | null,
  what: 'order' | 'membership',
  log: FastifyBaseLogger,
): ChangeEvents {
  const listeners = new Map<string, Set<() => void>>();
  let subscribed: Promise<unknown> | null = null;

  subscriber.on('message', (from: string, message: string) => {
    if (from !== channel) return;
    const id = idOf(message);
    if (id === null) {
      const event = what === 'order' ? 'an order event' : 'a membership event';
      log.warn({ channel }, `message on the ${what} channel that is not ${event}`);
      return;
    }
    for (const listener of listeners.get(id) ?? []) listener();
  });
  // Without this, a lost connection would end the process; ioredis connects
  // again and subscribes anew by itself. What is said meanwhile is lost; the
  // pages look again by themselves.
  subscriber.on('error', (error: Error) => {
    log.warn({ reason: error.message }, `${what} events: Redis connection failed`);
  });

  return {
    async listen(id, listener) {
      subscribed ??= subscriber.subscribe(channel).catch((error: unknown) => {
        subscribed = null;
        throw error;
      });
      await subscribed;
      let held = listeners.get(id);
      if (held === undefined) {
        held = new Set();
        listeners.set(id, held);
      }
      const set = held;
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(id) === set) listeners.delete(id);
      };
    },
    close() {
      listeners.clear();
      subscriber.disconnect();
    },
  };
}

export function createRedisOrderEvents(
  subscriber: Redis,
  channel: string,
  log: FastifyBaseLogger,
): OrderEvents {
  return createRedisChangeEvents(
    subscriber,
    channel,
    (message) => decodeOrderChanged(message)?.orderId ?? null,
    'order',
    log,
  );
}

export function createRedisMembershipEvents(
  subscriber: Redis,
  channel: string,
  log: FastifyBaseLogger,
): MembershipEvents {
  return createRedisChangeEvents(
    subscriber,
    channel,
    (message) => decodeMembershipChanged(message)?.subscriptionId ?? null,
    'membership',
    log,
  );
}
