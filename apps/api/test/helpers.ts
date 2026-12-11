import pg from 'pg';
import { Redis } from 'ioredis';
import type { FastifyInstance } from 'fastify';
import { loadApiConfig, type ApiConfig } from '@aera/config';
import { createDatabase, type Database } from '@aera/db';
import type { ResourceResolvers } from '../src/access/access-control.js';
import { buildApp } from '../src/app.js';

export interface TestApp {
  app: FastifyInstance;
  pool: pg.Pool;
  redis: Redis;
  db: Database;
  close: () => Promise<void>;
}

export function testConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return { ...loadApiConfig(), logLevel: 'silent', ...overrides };
}

/** Builds the app against the real Postgres and Redis from docker-compose.yml. */
export async function createTestApp(
  overrides: Partial<ApiConfig> = {},
  options: { redis?: Redis; pool?: pg.Pool; db?: Database; resolvers?: ResourceResolvers } = {},
): Promise<TestApp> {
  const config = testConfig(overrides);
  const pool = options.pool ?? new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
  const redis = options.redis ?? new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
  // Tests that read or write data pass the database of their test file.
  const db = options.db ?? createDatabase(config.databaseUrl, { maxConnections: 1 });
  const app = await buildApp({
    config,
    pg: pool,
    redis,
    db,
    ...(options.resolvers ? { resolvers: options.resolvers } : {}),
  });
  return {
    app,
    pool,
    redis,
    db,
    close: async () => {
      await app.close();
      await Promise.allSettled([
        pool.end(),
        redis.quit(),
        options.db ? Promise.resolve() : db.close(),
      ]);
    },
  };
}

/** A Redis client that cannot reach any server. */
export function unreachableRedis(): Redis {
  return new Redis({
    host: '127.0.0.1',
    port: 1,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
}
