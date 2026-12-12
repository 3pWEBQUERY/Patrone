import { createHash } from 'node:crypto';
import { UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { EMAIL_QUEUE, MailRefusedError, emailJob, renderEmail, type Mailer } from '@aera/email';

/**
 * One key for every attempt of one job: Resend sends the e-mail once, even
 * when an answer was lost and BullMQ tries again (F-18). The job's creation
 * time is part of it, so a queue that starts counting ids anew never meets
 * a key that Resend still remembers. Hashed: fixed length, nothing readable.
 */
export function emailIdempotencyKey(job: Pick<Job, 'id' | 'timestamp'>): string {
  return createHash('sha256').update(`aera-email\n${job.id}\n${job.timestamp}`).digest('base64url');
}

/**
 * Sends the e-mails the API queues. A job carries everything the e-mail
 * needs; the worker has no database access.
 *
 * The log names the job, never the link it carries: a sign-in link signs in
 * whoever reads it.
 */
export function emailProcessor(
  mailer: Mailer,
  logger: Logger,
): (job: Job) => Promise<{ messageId: string }> {
  return async (job) => {
    const parsed = emailJob.safeParse(job.data);
    if (!parsed.success) {
      // A malformed job never turns valid by trying again.
      logger.error(
        { jobId: job.id, name: job.name, fields: parsed.error.issues.map((i) => i.path.join('.')) },
        'e-mail job is invalid',
      );
      throw new UnrecoverableError('invalid e-mail job');
    }
    let messageId: string;
    try {
      ({ messageId } = await mailer.send(parsed.data.to, renderEmail(parsed.data), {
        idempotencyKey: emailIdempotencyKey(job),
      }));
    } catch (error) {
      if (error instanceof MailRefusedError) {
        // The service refused this e-mail itself; another attempt would be
        // refused again.
        logger.error(
          { jobId: job.id, kind: parsed.data.kind, reason: error.reason, status: error.status },
          'e-mail refused by the service',
        );
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
    logger.info(
      { jobId: job.id, kind: parsed.data.kind, attempt: job.attemptsMade + 1 },
      'e-mail sent',
    );
    return { messageId };
  };
}

export interface EmailWorkerDeps {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  connection: Redis;
  mailer: Mailer;
  logger: Logger;
  concurrency: number;
  /** QUEUE_PREFIX, where the API writes; tests use their own. */
  prefix: string;
}

export function startEmailWorker(deps: EmailWorkerDeps): Worker {
  const worker = new Worker(EMAIL_QUEUE, emailProcessor(deps.mailer, deps.logger), {
    connection: deps.connection,
    concurrency: deps.concurrency,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'e-mail not sent',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'e-mail worker error');
  });
  return worker;
}
