import { afterEach, describe, expect, it, vi } from 'vitest';
import { Queue, QueueEvents, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigError } from '@aera/config';
import {
  EMAIL_QUEUE,
  INCOME_QUEUE,
  PAYMENTS_QUEUE,
  QUEUE_PREFIX,
  type EmailJob,
} from '@aera/email';
import type { PaymentProvider } from '@aera/payments';
import { createMemoryProvider } from '@aera/payments/testing';
import { emailIdempotencyKey, startEmailWorker } from '../src/email-worker.js';
import { PAYMENTS_CONCURRENCY } from '../src/payments.js';
import { startWorker, type RunningWorker } from '../src/run.js';

/**
 * The worker against the real Redis and Mailpit from docker-compose.yml.
 * Each test uses a queue prefix of its own, so a worker running locally
 * never takes its jobs.
 */

const mailpit = `http://127.0.0.1:${process.env.MAIL_UI_PORT ?? '8025'}`;
const redisUrl = process.env.REDIS_URL ?? '';

interface Captured {
  readonly lines: string[];
  readonly stream: { write(line: string): void };
}

function captureLog(): Captured {
  const lines: string[] = [];
  return { lines, stream: { write: (line: string) => void lines.push(line) } };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** A queue and its events under a fresh prefix, removed after the test. */
async function testQueue(
  prefix = `aera-test-${randomUUID()}`,
): Promise<{ prefix: string; queue: Queue; events: QueueEvents }> {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(EMAIL_QUEUE, { connection, prefix });
  const events = new QueueEvents(EMAIL_QUEUE, { connection: connection.duplicate(), prefix });
  await events.waitUntilReady();
  cleanups.push(async () => {
    await events.close();
    // The shared queue is left as it is; a test queue is removed.
    if (prefix !== QUEUE_PREFIX) await queue.obliterate({ force: true });
    await queue.close();
    await connection.quit();
  });
  return { prefix, queue, events };
}

async function running(
  env: Record<string, string | undefined>,
  prefix: string | undefined,
  log: Captured,
): Promise<RunningWorker> {
  const worker = await startWorker({
    env,
    logDestination: log.stream,
    ...(prefix === undefined ? {} : { queuePrefix: prefix }),
  });
  cleanups.push(() => worker.stop());
  return worker;
}

function signInMail(to: string, token: string): EmailJob {
  return {
    kind: 'sign_in_link',
    to,
    locale: 'de-CH',
    url: `http://aera.localhost:3000/anmelden/link#token=${token}`,
    validMinutes: 15,
  };
}

async function mailsTo(to: string): Promise<{ ID: string; Subject: string }[]> {
  const response = await fetch(
    `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
  );
  return ((await response.json()) as { messages: { ID: string; Subject: string }[] }).messages;
}

describe('the e-mail worker', () => {
  it('sends a queued sign-in link and never logs the link', async () => {
    const { prefix, queue, events } = await testQueue();
    const log = captureLog();
    await running(process.env, prefix, log);

    const to = `worker-${randomUUID()}@example.test`;
    const token = `geheim${randomUUID().replaceAll('-', '')}`;
    const job = await queue.add('sign_in_link', signInMail(to, token));
    const result = (await job.waitUntilFinished(events, 20_000)) as { messageId: string };
    expect(result.messageId).toBeTruthy();

    const [mail] = await mailsTo(to);
    expect(mail?.Subject).toBe('Dein Link zum Anmelden');
    const message = (await (await fetch(`${mailpit}/api/v1/message/${mail?.ID}`)).json()) as {
      Text: string;
    };
    expect(message.Text).toContain(token);

    const output = log.lines.join('');
    expect(output).toContain('worker started');
    expect(output).toContain('e-mail sent');
    expect(output).not.toContain(token);
    expect(output).not.toContain(to);
  });

  it('reads the queue the API writes to when started as in production', async () => {
    const { queue, events } = await testQueue(QUEUE_PREFIX);
    await running(process.env, undefined, captureLog());
    const to = `worker-${randomUUID()}@example.test`;
    const job = await queue.add('sign_in_link', signInMail(to, 'abc'), { removeOnComplete: true });
    await job.waitUntilFinished(events, 20_000);
    expect(await mailsTo(to)).toHaveLength(1);
  });

  it('gives up at once on a malformed job', async () => {
    const { prefix, queue, events } = await testQueue();
    const log = captureLog();
    await running(process.env, prefix, log);

    const job = await queue.add(
      'sign_in_link',
      { ...signInMail('keine-adresse', 'abc'), url: 'javascript:alert(1)' },
      { attempts: 3 },
    );
    await expect(job.waitUntilFinished(events, 20_000)).rejects.toThrow(/invalid e-mail job/);
    const failed = (await queue.getJob(job.id ?? '')) as Job;
    expect(failed.attemptsMade).toBe(1);
    expect(log.lines.join('')).toContain('e-mail job is invalid');
  });

  it('reports a delivery failure without the link, for BullMQ to retry', async () => {
    const { prefix, queue, events } = await testQueue();
    const log = captureLog();
    await running({ ...process.env, SMTP_PORT: '1' }, prefix, log);

    const token = `geheim${randomUUID().replaceAll('-', '')}`;
    const job = await queue.add(
      'sign_in_link',
      signInMail(`worker-${randomUUID()}@example.test`, token),
      { attempts: 1 },
    );
    await expect(job.waitUntilFinished(events, 20_000)).rejects.toThrow();
    // The queue may report the failure before the worker's own handler logs it.
    await vi.waitFor(() => expect(log.lines.join('')).toContain('e-mail not sent'));
    expect(log.lines.join('')).not.toContain(token);
  });

  it('logs errors of the worker itself', () => {
    const log = captureLog();
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    const worker = startEmailWorker({
      connection,
      mailer: { send: async () => ({ messageId: 'x' }), close: () => {} },
      // A minimal logger is enough to see what reaches it.
      logger: {
        error: (data: object, message: string) =>
          log.lines.push(`${message} ${JSON.stringify(data)}`),
        warn: () => {},
        info: () => {},
      } as never,
      concurrency: 1,
      prefix: `aera-test-${randomUUID()}`,
    });
    worker.emit('error', new Error('Redis weg'));
    expect(log.lines.join('')).toContain('e-mail worker error');
    cleanups.push(async () => {
      await worker.close(true);
      connection.disconnect();
    });
  });

  it('runs the payments queue only with a payment provider', async () => {
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    cleanups.push(async () => void (await connection.quit()));
    const prefixes: string[] = [];
    const start = async (
      env: Record<string, string | undefined>,
      provider?: PaymentProvider,
    ): Promise<Record<string, unknown>> => {
      const prefix = `aera-test-${randomUUID()}`;
      prefixes.push(prefix);
      const log = captureLog();
      const worker = await startWorker({
        env,
        logDestination: log.stream,
        queuePrefix: prefix,
        ...(provider === undefined ? {} : { paymentProvider: provider }),
      });
      await worker.stop();
      const started = log.lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find((line) => 'queues' in line);
      return started ?? {};
    };
    cleanups.push(async () => {
      for (const prefix of prefixes) {
        for (const name of [PAYMENTS_QUEUE, INCOME_QUEUE]) {
          const queue = new Queue(name, { connection, prefix });
          await queue.obliterate({ force: true });
          await queue.close();
        }
      }
    });

    const off = await start({ ...process.env, STRIPE_SECRET_KEY: '' });
    expect(off.payments).toBe('off: no STRIPE_SECRET_KEY');
    expect(off.queues).not.toContain(PAYMENTS_QUEUE);
    // The income figures read the ledger only and run without a provider.
    expect(off.queues).toContain(INCOME_QUEUE);

    const memory = await start({ ...process.env, STRIPE_SECRET_KEY: '' }, createMemoryProvider());
    expect(memory.payments).toBe('on');
    expect(memory.queues).toContain(PAYMENTS_QUEUE);

    // With a key the worker talks to Stripe; starting it calls no API.
    const stripe = await start({ ...process.env, STRIPE_SECRET_KEY: 'sk_test_worker' });
    expect(stripe.payments).toBe('on');
    expect(stripe.concurrency).toMatchObject({ [PAYMENTS_QUEUE]: PAYMENTS_CONCURRENCY });
  });

  it('gives every attempt of one job the same key, and other jobs other keys', () => {
    const key = emailIdempotencyKey({ id: '41', timestamp: 1_797_000_000_000 });
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(emailIdempotencyKey({ id: '41', timestamp: 1_797_000_000_000 })).toBe(key);
    // Another job, or a queue counting anew from 41 later, gets another key.
    expect(emailIdempotencyKey({ id: '42', timestamp: 1_797_000_000_000 })).not.toBe(key);
    expect(emailIdempotencyKey({ id: '41', timestamp: 1_797_000_000_001 })).not.toBe(key);
  });

  it('does not start with bad settings', async () => {
    await expect(
      startWorker({ env: { ...process.env, SMTP_HOST: '' }, logDestination: captureLog().stream }),
    ).rejects.toThrow(ConfigError);
  });
});

/** A stand-in for Resend's API on localhost that answers as told. */
async function resendStandIn(answers: { status: number; body: string }[]) {
  const received: { headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
      });
      const answer = answers.shift() ?? { status: 200, body: '{"id":"re-standin"}' };
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

describe('the e-mail worker with Resend (F-18)', () => {
  const resendEnv = (url: string) => ({
    ...process.env,
    MAIL_TRANSPORT: 'resend',
    RESEND_API_KEY: 're_worker_test_key',
    RESEND_API_URL: url,
  });

  it('tries again after a fault with the same key, so the e-mail goes out once', async () => {
    const resend = await resendStandIn([{ status: 500, body: '{"name":"application_error"}' }]);
    const { prefix, queue, events } = await testQueue();
    const log = captureLog();
    await running(resendEnv(resend.url), prefix, log);

    const to = `worker-${randomUUID()}@example.test`;
    const token = `geheim${randomUUID().replaceAll('-', '')}`;
    const job = await queue.add('sign_in_link', signInMail(to, token), {
      attempts: 2,
      backoff: { type: 'fixed', delay: 50 },
    });
    const result = (await job.waitUntilFinished(events, 20_000)) as { messageId: string };
    expect(result.messageId).toBe('re-standin');

    expect(resend.received).toHaveLength(2);
    const keys = resend.received.map((request) => request.headers['idempotency-key']);
    expect(keys[0]).toBe(emailIdempotencyKey(job));
    expect(keys[1]).toBe(keys[0]);
    expect(resend.received[0]?.headers.authorization).toBe('Bearer re_worker_test_key');
    expect(resend.received[1]?.body).toMatchObject({
      to: [to],
      subject: 'Dein Link zum Anmelden',
    });

    const output = log.lines.join('');
    expect(output).toContain('"mail":"resend"');
    expect(output).toContain('e-mail sent');
    for (const secret of [token, to, 're_worker_test_key']) expect(output).not.toContain(secret);
  });

  it('gives up at once when Resend refuses the e-mail itself', async () => {
    const resend = await resendStandIn([
      { status: 422, body: '{"name":"validation_error","message":"Invalid `to` field"}' },
    ]);
    const { prefix, queue, events } = await testQueue();
    const log = captureLog();
    await running(resendEnv(resend.url), prefix, log);

    const to = `worker-${randomUUID()}@example.test`;
    const job = await queue.add('sign_in_link', signInMail(to, 'abc'), {
      attempts: 3,
      backoff: { type: 'fixed', delay: 50 },
    });
    await expect(job.waitUntilFinished(events, 20_000)).rejects.toThrow(
      'e-mail refused: validation_error (422)',
    );
    const failed = (await queue.getJob(job.id ?? '')) as Job;
    expect(failed.attemptsMade).toBe(1);
    expect(resend.received).toHaveLength(1);
    await vi.waitFor(() => expect(log.lines.join('')).toContain('e-mail refused by the service'));
    expect(log.lines.join('')).not.toContain(to);
  });
});
