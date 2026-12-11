import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { ApiConfig } from '@aera/config';
import { DbRuleViolation, TenantScopeError, type Database } from '@aera/db';
import {
  createAccessControl,
  type AccessControl,
  type ResourceResolvers,
} from './access/access-control.js';
import { ApiError, errorBody } from './errors.js';
import { REQUEST_ID_HEADER, requestIdFor } from './request-id.js';
import { healthRoutes } from './routes/health.js';
import { requireTenancy } from './tenancy.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The one access check (CLAUDE.md, rule 1). */
    access: AccessControl;
  }
}

export interface AppDeps {
  config: ApiConfig;
  pg: Pool;
  redis: Redis;
  db: Database;
  /** Access rules per resource type; each feature section adds its own. */
  resolvers?: ResourceResolvers;
}

class RateLimitError extends Error {
  readonly statusCode: number;
  readonly code = 'rate_limited';

  constructor(statusCode: number) {
    super('Too many requests');
    this.statusCode = statusCode;
  }
}

export async function buildApp({
  config,
  pg,
  redis,
  db,
  resolvers = {},
}: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        censor: '[redacted]',
      },
    },
    genReqId: requestIdFor,
    requestIdHeader: false,
    trustProxy: config.env === 'production',
    bodyLimit: 1_048_576,
  }).withTypeProvider<ZodTypeProvider>();

  // Before any route: a route that does not say whose data it serves is refused.
  requireTenancy(app);
  app.decorate('access', createAccessControl({ db, resolvers }));

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  await app.register(helmet);

  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitPerMinute,
    timeWindow: '1 minute',
    redis,
    nameSpace: 'aera:rate:',
    // If Redis is unreachable the API keeps answering; the failure is logged.
    skipOnError: true,
    errorResponseBuilder: (_request, context) => new RateLimitError(context.statusCode),
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Aera API', version: '0.1.0' },
    },
    transform: jsonSchemaTransform,
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send(errorBody('not_found', 'Route not found', request.id)),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((issue) => ({
        path: issue.instancePath || '/',
        message: issue.message ?? 'invalid',
      }));
      return reply
        .code(400)
        .send(errorBody('validation_failed', 'Request is invalid', request.id, details));
    }
    if (error instanceof RateLimitError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message, request.id));
    }
    if (error instanceof TenantScopeError) {
      // Code tried to reach another creator's data: a bug, answered like a
      // missing resource so nothing about the other creator leaks.
      request.log.error({ err: error }, 'tenant scope violation');
      return reply.code(404).send(errorBody('not_found', 'Not found', request.id));
    }
    if (error instanceof DbRuleViolation) {
      request.log.error({ err: error, rule: error.rule }, 'database rule violation');
      return reply.code(500).send(errorBody('internal_error', 'Something went wrong', request.id));
    }
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message, request.id));
    }
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send(errorBody('bad_request', error.message, request.id));
    }
    // Internal details stay in the log, never in the response.
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send(errorBody('internal_error', 'Something went wrong', request.id));
  });

  await app.register(healthRoutes, { pg, redis });

  app.get(
    '/v1/openapi.json',
    {
      schema: { hide: true },
      config: { tenancy: { kind: 'none', reason: 'Describes the API; holds no data' } },
    },
    async () => app.swagger(),
  );

  return app;
}
