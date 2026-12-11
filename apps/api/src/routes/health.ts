import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';

export interface HealthDeps {
  pg: Pool;
  redis: Redis;
  /** How long a single dependency check may take. */
  timeoutMs?: number;
}

const checkResult = z.enum(['ok', 'error']);

const healthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({ postgres: checkResult, redis: checkResult }),
});

async function probe(run: () => Promise<unknown>, timeoutMs: number): Promise<'ok' | 'error'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
  });
  try {
    await Promise.race([run(), timeout]);
    return 'ok';
  } catch {
    return 'error';
  } finally {
    clearTimeout(timer);
  }
}

/** GET /v1/health: reports whether Postgres and Redis answer. */
export const healthRoutes: FastifyPluginAsyncZod<HealthDeps> = async (app, deps) => {
  const timeoutMs = deps.timeoutMs ?? 1_000;

  app.get(
    '/v1/health',
    {
      config: {
        rateLimit: false,
        auth: 'public',
        tenancy: { kind: 'none', reason: 'Reports whether Postgres and Redis answer' },
      },
      schema: {
        tags: ['Betrieb'],
        summary: 'Health of the API and its dependencies',
        response: { 200: healthResponse, 503: healthResponse },
      },
    },
    async (request, reply) => {
      const [postgres, redis] = await Promise.all([
        probe(() => deps.pg.query('SELECT 1'), timeoutMs),
        probe(() => deps.redis.ping(), timeoutMs),
      ]);
      const healthy = postgres === 'ok' && redis === 'ok';
      if (!healthy) request.log.warn({ postgres, redis }, 'health check failed');
      return reply
        .code(healthy ? 200 : 503)
        .header('cache-control', 'no-store')
        .send({ status: healthy ? 'ok' : 'degraded', checks: { postgres, redis } });
    },
  );
};
