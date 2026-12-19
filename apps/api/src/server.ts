import pg from 'pg';
import { Redis } from 'ioredis';
import { loadApiConfig } from '@aera/config';
import { createDatabase } from '@aera/db';
import { createStorage } from '@aera/storage';
import { buildApp } from './app.js';
import { createQueueDataExportJobs } from './data-export-jobs.js';
import { createQueueOutbox } from './email-outbox.js';
import { createQueueForumMailJobs } from './forum-mail-jobs.js';
import { createQueueInboxJobs } from './inbox-jobs.js';
import { createQueueMediaJobs } from './media-jobs.js';
import { createQueuePaymentJobs } from './payment-jobs.js';
import { createQueuePostMailJobs } from './post-mail-jobs.js';

const config = loadApiConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const db = createDatabase(config.databaseUrl);
// The queue gets a connection of its own, so a slow queue never holds up the limits.
const queueRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const emails = createQueueOutbox(queueRedis);
const mediaJobs = createQueueMediaJobs(queueRedis);
const postMails = createQueuePostMailJobs(queueRedis);
const exportJobs = createQueueDataExportJobs(queueRedis);
const paymentJobs = createQueuePaymentJobs(queueRedis);
const inboxJobs = createQueueInboxJobs(queueRedis);
const forumMails = createQueueForumMailJobs(queueRedis);
const storage = createStorage(config.storage);
const app = await buildApp({
  config,
  pg: pool,
  redis,
  db,
  emails,
  storage,
  mediaJobs,
  postMails,
  exportJobs,
  paymentJobs,
  inboxJobs,
  forumMails,
});

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  try {
    await app.close();
    await emails.close();
    await mediaJobs.close();
    await postMails.close();
    await exportJobs.close();
    await paymentJobs.close();
    await inboxJobs.close();
    await forumMails.close();
    storage.close();
    await Promise.allSettled([pool.end(), redis.quit(), queueRedis.quit(), db.close()]);
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.host, port: config.port });
