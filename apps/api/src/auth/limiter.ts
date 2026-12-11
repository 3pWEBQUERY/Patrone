import type { Redis } from 'ioredis';
import { TooManyAttemptsError } from '../errors.js';

/**
 * Counts attempts per key in a fixed window. Used for the sign-in limits per
 * IP, per address and per account.
 *
 * Unlike the general limit per minute, these limits fail closed: when Redis
 * cannot count, the attempt is refused rather than let through.
 */
export interface Limiter {
  hit(key: string, max: number, windowSeconds: number): Promise<LimitResult>;
}

export type LimitResult =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

// Count and expiry in one step, so no key can be left without an expiry.
const HIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }
`;

export function createLimiter(redis: Redis, prefix: string): Limiter {
  return {
    async hit(key, max, windowSeconds) {
      const [count, ttl] = (await redis.eval(HIT, 1, `${prefix}${key}`, windowSeconds)) as [
        number,
        number,
      ];
      if (count <= max) return { allowed: true };
      // TTL rounds to whole seconds; never ask a client to retry "now".
      return { allowed: false, retryAfterSeconds: Math.max(ttl, 1) };
    },
  };
}

const HOUR_SECONDS = 60 * 60;

/** Counts one attempt against an hourly limit; answers 429 once it is reached. */
export async function withinLimit(limiter: Limiter, key: string, max: number): Promise<void> {
  const result = await limiter.hit(key, max, HOUR_SECONDS);
  if (!result.allowed) throw new TooManyAttemptsError(result.retryAfterSeconds);
}
