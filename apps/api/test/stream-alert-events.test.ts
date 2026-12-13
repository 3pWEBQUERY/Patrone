import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadApiConfig } from '@aera/config';
import {
  encodeStreamAlertRaised,
  encodeStreamSourceChanged,
  type StreamAlertEvent,
} from '@aera/payments';
import { createRedisStreamAlertEvents } from '../src/stream-alert-events.js';
import { unreachableRedis } from './helpers.js';

/**
 * Word about stream alerts between the worker and the API instances
 * (section 25, F-74): a new alert, a renewed link, saved settings.
 */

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

describe('what is said about stream alerts, as an API instance hears it', () => {
  it('reaches the sources of that page only, until they stop', async () => {
    const channel = `aera:test:${randomUUID()}:stream-alerts`;
    const { log, logged } = capture();
    const events = createRedisStreamAlertEvents(
      publisher,
      new Redis(redisUrl, { lazyConnect: true }),
      channel,
      log,
    );
    const [page, otherPage] = [randomUUID(), randomUUID()];
    const heard: StreamAlertEvent[] = [];
    const elsewhere: StreamAlertEvent[] = [];
    try {
      const stop = await events.listen(page, (event) => void heard.push(event));
      await events.listen(otherPage, (event) => void elsewhere.push(event));

      // Said by this instance: heard by itself too, over the channel.
      const alertId = randomUUID();
      await events.raised({ creatorId: page, alertId });
      await events.changed({ creatorId: page, change: 'link' });
      await expect
        .poll(() => heard)
        .toEqual([
          { type: 'raised', creatorId: page, alertId },
          { type: 'changed', creatorId: page, change: 'link' },
        ]);
      expect(elsewhere).toEqual([]);

      // A message that is not an event is only logged.
      await publisher.publish(channel, 'kein-ereignis');
      await expect.poll(logged).toContain('not a stream alert event');

      stop();
      stop();
      await publisher.publish(
        channel,
        encodeStreamSourceChanged({ creatorId: page, change: 'settings' }),
      );
      await publisher.publish(
        channel,
        encodeStreamAlertRaised({ creatorId: otherPage, alertId: randomUUID() }),
      );
      await expect.poll(() => elsewhere).toHaveLength(1);
      expect(heard).toHaveLength(2);
    } finally {
      events.close();
    }
  });

  it('hears its own channel only, tells the caller when Redis cannot be heard, and tries again', async () => {
    const { log, logged } = capture();
    let attempts = 0;
    const subscriber = Object.assign(new EventEmitter(), {
      subscribe: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('Connection is closed.');
        return 1;
      },
      disconnect: () => undefined,
    });
    const channel = 'aera:test:stream-alerts';
    const events = createRedisStreamAlertEvents(
      publisher,
      subscriber as unknown as Redis,
      channel,
      log,
    );
    const creatorId = randomUUID();
    const heard: string[] = [];
    await expect(events.listen(creatorId, () => undefined)).rejects.toThrow('closed');
    await events.listen(creatorId, (event) => void heard.push(event.type));
    expect(attempts).toBe(2);

    const raised = encodeStreamAlertRaised({ creatorId, alertId: randomUUID() });
    subscriber.emit('message', 'aera:test:orders', raised);
    expect(heard).toEqual([]);
    subscriber.emit('message', channel, raised);
    expect(heard).toEqual(['raised']);

    subscriber.emit('error', new Error('ECONNRESET'));
    expect(logged()).toContain('stream alert events: Redis connection failed');
    expect(logged()).toContain('ECONNRESET');
    events.close();
  });

  it('stops at once on an address that cannot be reached', async () => {
    const { log } = capture();
    const events = createRedisStreamAlertEvents(
      publisher,
      unreachableRedis(),
      'aera:test:stream-alerts',
      log,
    );
    await expect(events.listen(randomUUID(), () => undefined)).rejects.toThrow();
    events.close();
  });
});
