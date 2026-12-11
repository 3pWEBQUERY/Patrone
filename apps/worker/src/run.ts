import { Redis } from 'ioredis';
import { pino, type DestinationStream } from 'pino';
import { loadWorkerConfig } from '@aera/config';
import { QUEUE_PREFIX, createMailer } from '@aera/email';
import { startEmailWorker } from './email-worker.js';

export interface RunningWorker {
  /** Finishes the jobs in progress, then closes every connection. */
  stop(): Promise<void>;
}

export interface WorkerDeps {
  readonly env: Record<string, string | undefined>;
  /** Where the structured log goes (stdout in production). */
  readonly logDestination: DestinationStream;
  /** Defaults to QUEUE_PREFIX, where the API writes; tests use their own. */
  readonly queuePrefix?: string;
}

/** Starts every queue consumer; throws ConfigError on bad settings. */
export async function startWorker(deps: WorkerDeps): Promise<RunningWorker> {
  const config = loadWorkerConfig(deps.env);
  const logger = pino({ level: config.logLevel, base: { service: 'worker' } }, deps.logDestination);
  const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const mailer = createMailer(config.smtp);
  const email = startEmailWorker({
    connection,
    mailer,
    logger,
    concurrency: config.concurrency,
    prefix: deps.queuePrefix ?? QUEUE_PREFIX,
  });
  await email.waitUntilReady();
  logger.info({ queues: [email.name], concurrency: config.concurrency }, 'worker started');

  return {
    async stop() {
      await email.close();
      mailer.close();
      await connection.quit();
      logger.info('worker stopped');
    },
  };
}
