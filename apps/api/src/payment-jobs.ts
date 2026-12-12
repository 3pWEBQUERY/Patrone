import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  PAYMENTS_JOB_OPTIONS,
  PAYMENTS_QUEUE,
  QUEUE_PREFIX,
  paymentsEventJobId,
  paymentsJob,
} from '@aera/email/jobs';

/**
 * Hands an event of the payment provider to the worker (section 18). The
 * job carries the event's id only; the event itself is in `stripe_events`.
 * A job that is lost (Redis down while the webhook answers) is found by the
 * worker's hourly sweep, so the webhook never fails for it.
 */
export interface PaymentJobs {
  queueEvent(eventId: string): Promise<void>;
  close(): Promise<void>;
}

export function createQueuePaymentJobs(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
): PaymentJobs {
  const queue = new Queue(PAYMENTS_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: PAYMENTS_JOB_OPTIONS,
  });
  return {
    async queueEvent(eventId) {
      const data = paymentsJob.parse({ kind: 'event', eventId });
      // One job per event: a second delivery while it waits adds none.
      await queue.add('event', data, { jobId: paymentsEventJobId(eventId) });
    },
    close: () => queue.close(),
  };
}
