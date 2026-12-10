import pg from 'pg';
import { Redis } from 'ioredis';
import { loadApiConfig } from '@aera/config';
import { buildApp } from './app.js';

const config = loadApiConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const app = await buildApp({ config, pg: pool, redis });

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  try {
    await app.close();
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.host, port: config.port });
