import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

/**
 * Where the API and the worker keep their locks, under the API's key
 * prefix (`aera:`): both hold the same lock on a membership, so that the
 * worker cancelling it for a page that runs out (section 20a) and a member
 * acting on it never run at once.
 */
export const ACTION_LOCK_PREFIX = 'aera:action:';

/** The lock on one membership: its actions, and the worker's changes for a closure. */
export function membershipLockKey(subscriptionId: string): string {
  return `membership:${subscriptionId}`;
}

/**
 * One action at a time on one thing, across every API and worker process:
 * a member who clicks twice, or acts in two tabs, does not pause or cancel
 * twice (section 20). Also notes what a later request should finish once,
 * e.g. the e-mail about a change that waits for its payment.
 */
export interface ActionLocks {
  /**
   * Runs `work` while this request holds `key`, for at most `seconds`;
   * `{ held: false }` if another request holds it.
   */
  hold<T>(
    key: string,
    seconds: number,
    work: () => Promise<T>,
  ): Promise<{ readonly held: true; readonly value: T } | { readonly held: false }>;
  /** Notes a value under `key` for `seconds`, replacing an earlier one. */
  note(key: string, value: string, seconds: number): Promise<void>;
  /** Whether `value` is noted under `key`; true once, as it is dropped in the same step. */
  take(key: string, value: string): Promise<boolean>;
}

// Drops the key only if it still holds this value: a lock this request
// holds, or a note not yet taken.
const DROP_IF = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

export function createRedisActionLocks(redis: Redis, prefix: string): ActionLocks {
  return {
    async hold(key, seconds, work) {
      const name = `${prefix}lock:${key}`;
      const token = randomUUID();
      const taken = await redis.set(name, token, 'EX', seconds, 'NX');
      if (taken !== 'OK') return { held: false };
      try {
        return { held: true, value: await work() };
      } finally {
        await redis.eval(DROP_IF, 1, name, token);
      }
    },
    async note(key, value, seconds) {
      await redis.set(`${prefix}note:${key}`, value, 'EX', seconds);
    },
    async take(key, value) {
      return (await redis.eval(DROP_IF, 1, `${prefix}note:${key}`, value)) === 1;
    },
  };
}
