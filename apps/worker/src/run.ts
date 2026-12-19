import { Redis } from 'ioredis';
import { pino, type DestinationStream } from 'pino';
import { createPlatformAccess } from '@aera/access';
import { loadWorkerConfig } from '@aera/config';
import { createDatabase } from '@aera/db';
import { QUEUE_PREFIX, createMailer, createResendMailer } from '@aera/email';
import { PLATFORM_TIME_ZONE } from '@aera/domain';
import { createStripeProvider, type PaymentProvider } from '@aera/payments';
import { createStorage } from '@aera/storage';
import { startDataExportWorker } from './data-export.js';
import { startEmailWorker } from './email-worker.js';
import { FORUM_MAIL_CONCURRENCY, startForumMailWorker } from './forum-mail.js';
import { INBOX_CONCURRENCY, startInboxWorker } from './inbox.js';
import { INCOME_CONCURRENCY, startIncomeWorker } from './income.js';
import { startMediaWorker } from './media-worker.js';
import { createCloudflarePurger } from './media/purge.js';
import { PAYMENTS_CONCURRENCY, startPaymentsWorker } from './payments.js';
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
  /** Defaults to Stripe when STRIPE_SECRET_KEY is set; tests use a provider in memory. */
  readonly paymentProvider?: PaymentProvider | null;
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
  const mailer =
    config.mail.transport === 'resend'
      ? createResendMailer(config.mail.resend)
      : createMailer(config.mail.smtp);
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
    purger: config.cdn === null ? null : createCloudflarePurger(config.cdn),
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
  const forumMail = startForumMailWorker({
    connection,
    db,
    access: createPlatformAccess({ db }),
    linkKey: config.emailLinkKey,
    platform: { domain: config.domain, webOrigin: config.webOrigin },
    logger,
    batchSize: POST_MAIL_BATCH,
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
  // Reads the ledger only, so it runs with or without a payment provider.
  const income = await startIncomeWorker({
    connection,
    db,
    platform: { webOrigin: config.webOrigin, timeZone: PLATFORM_TIME_ZONE },
    logger,
    now: () => new Date(),
    prefix,
  });
  // Deadlines and e-mails of the inbox run with or without a payment provider; an
  // expiry's refund waits in the payments queue until a provider sends it.
  const inbox = await startInboxWorker({
    connection,
    db,
    linkKey: config.emailLinkKey,
    platform: { webOrigin: config.webOrigin },
    settings: {
      reminderHours: config.paidMessage.reminderHours,
      emailIntervalMinutes: config.inboxEmailIntervalMinutes,
    },
    logger,
    now: () => new Date(),
    prefix,
  });
  // Without a key, events wait in the database and transfers stay scheduled.
  const provider =
    deps.paymentProvider !== undefined
      ? deps.paymentProvider
      : config.stripe === null
        ? null
        : createStripeProvider(config.stripe);
  const payments =
    provider === null
      ? null
      : await startPaymentsWorker({
          connection,
          db,
          provider,
          platform: {
            webOrigin: config.webOrigin,
            fees: config.fees,
            newCreatorTransferDelayDays: config.newCreatorTransferDelayDays,
            newCreatorPeriodDays: config.newCreatorPeriodDays,
          },
          feeBearers: config.feeBearers,
          access: createPlatformAccess({ db }),
          recovery: {
            graceDays: config.dunningGraceDays,
            reminderDays: config.dunningReminderDays,
            linkKey: config.emailLinkKey,
            domain: config.domain,
          },
          trial: { reminderDays: config.trialReminderDays },
          logger,
          now: () => new Date(),
          prefix,
        });
  await Promise.all([
    email.waitUntilReady(),
    media.waitUntilReady(),
    postMail.worker.waitUntilReady(),
    forumMail.worker.waitUntilReady(),
    dataExport.worker.waitUntilReady(),
    income.worker.waitUntilReady(),
    inbox.worker.waitUntilReady(),
    payments?.worker.waitUntilReady(),
  ]);
  logger.info(
    {
      queues: [
        email.name,
        media.name,
        postMail.worker.name,
        forumMail.worker.name,
        dataExport.worker.name,
        income.worker.name,
        inbox.worker.name,
        ...(payments === null ? [] : [payments.worker.name]),
      ],
      concurrency: {
        [email.name]: config.concurrency,
        [media.name]: config.mediaConcurrency,
        [postMail.worker.name]: POST_MAIL_CONCURRENCY,
        [forumMail.worker.name]: FORUM_MAIL_CONCURRENCY,
        [dataExport.worker.name]: 1,
        [income.worker.name]: INCOME_CONCURRENCY,
        [inbox.worker.name]: INBOX_CONCURRENCY,
        ...(payments === null ? {} : { [payments.worker.name]: PAYMENTS_CONCURRENCY }),
      },
      payments: payments === null ? 'off: no STRIPE_SECRET_KEY' : 'on',
      // Which way e-mail goes out (F-18); never the key.
      mail: config.mail.transport,
      // Section 29: whether deleted or locked pictures leave the CDN at once.
      cachePurge: config.cdn === null ? 'off: no CLOUDFLARE_ZONE_ID' : 'cloudflare',
    },
    'worker started',
  );

  return {
    async stop() {
      await Promise.all([
        email.close(),
        media.close(),
        postMail.close(),
        forumMail.close(),
        dataExport.close(),
        income.close(),
        inbox.close(),
        payments?.close(),
      ]);
      mailer.close();
      storage.close();
      await db.close();
      await connection.quit();
      logger.info('worker stopped');
    },
  };
}
