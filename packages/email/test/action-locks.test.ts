import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTION_LOCK_PREFIX, createRedisActionLocks, membershipLockKey } from '../src/index.js';

// The locks the API and the worker share (sections 20 and 20a), against the
// Redis of the local environment; each run keeps to a prefix of its own.
const redisUrl = process.env.REDIS_URL ?? '';
let connection: Redis;
let prefix: string;

beforeAll(() => {
  if (redisUrl === '') throw new Error('REDIS_URL is not set (see .env.example)');
  connection = new Redis(redisUrl);
  prefix = `aera-test-${randomUUID()}:action:`;
});

afterAll(async () => {
  const keys = await connection.keys(`${prefix}*`);
  if (keys.length > 0) await connection.del(...keys);
  await connection.quit();
});

describe('action locks', () => {
  it('sit under the API’s prefix, one key per membership', () => {
    expect(ACTION_LOCK_PREFIX).toBe('aera:action:');
    expect(membershipLockKey('m1')).toBe('membership:m1');
  });

  it('let one request act at a time and free the key afterwards', async () => {
    const locks = createRedisActionLocks(connection, prefix);
    const key = membershipLockKey(randomUUID());
    const outer = await locks.hold(key, 30, async () => {
      // A second click meanwhile, from another tab or process.
      const inner = await locks.hold(key, 30, async () => 'twice');
      expect(inner).toEqual({ held: false });
      expect(await connection.ttl(`${prefix}lock:${key}`)).toBeGreaterThan(0);
      return 'once';
    });
    expect(outer).toEqual({ held: true, value: 'once' });
    expect(await connection.exists(`${prefix}lock:${key}`)).toBe(0);
    expect(await locks.hold(key, 30, async () => 'again')).toEqual({
      held: true,
      value: 'again',
    });
  });

  it('free the key when the work fails', async () => {
    const locks = createRedisActionLocks(connection, prefix);
    const key = membershipLockKey(randomUUID());
    await expect(
      locks.hold(key, 30, async () => {
        throw new Error('provider down');
      }),
    ).rejects.toThrow('provider down');
    expect(await connection.exists(`${prefix}lock:${key}`)).toBe(0);
  });

  it('leave a lock another request took after this one expired', async () => {
    const locks = createRedisActionLocks(connection, prefix);
    const key = membershipLockKey(randomUUID());
    const name = `${prefix}lock:${key}`;
    const result = await locks.hold(key, 30, async () => {
      // This request's lock ran out and another request holds the key now.
      await connection.set(name, 'someone-else', 'EX', 30);
      return 'late';
    });
    expect(result).toEqual({ held: true, value: 'late' });
    expect(await connection.get(name)).toBe('someone-else');
  });

  it('take a noted value once, and only the latest one', async () => {
    const locks = createRedisActionLocks(connection, prefix);
    const key = `change:${randomUUID()}`;
    expect(await locks.take(key, 'a')).toBe(false);
    await locks.note(key, 'a', 30);
    expect(await connection.ttl(`${prefix}note:${key}`)).toBeGreaterThan(0);
    await locks.note(key, 'b', 30);
    expect(await locks.take(key, 'a')).toBe(false);
    expect(await locks.take(key, 'b')).toBe(true);
    expect(await locks.take(key, 'b')).toBe(false);
  });
});
