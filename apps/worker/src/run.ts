import { Redis } from 'ioredis';
import { pino, type DestinationStream } from 'pino';
import { loadWorkerConfig } from '@aera/config';
import { createDatabase } from '@aera/db';
import { QUEUE_PREFIX, createMailer } from '@aera/email';
import { createStorage } from '@aera/storage';
import { startEmailWorker } from './email-worker.js';
import { startMediaWorker } from './media-worker.js';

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

/** A virus scan of a large file takes a while; longer than this is a fault. */
const SCAN_TIMEOUT_MS = 5 * 60_000;

/** Starts every queue consumer; throws ConfigError on bad settings. */
export async function startWorker(deps: WorkerDeps): Promise<RunningWorker> {
  const config = loadWorkerConfig(deps.env);
  const logger = pino({ level: config.logLevel, base: { service: 'worker' } }, deps.logDestination);
  const prefix = deps.queuePrefix ?? QUEUE_PREFIX;
  const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const mailer = createMailer(config.smtp);
  const db = createDatabase(config.databaseUrl);
  const storage = createStorage(config.storage);

  const email = startEmailWorker({
    connection,
    mailer,
    logger,
    concurrency: config.concurrency,
    prefix,
  });
  const media = startMediaWorker({
    connection,
    db,
    storage,
    limits: config.media,
    clamd: { ...config.clamav, timeoutMs: SCAN_TIMEOUT_MS },
    logger,
    concurrency: config.mediaConcurrency,
    prefix,
  });
  await Promise.all([email.waitUntilReady(), media.waitUntilReady()]);
  logger.info(
    {
      queues: [email.name, media.name],
      concurrency: { [email.name]: config.concurrency, [media.name]: config.mediaConcurrency },
    },
    'worker started',
  );

  return {
    async stop() {
      await Promise.all([email.close(), media.close()]);
      mailer.close();
      storage.close();
      await db.close();
      await connection.quit();
      logger.info('worker stopped');
    },
  };
}
