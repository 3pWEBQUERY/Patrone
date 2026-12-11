import pg from 'pg';
import { Redis } from 'ioredis';
import { loadApiConfig } from '@aera/config';
import { createDatabase } from '@aera/db';
import { buildApp } from './app.js';
import { createQueueOutbox } from './email-outbox.js';

const config = loadApiConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const db = createDatabase(config.databaseUrl);
// The queue gets a connection of its own, so a slow queue never holds up the limits.
const queueRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const emails = createQueueOutbox(queueRedis);
const app = await buildApp({ config, pg: pool, redis, db, emails });

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  try {
    await app.close();
    await emails.close();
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
