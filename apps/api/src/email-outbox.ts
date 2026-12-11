import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { EMAIL_QUEUE, QUEUE_PREFIX, emailJob, type EmailJob } from '@aera/email/jobs';

/**
 * Hands e-mails to the worker. A request never waits for SMTP: it puts a job
 * into the queue and answers; the worker sends and retries.
 */
export interface EmailOutbox {
  send(job: EmailJob): Promise<void>;
  close(): Promise<void>;
}

const DAY_SECONDS = 24 * 60 * 60;

export function createQueueOutbox(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
): EmailOutbox {
  const queue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      // A sent e-mail leaves nothing behind; a failed one is kept a day for
      // diagnosis (a sign-in link in it has long expired by then).
      removeOnComplete: true,
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  return {
    async send(job) {
      const data = emailJob.parse(job);
      await queue.add(data.kind, data);
    },
    close: () => queue.close(),
  };
}
