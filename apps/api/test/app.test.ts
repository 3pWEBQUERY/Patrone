import { afterEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { DbRuleViolation, TenantScopeError } from '@aera/db';
import { ApiError } from '../src/errors.js';
import { createTestApp, unreachableRedis, type TestApp } from './helpers.js';

const TEST_ROUTE = { kind: 'none', reason: 'Route of this test only' } as const;

let current: TestApp | undefined;
afterEach(async () => {
  await current?.close();
  current = undefined;
});

describe('GET /v1/health', () => {
  it('answers ok when Postgres and Redis answer', async () => {
    current = await createTestApp();
    const response = await current.app.inject({ method: 'GET', url: '/v1/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', checks: { postgres: 'ok', redis: 'ok' } });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 503 and names the failing dependency when Redis is down', async () => {
    current = await createTestApp({}, { redis: unreachableRedis() });
    const response = await current.app.inject({ method: 'GET', url: '/v1/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'degraded',
      checks: { postgres: 'ok', redis: 'error' },
    });
  });

  it('answers 503 when Postgres is unreachable', async () => {
    const pool = new pg.Pool({
      connectionString: 'postgresql://nobody:wrong@127.0.0.1:1/none',
      connectionTimeoutMillis: 300,
    });
    current = await createTestApp({}, { pool });
    const response = await current.app.inject({ method: 'GET', url: '/v1/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json().checks).toEqual({ postgres: 'error', redis: 'ok' });
  });
});

describe('request IDs', () => {
  it('creates an ID and returns it in the response header', async () => {
    current = await createTestApp();
    const response = await current.app.inject({ method: 'GET', url: '/v1/health' });
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps a safe incoming ID and replaces an unsafe one', async () => {
    current = await createTestApp();
    const safe = await current.app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'edge-1234abcd' },
    });
    expect(safe.headers['x-request-id']).toBe('edge-1234abcd');

    const unsafe = await current.app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'x\nforged log line' },
    });
    expect(unsafe.headers['x-request-id']).not.toContain('forged');
  });
});

describe('error format', () => {
  it('answers unknown routes with not_found', async () => {
    current = await createTestApp();
    const response = await current.app.inject({ method: 'GET', url: '/v1/does-not-exist' });
    expect(response.statusCode).toBe(404);
    const body = response.json();
    expect(body.error.code).toBe('not_found');
    expect(body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('reports validation errors with the failing path', async () => {
    current = await createTestApp();
    current.app.withTypeProvider<ZodTypeProvider>().get(
      '/v1/test-validation',
      {
        schema: { querystring: z.object({ amount: z.coerce.number().int() }) },
        config: { tenancy: TEST_ROUTE, auth: 'public' },
      },
      async () => ({ ok: true }),
    );
    const response = await current.app.inject({
      method: 'GET',
      url: '/v1/test-validation?amount=1.5',
    });
    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('validation_failed');
    expect(body.error.details[0].path).toContain('amount');
  });

  it('passes intended API errors through', async () => {
    current = await createTestApp();
    current.app.get(
      '/v1/test-conflict',
      { config: { tenancy: TEST_ROUTE, auth: 'public' } },
      async () => {
        throw new ApiError(409, 'slug_taken', 'This address is taken');
      },
    );
    const response = await current.app.inject({ method: 'GET', url: '/v1/test-conflict' });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({ code: 'slug_taken' });
  });

  it('hides internal error details from the client', async () => {
    current = await createTestApp();
    current.app.get(
      '/v1/test-crash',
      { config: { tenancy: TEST_ROUTE, auth: 'public' } },
      async () => {
        throw new Error('connection string postgres://admin:hunter2@db');
      },
    );
    const response = await current.app.inject({ method: 'GET', url: '/v1/test-crash' });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('hunter2');
    expect(response.json().error).toMatchObject({
      code: 'internal_error',
      message: 'Something went wrong',
    });
  });

  it('answers a reach into another creator like a missing resource', async () => {
    current = await createTestApp();
    current.app.get(
      '/v1/test-scope',
      { config: { tenancy: TEST_ROUTE, auth: 'public' } },
      async () => {
        throw new TenantScopeError('creator 0193f1c2-aaaa-7bbb-8ccc-123456789abc is not in scope');
      },
    );
    const response = await current.app.inject({ method: 'GET', url: '/v1/test-scope' });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('0193f1c2');
    expect(response.json().error).toMatchObject({ code: 'not_found', message: 'Not found' });
  });

  it('keeps database rule violations out of the response', async () => {
    current = await createTestApp();
    current.app.get(
      '/v1/test-rule',
      { config: { tenancy: TEST_ROUTE, auth: 'public' } },
      async () => {
        throw new DbRuleViolation('unbalanced', 'AE002', 'ledger transaction 42 does not balance');
      },
    );
    const response = await current.app.inject({ method: 'GET', url: '/v1/test-rule' });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('balance');
    expect(response.json().error).toMatchObject({ code: 'internal_error' });
  });
});

describe('rate limit', () => {
  it('answers 429 with the common error format after the limit', async () => {
    current = await createTestApp({ rateLimitPerMinute: 2 });
    const statuses: number[] = [];
    let last;
    for (let i = 0; i < 3; i += 1) {
      last = await current.app.inject({ method: 'GET', url: '/v1/openapi.json' });
      statuses.push(last.statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    expect(last?.json().error.code).toBe('rate_limited');
    expect(last?.headers['retry-after']).toBeDefined();
  });

  it('never limits the health check', async () => {
    current = await createTestApp({ rateLimitPerMinute: 1 });
    for (let i = 0; i < 3; i += 1) {
      const response = await current.app.inject({ method: 'GET', url: '/v1/health' });
      expect(response.statusCode).toBe(200);
    }
  });
});

describe('OpenAPI', () => {
  it('describes the API as OpenAPI 3.1 including the health route', async () => {
    current = await createTestApp();
    const response = await current.app.inject({ method: 'GET', url: '/v1/openapi.json' });
    const document = response.json();
    expect(document.openapi).toBe('3.1.0');
    expect(document.paths['/v1/health']).toBeDefined();
  });
});

describe('security headers', () => {
  it('sets the usual hardening headers', async () => {
    current = await createTestApp();
    const response = await current.app.inject({ method: 'GET', url: '/v1/health' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['strict-transport-security']).toBeDefined();
  });
});
