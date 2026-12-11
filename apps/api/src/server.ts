import pg from 'pg';
import { Redis } from 'ioredis';
import { loadApiConfig } from '@aera/config';
import { createDatabase } from '@aera/db';
import { buildApp } from './app.js';

const config = loadApiConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const db = createDatabase(config.databaseUrl);
const app = await buildApp({ config, pg: pool, redis, db });

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  try {
    await app.close();
    await Promise.allSettled([pool.end(), redis.quit(), db.close()]);
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.host, port: config.port });
