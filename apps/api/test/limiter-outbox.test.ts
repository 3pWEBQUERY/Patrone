import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { EMAIL_QUEUE, type EmailJob } from '@aera/email/jobs';
import { createLimiter } from '../src/auth/limiter.js';
import { createQueueOutbox } from '../src/email-outbox.js';
import { testConfig, unreachableRedis } from './helpers.js';

let redis: Redis;
const prefix = `aera:test:${crypto.randomUUID()}:`;

beforeAll(() => {
  redis = new Redis(testConfig().redisUrl, { maxRetriesPerRequest: 1 });
});

afterAll(async () => {
  await redis.quit();
});

describe('the sign-in limiter', () => {
  it('allows up to the limit, then names the wait', async () => {
    const limiter = createLimiter(redis, prefix);
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await limiter.hit('ip:a', 3, 600));
    expect(results.slice(0, 3)).toEqual([{ allowed: true }, { allowed: true }, { allowed: true }]);
    const refused = results[3];
    expect(refused?.allowed).toBe(false);
    if (refused?.allowed === false) {
      expect(refused.retryAfterSeconds).toBeGreaterThan(590);
      expect(refused.retryAfterSeconds).toBeLessThanOrEqual(600);
    }
    // Every counter expires with its window.
    expect(await redis.ttl(`${prefix}ip:a`)).toBeGreaterThan(0);
  });

  it('counts each key on its own', async () => {
    const limiter = createLimiter(redis, prefix);
    await limiter.hit('ip:b', 1, 600);
    expect((await limiter.hit('ip:b', 1, 600)).allowed).toBe(false);
    expect((await limiter.hit('ip:c', 1, 600)).allowed).toBe(true);
  });

  it('fails closed when Redis cannot count', async () => {
    await redis.hset(`${prefix}broken`, 'field', 'value');
    await expect(createLimiter(redis, prefix).hit('broken', 5, 600)).rejects.toThrow(/WRONGTYPE/);
    const offline = unreachableRedis();
    await expect(createLimiter(offline, prefix).hit('ip:d', 5, 600)).rejects.toThrow();
    offline.disconnect();
  });
});

describe('the e-mail outbox', () => {
  const queuePrefix = `aera-test-${crypto.randomUUID()}`;
  const job: EmailJob = {
    kind: 'sign_in_link',
    to: 'lea@example.test',
    locale: 'de-CH',
    url: 'http://aera.localhost:3000/anmelden/link#token=abc',
    validMinutes: 15,
  };

  it('puts a checked job into the worker’s queue', async () => {
    const connection = new Redis(testConfig().redisUrl, { maxRetriesPerRequest: 1 });
    const outbox = createQueueOutbox(connection, { prefix: queuePrefix });
    const queue = new Queue(EMAIL_QUEUE, { connection, prefix: queuePrefix });
    try {
      await outbox.send(job);
      const [queued] = await queue.getJobs(['waiting']);
      expect(queued?.name).toBe('sign_in_link');
      expect(queued?.data).toEqual(job);
      expect(queued?.opts).toMatchObject({
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: true,
        removeOnFail: { age: 86_400 },
      });

      await expect(outbox.send({ ...job, to: 'keine-adresse' })).rejects.toThrow();
      await expect(outbox.send({ ...job, url: 'javascript:alert(1)' })).rejects.toThrow();
      expect(await queue.count()).toBe(1);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await outbox.close();
      await connection.quit();
    }
  });
});
