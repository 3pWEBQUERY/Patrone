import type { Redis } from 'ioredis';

/**
 * WebAuthn challenges live in Redis for a few minutes and work once: taking
 * one deletes it in the same step (GETDEL), so a signed answer cannot be
 * replayed.
 *
 * A scope ties a challenge to its purpose and, where there is one, to the
 * session that asked for it.
 */
export interface Challenges {
  put(scope: string, challenge: string): Promise<void>;
  /** True exactly once for a challenge that was put and has not expired. */
  take(scope: string, challenge: string): Promise<boolean>;
}

export const CHALLENGE_TTL_SECONDS = 5 * 60;

export function createChallenges(redis: Redis, prefix: string): Challenges {
  const key = (scope: string, challenge: string) => `${prefix}${scope}:${challenge}`;
  return {
    async put(scope, challenge) {
      await redis.set(key(scope, challenge), '1', 'EX', CHALLENGE_TTL_SECONDS);
    },
    async take(scope, challenge) {
      return (await redis.getdel(key(scope, challenge))) !== null;
    },
  };
}
