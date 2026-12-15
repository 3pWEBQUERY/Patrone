import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  PAYMENTS_JOB_OPTIONS,
  PAYMENTS_QUEUE,
  PAYMENTS_TRANSFER_JOB_OPTIONS,
  QUEUE_PREFIX,
  PAYMENTS_DELETED_ACCOUNTS_JOB_ID,
  paymentsClosureJobId,
  paymentsEventJobId,
  paymentsJob,
  paymentsRefundJobId,
  paymentsTierClosureJobId,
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
 * - A paid tier deleted with members, or brought back (F-63): the same for
 *   its closure, found by the run of `tier_closures` if lost.
 * - A refund an admin asked for (section 22): the worker sends it to the
 *   provider. A lost job is found by the worker's sweep of unsent refunds.
 * - An account deleted (F-54): the worker ends its memberships at the
 *   provider and closes its pages' payout accounts. A lost job is made up
 *   for by the scheduled run of `deleted_accounts`.
 */
export interface PaymentJobs {
  queueEvent(eventId: string): Promise<void>;
  queueClosure(creatorId: string, closureId: string): Promise<void>;
  queueTierClosure(creatorId: string, closureId: string): Promise<void>;
  queueRefund(creatorId: string, refundId: string): Promise<void>;
  queueDeletedAccounts(): Promise<void>;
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
    async queueTierClosure(creatorId, closureId) {
      const data = paymentsJob.parse({ kind: 'tier_closure', creatorId, closureId });
      await queue.add('tier_closure', data, {
        jobId: paymentsTierClosureJobId(closureId),
        ...PAYMENTS_TRANSFER_JOB_OPTIONS,
      });
    },
    async queueRefund(creatorId, refundId) {
      const data = paymentsJob.parse({ kind: 'refund', creatorId, refundId });
      // One job per refund: while it waits or runs, the refund is not sent twice.
      await queue.add('refund', data, { jobId: paymentsRefundJobId(refundId) });
    },
    async queueDeletedAccounts() {
      const data = paymentsJob.parse({ kind: 'deleted_accounts' });
      // One run at a time: one that waits takes this deletion up as well.
      await queue.add('deleted_accounts', data, {
        jobId: PAYMENTS_DELETED_ACCOUNTS_JOB_ID,
        ...PAYMENTS_TRANSFER_JOB_OPTIONS,
      });
    },
    close: () => queue.close(),
  };
}
