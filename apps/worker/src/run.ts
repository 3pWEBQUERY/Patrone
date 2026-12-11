import { Redis } from 'ioredis';
import { pino, type DestinationStream } from 'pino';
import { createPlatformAccess } from '@aera/access';
import { loadWorkerConfig } from '@aera/config';
import { createDatabase } from '@aera/db';
import { QUEUE_PREFIX, createMailer } from '@aera/email';
import { PLATFORM_TIME_ZONE } from '@aera/domain';
import { createStorage } from '@aera/storage';
import { startDataExportWorker } from './data-export.js';
import { startEmailWorker } from './email-worker.js';
import { startMediaWorker } from './media-worker.js';
import { startPostMailWorker } from './post-mail.js';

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

/** Mailings at once; each pages through a creator's fans on its own. */
const POST_MAIL_CONCURRENCY = 2;

/** Fans and e-mails per round of a mailing. */
const POST_MAIL_BATCH = 500;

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
  const postMail = await startPostMailWorker({
    connection,
    db,
    access: createPlatformAccess({ db }),
    linkKey: config.emailLinkKey,
    platform: { domain: config.domain, webOrigin: config.webOrigin },
    logger,
    now: () => new Date(),
    batchSize: POST_MAIL_BATCH,
    concurrency: POST_MAIL_CONCURRENCY,
    prefix,
  });
  const dataExport = await startDataExportWorker({
    connection,
    db,
    access: createPlatformAccess({ db }),
    storage,
    platform: { webOrigin: config.webOrigin, timeZone: PLATFORM_TIME_ZONE },
    keepDays: config.dataExportKeepDays,
    logger,
    now: () => new Date(),
    prefix,
  });
  await Promise.all([
    email.waitUntilReady(),
    media.waitUntilReady(),
    postMail.worker.waitUntilReady(),
    dataExport.worker.waitUntilReady(),
  ]);
  logger.info(
    {
      queues: [email.name, media.name, postMail.worker.name, dataExport.worker.name],
      concurrency: {
        [email.name]: config.concurrency,
        [media.name]: config.mediaConcurrency,
        [postMail.worker.name]: POST_MAIL_CONCURRENCY,
        [dataExport.worker.name]: 1,
      },
    },
    'worker started',
  );

  return {
    async stop() {
      await Promise.all([email.close(), media.close(), postMail.close(), dataExport.close()]);
      mailer.close();
      storage.close();
      await db.close();
      await connection.quit();
      logger.info('worker stopped');
    },
  };
}
