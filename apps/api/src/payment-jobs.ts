import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  PAYMENTS_JOB_OPTIONS,
  PAYMENTS_QUEUE,
  PAYMENTS_TRANSFER_JOB_OPTIONS,
  QUEUE_PREFIX,
  paymentsClosureJobId,
  paymentsEventJobId,
  paymentsJob,
  paymentsRefundJobId,
} from '@aera/email/jobs';

/**
 * Hands work to the payments worker.
 *
 * - An event of the payment provider (section 18): the job carries the
 *   event's id only; the event itself is in `stripe_events`. A job that is
 *   lost (Redis down while the webhook answers) is found by the worker's
 *   hourly sweep, so the webhook never fails for it.
 * - A page that runs out, started or withdrawn (section 20a): the worker
 *   takes the closure a step on at once. A lost job is found by its run of
 *   `closures` within minutes.
 * - A refund an admin asked for (section 22): the worker sends it to the
 *   provider. A lost job is found by the worker's sweep of unsent refunds.
 */
export interface PaymentJobs {
  queueEvent(eventId: string): Promise<void>;
  queueClosure(creatorId: string, closureId: string): Promise<void>;
  queueRefund(creatorId: string, refundId: string): Promise<void>;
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
    async queueClosure(creatorId, closureId) {
      const data = paymentsJob.parse({ kind: 'closure', creatorId, closureId });
      // One job per closure: one that waits or runs takes the change up, or the next run does.
      await queue.add('closure', data, {
        jobId: paymentsClosureJobId(closureId),
        ...PAYMENTS_TRANSFER_JOB_OPTIONS,
      });
    },
    async queueRefund(creatorId, refundId) {
      const data = paymentsJob.parse({ kind: 'refund', creatorId, refundId });
      // One job per refund: while it waits or runs, the refund is not sent twice.
      await queue.add('refund', data, { jobId: paymentsRefundJobId(refundId) });
    },
    close: () => queue.close(),
  };
}
