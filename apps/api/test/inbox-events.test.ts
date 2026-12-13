import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadApiConfig } from '@aera/config';
import { encodeInboxChanged, type InboxChanged } from '@aera/email/inbox-events';
import { INBOX_QUEUE, inboxNotifyJobId } from '@aera/email/jobs';
import { createRedisInboxEvents } from '../src/inbox-events.js';
import { createQueueInboxJobs } from '../src/inbox-jobs.js';
import { unreachableRedis } from './helpers.js';

/**
 * Word about the inbox between the instances (section 24, F-73 point 10)
 * and the e-mail jobs after a message (F-73 point 9).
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

const change = (creatorId: string, fanId: string): InboxChanged => ({
  creatorId,
  fanId,
  conversationId: randomUUID(),
});

describe('what is said about conversations, as an API instance hears it', () => {
  it('reaches the team of that page and that fan, until they stop', async () => {
    const channel = `aera:test:${randomUUID()}:inbox`;
    const { log, logged } = capture();
    const events = createRedisInboxEvents(
      publisher,
      new Redis(redisUrl, { lazyConnect: true }),
      channel,
      log,
    );
    const [page, otherPage] = [randomUUID(), randomUUID()];
    const [fan, otherFan] = [randomUUID(), randomUUID()];
    const heard: string[] = [];
    try {
      const stopTeam = await events.listen({ creatorId: page }, () => void heard.push('team'));
      await events.listen({ fanId: fan }, () => void heard.push('fan'));
      await events.listen({ creatorId: otherPage }, () => void heard.push('other page'));

      // Said by this instance: heard by itself too, over the channel.
      await events.say(change(page, fan));
      await expect.poll(() => [...heard].sort()).toEqual(['fan', 'team']);

      // A message that is not an inbox event is only logged.
      await publisher.publish(channel, 'kein-ereignis');
      await expect.poll(logged).toContain('not an inbox event');

      stopTeam();
      stopTeam();
      heard.length = 0;
      await publisher.publish(channel, encodeInboxChanged(change(page, otherFan)));
      await publisher.publish(channel, encodeInboxChanged(change(otherPage, fan)));
      await expect.poll(() => [...heard].sort()).toEqual(['fan', 'other page']);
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
    const channel = 'aera:test:inbox';
    const events = createRedisInboxEvents(publisher, subscriber as unknown as Redis, channel, log);
    const creatorId = randomUUID();
    const heard: string[] = [];
    await expect(events.listen({ creatorId }, () => undefined)).rejects.toThrow('closed');
    await events.listen({ creatorId }, () => void heard.push('team'));
    await events.listen({ fanId: randomUUID() }, () => undefined);
    expect(attempts).toBe(2);

    subscriber.emit('message', 'aera:test:orders', encodeInboxChanged(change(creatorId, 'f')));
    expect(heard).toEqual([]);
    subscriber.emit('message', channel, encodeInboxChanged(change(creatorId, randomUUID())));
    expect(heard).toEqual(['team']);

    subscriber.emit('error', new Error('ECONNRESET'));
    expect(logged()).toContain('inbox events: Redis connection failed');
    expect(logged()).toContain('ECONNRESET');
    events.close();
  });

  it('stops at once on an address that cannot be reached', async () => {
    const { log } = capture();
    const events = createRedisInboxEvents(publisher, unreachableRedis(), 'aera:test:inbox', log);
    await expect(events.listen({ fanId: randomUUID() }, () => undefined)).rejects.toThrow();
    events.close();
  });
});

describe('the e-mail jobs after a message', () => {
  it('queues one job per conversation and side on BullMQ while it waits', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    const jobs = createQueueInboxJobs(connection, { prefix });
    const queue = new Queue(INBOX_QUEUE, { connection, prefix });
    try {
      const creatorId = randomUUID();
      const conversationId = randomUUID();
      await jobs.queueNotify({ creatorId, conversationId, to: 'creator' });
      await jobs.queueNotify({ creatorId, conversationId, to: 'creator' });
      await jobs.queueNotify({ creatorId, conversationId, to: 'fan' });
      const waiting = await queue.getJobs(['waiting', 'delayed']);
      expect(
        waiting
          .map((job) => [job.id, job.name, job.data])
          .sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1)),
      ).toEqual([
        [
          inboxNotifyJobId(conversationId, 'creator'),
          'notify',
          { kind: 'notify', creatorId, conversationId, to: 'creator' },
        ],
        [
          inboxNotifyJobId(conversationId, 'fan'),
          'notify',
          { kind: 'notify', creatorId, conversationId, to: 'fan' },
        ],
      ]);
      expect(waiting[0]?.opts).toMatchObject({ attempts: 5, removeOnComplete: true });
      await expect(
        jobs.queueNotify({ creatorId: 'keine-id', conversationId, to: 'fan' }),
      ).rejects.toThrow();
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await jobs.close();
      await connection.quit();
    }
  });
});
