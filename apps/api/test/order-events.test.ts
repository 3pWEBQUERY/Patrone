import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadApiConfig } from '@aera/config';
import { encodeMembershipChanged, encodeOrderChanged } from '@aera/payments';
import { createRedisMembershipEvents, createRedisOrderEvents } from '../src/order-events.js';
import { unreachableRedis } from './helpers.js';

const redisUrl = loadApiConfig().redisUrl;
let publisher: Redis;

beforeAll(() => {
  publisher = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
});

afterAll(async () => {
  await publisher.quit();
});

function capture() {
  const lines: string[] = [];
  const { log } = Fastify({
    logger: { level: 'warn', stream: { write: (line: string) => void lines.push(line) } },
  });
  return { log, logged: () => lines.join('') };
}

describe('what the worker says about orders, as an API instance hears it', () => {
  it('reaches the listeners of that order only, until they stop', async () => {
    const channel = `aera:test:${randomUUID()}:orders`;
    const { log, logged } = capture();
    const events = createRedisOrderEvents(new Redis(redisUrl, { lazyConnect: true }), channel, log);
    const creatorId = randomUUID();
    const [mine, other] = [randomUUID(), randomUUID()];
    const heard: string[] = [];
    try {
      const stopFirst = await events.listen(mine, () => void heard.push('first'));
      const stopSecond = await events.listen(mine, () => void heard.push('second'));
      await events.listen(other, () => void heard.push('other'));

      await publisher.publish(channel, encodeOrderChanged({ creatorId, orderId: mine }));
      await expect.poll(() => [...heard].sort()).toEqual(['first', 'second']);

      // A message that is not an order event is only logged.
      await publisher.publish(channel, 'kein-ereignis');
      await expect.poll(logged).toContain('not an order event');

      stopFirst();
      stopFirst();
      // Listening anew after the last stop, then the old stop again: the new listener stays.
      stopSecond();
      await events.listen(mine, () => void heard.push('third'));
      stopSecond();
      heard.length = 0;
      await publisher.publish(channel, encodeOrderChanged({ creatorId, orderId: mine }));
      await publisher.publish(channel, encodeOrderChanged({ creatorId, orderId: other }));
      await expect.poll(() => [...heard].sort()).toEqual(['other', 'third']);
    } finally {
      events.close();
    }
  });

  it('tells the caller when Redis cannot be heard, and tries again next time', async () => {
    const { log, logged } = capture();
    // A connection that fails once, then works; and that reports a lost connection.
    let attempts = 0;
    const subscriber = Object.assign(new EventEmitter(), {
      subscribe: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('Connection is closed.');
        return 1;
      },
      disconnect: () => undefined,
    });
    const events = createRedisOrderEvents(subscriber as unknown as Redis, 'aera:test:orders', log);
    await expect(events.listen(randomUUID(), () => undefined)).rejects.toThrow('closed');
    await expect(events.listen(randomUUID(), () => undefined)).resolves.toBeTypeOf('function');
    await events.listen(randomUUID(), () => undefined);
    expect(attempts).toBe(2);
    subscriber.emit('error', new Error('ECONNRESET'));
    expect(logged()).toContain('order events: Redis connection failed');
    expect(logged()).toContain('ECONNRESET');
    events.close();
  });

  it('stops at once on an address that cannot be reached', async () => {
    const { log } = capture();
    const events = createRedisOrderEvents(unreachableRedis(), 'aera:test:orders', log);
    await expect(events.listen(randomUUID(), () => undefined)).rejects.toThrow();
    events.close();
  });
});

describe('what the worker says about memberships, as an API instance hears it', () => {
  it('reaches the listeners of that membership, and only from its own channel', async () => {
    const { log, logged } = capture();
    const channel = 'aera:test:memberships';
    const subscriber = Object.assign(new EventEmitter(), {
      subscribe: async () => 1,
      disconnect: () => undefined,
    });
    const events = createRedisMembershipEvents(subscriber as unknown as Redis, channel, log);
    const creatorId = randomUUID();
    const subscriptionId = randomUUID();
    const heard: string[] = [];
    await events.listen(subscriptionId, () => void heard.push('mine'));

    // The same event on another channel is not this one's business.
    subscriber.emit(
      'message',
      'aera:test:orders',
      encodeMembershipChanged({ creatorId, subscriptionId }),
    );
    expect(heard).toEqual([]);

    // A message that is not a membership event is only logged.
    subscriber.emit('message', channel, encodeOrderChanged({ creatorId, orderId: subscriptionId }));
    expect(heard).toEqual([]);
    expect(logged()).toContain('message on the membership channel that is not a membership event');

    subscriber.emit('message', channel, encodeMembershipChanged({ creatorId, subscriptionId }));
    expect(heard).toEqual(['mine']);
    events.close();
  });
});
