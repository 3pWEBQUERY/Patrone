import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import websocket from '@fastify/websocket';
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
import { AccountLockedError, DbRuleViolation, TenantScopeError, type Database } from '@aera/db';
import type { Storage } from '@aera/storage';
import { INBOX_EVENTS_CHANNEL } from '@aera/email/inbox-events';
import {
  createStripeProvider,
  MEMBERSHIP_EVENTS_CHANNEL,
  ORDER_EVENTS_CHANNEL,
  STREAM_ALERT_EVENTS_CHANNEL,
  type PaymentProvider,
} from '@aera/payments';
import {
  createPlatformAccess,
  type AccessControl,
  type MediaHolders,
  type ResourceResolvers,
} from '@aera/access';
import { createChallenges } from './auth/challenges.js';
import { createRedisActionLocks, type ActionLocks } from './action-locks.js';
import { createLimiter, type Limiter } from './auth/limiter.js';
import { createOAuthClients, type OAuthClients } from './auth/oauth.js';
import { createSecretBox } from './auth/secret-box.js';
import { installPurchaseKeys } from './auth/purchase-key.js';
import { installSessions } from './auth/session.js';
import type { DataExportJobs } from './data-export-jobs.js';
import type { EmailOutbox } from './email-outbox.js';
import { ApiError, TooManyAttemptsError, causeForLog, errorBody } from './errors.js';
import { createRedisInboxEvents, type InboxEvents } from './inbox-events.js';
import type { ForumMailJobs } from './forum-mail-jobs.js';
import type { InboxJobs } from './inbox-jobs.js';
import type { MediaJobs } from './media-jobs.js';
import {
  createRedisMembershipEvents,
  createRedisOrderEvents,
  type MembershipEvents,
  type OrderEvents,
} from './order-events.js';
import type { PaymentJobs } from './payment-jobs.js';
import { broadcastRoutes } from './routes/broadcasts.js';
import type { PostMailJobs } from './post-mail-jobs.js';
import { REQUEST_ID_HEADER, requestIdFor } from './request-id.js';
import { adminRoutes } from './routes/admin.js';
import { adminPayoutRoutes } from './routes/admin-payouts.js';
import { authRoutes } from './routes/auth.js';
import { checkoutRoutes } from './routes/checkout.js';
import { collectionRoutes } from './routes/collections.js';
import { deletionRoutes } from './routes/deletion.js';
import { discoverRoutes } from './routes/discover.js';
import { healthRoutes } from './routes/health.js';
import { bellRoutes } from './routes/bell.js';
import { inboxRoutes } from './routes/inbox.js';
import { INBOX_LIFETIME_MS, INBOX_RECHECK_MS, inboxLiveRoutes } from './routes/inbox-live.js';
import { CHANNEL_LIFETIME_MS, CHANNEL_RECHECK_MS, channelRoutes } from './routes/channels.js';
import {
  CHANNEL_EVENTS_CHANNEL,
  createRedisChannelEvents,
  type ChannelEvents,
} from './channel-events.js';
import { inboxStudioRoutes } from './routes/inbox-studio.js';
import { libraryRoutes } from './routes/library.js';
import { mediaRoutes } from './routes/media.js';
import { membershipRoutes } from './routes/memberships.js';
import { myMembershipRoutes } from './routes/my-memberships.js';
import { moderationRoutes } from './routes/moderation.js';
import { appealRoutes } from './routes/appeals.js';
import { notificationRoutes } from './routes/notifications.js';
import { recoveryRoutes } from './routes/recoveries.js';
import {
  STREAM_HELLO_MS,
  STREAM_LIFETIME_MS,
  STREAM_RECHECK_MS,
  streamAlertRoutes,
} from './routes/stream-alerts.js';
import { createRedisStreamAlertEvents, type StreamAlertEvents } from './stream-alert-events.js';
import { oauthRoutes } from './routes/oauth.js';
import { offerRoutes } from './routes/offers.js';
import { orderLiveRoutes, RECHECK_MS } from './routes/order-live.js';
import { forumRoutes } from './routes/forum.js';
import { commentRoutes } from './routes/comments.js';
import { followRoutes } from './routes/follows.js';
import { postRoutes } from './routes/posts.js';
import { onboardingRoutes } from './routes/onboarding.js';
import { pageRoutes } from './routes/page.js';
import { incomeRoutes } from './routes/income.js';
import { originRoutes } from './routes/origins.js';
import { payoutRoutes } from './routes/payouts.js';
import { payoutSetupRoutes } from './routes/payout-setup.js';
import { stripeWebhookRoutes } from './routes/stripe-webhook.js';
import { guardianConsentRoutes } from './routes/guardian-consent.js';
import { launchRoutes } from './routes/launch.js';
import { studioRoutes } from './routes/studio.js';
import { promoRoutes } from './routes/promos.js';
import { giftRoutes } from './routes/gifts.js';
import { secondFactorRoutes } from './routes/second-factor.js';
import { installStaffCheck } from './staff.js';
import { requireRouteDeclarations } from './tenancy.js';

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
  /** Where e-mails go: the queue of the worker (tests record them). */
  emails: EmailOutbox;
  /** The bucket with uploads and files. */
  storage: Storage;
  /** Where checks of uploads go: the queue of the worker (tests record them). */
  mediaJobs: MediaJobs;
  /** Where the e-mails of posts go: the queue of the worker (tests record them). */
  postMails: PostMailJobs;
  /** Where exports of a person's data go: the queue of the worker (tests record them). */
  exportJobs: DataExportJobs;
  /** Where events of the payment provider go: the queue of the worker (tests record them). */
  paymentJobs: PaymentJobs;
  /** Where the e-mails about conversations go: the queue of the worker (tests record them). */
  inboxJobs: InboxJobs;
  /** Where the forum's e-mails go: the queue of the worker (tests record them). */
  forumMails: ForumMailJobs;
  /**
   * The payment provider; defaults to Stripe with the configured key, or none
   * without one (tests pass the adapter pointed at a local server).
   */
  provider?: PaymentProvider | null;
  /** Access rules per resource type, beside those of the offers; tests add their own. */
  resolvers?: ResourceResolvers;
  /** Resources that show uploaded files, beside the products; tests add their own. */
  mediaHolders?: readonly MediaHolders[];
  /** The clock; tests move it to check expiry. */
  now?: () => Date;
  /** Prefix of every Redis key the API writes; tests use their own. */
  keyPrefix?: string;
  /** Counts sign-in attempts; defaults to Redis under the key prefix. */
  limiter?: Limiter;
  /** Apple and Google; defaults to the providers switched on in the configuration. */
  oauth?: OAuthClients;
  /** Where log lines go; defaults to stdout (tests read them). */
  logStream?: { write(line: string): void };
  /** What the worker says about orders; defaults to Redis on ORDER_EVENTS_CHANNEL. */
  orderEvents?: OrderEvents;
  /** What the worker says about memberships; defaults to Redis on MEMBERSHIP_EVENTS_CHANNEL. */
  membershipEvents?: MembershipEvents;
  /** One action at a time per membership; defaults to Redis under the key prefix. */
  actionLocks?: ActionLocks;
  /** How often a page that waits for its order looks again by itself; tests shorten it. */
  orderRecheckMs?: number;
  /** Word that a conversation changed; defaults to Redis on INBOX_EVENTS_CHANNEL. */
  inboxEvents?: InboxEvents;
  /** Heartbeat and lifetime of an inbox socket; tests shorten them. */
  inboxRecheckMs?: number;
  inboxLifetimeMs?: number;
  /** Word that a message of a channel changed; defaults to Redis on CHANNEL_EVENTS_CHANNEL. */
  channelEvents?: ChannelEvents;
  /** Heartbeat and lifetime of a channel socket; tests shorten them. */
  channelRecheckMs?: number;
  channelLifetimeMs?: number;
  /** Word about stream alerts; defaults to Redis on STREAM_ALERT_EVENTS_CHANNEL. */
  streamAlertEvents?: StreamAlertEvents;
  /** Heartbeat, lifetime and wait for the hello of a browser source; tests shorten them. */
  streamRecheckMs?: number;
  streamLifetimeMs?: number;
  streamHelloMs?: number;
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
  emails,
  storage,
  mediaJobs,
  postMails,
  exportJobs,
  paymentJobs,
  inboxJobs,
  forumMails,
  provider = config.stripe === null ? null : createStripeProvider(config.stripe),
  resolvers = {},
  mediaHolders = [],
  now = () => new Date(),
  keyPrefix = 'aera:',
  limiter = createLimiter(redis, `${keyPrefix}auth:`),
  oauth = createOAuthClients(config.oauth, now),
  logStream,
  orderEvents: givenOrderEvents,
  membershipEvents: givenMembershipEvents,
  actionLocks = createRedisActionLocks(redis, `${keyPrefix}action:`),
  orderRecheckMs = RECHECK_MS,
  inboxEvents: givenInboxEvents,
  inboxRecheckMs = INBOX_RECHECK_MS,
  inboxLifetimeMs = INBOX_LIFETIME_MS,
  channelEvents: givenChannelEvents,
  channelRecheckMs = CHANNEL_RECHECK_MS,
  channelLifetimeMs = CHANNEL_LIFETIME_MS,
  streamAlertEvents: givenStreamAlertEvents,
  streamRecheckMs = STREAM_RECHECK_MS,
  streamLifetimeMs = STREAM_LIFETIME_MS,
  streamHelloMs = STREAM_HELLO_MS,
}: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      ...(logStream === undefined ? {} : { stream: logStream }),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-csrf-token"]',
          'req.headers["x-stream-alert-token"]',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
      serializers: {
        // Query strings can carry the code of a sign-in with Apple or Google;
        // the log keeps the path only.
        req: (request) => ({
          method: request.method,
          url: request.url.replace(/\?.*$/s, ''),
          host: request.host,
          remoteAddress: request.ip,
        }),
      },
    },
    genReqId: requestIdFor,
    requestIdHeader: false,
    trustProxy: config.env === 'production',
    bodyLimit: 1_048_576,
  }).withTypeProvider<ZodTypeProvider>();

  // Before any route: a route that does not say whose data it serves, and
  // who may call it, is refused.
  requireRouteDeclarations(app);
  app.decorate(
    'access',
    // The rules of each section; a test may put its own in their place.
    createPlatformAccess({
      db,
      resolvers,
      mediaHolders,
      now,
      guestPurchaseDays: config.checkout.guestPurchaseDays,
    }),
  );

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  await app.register(helmet);
  await app.register(cookie);
  // The pages send nothing over a socket; a large frame is a mistake or worse.
  await app.register(websocket, { options: { maxPayload: 1024 } });
  const sessions = installSessions(app, { config, db, now });
  const purchaseKeys = installPurchaseKeys(app, config);
  installStaffCheck(app);

  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitPerMinute,
    timeWindow: '1 minute',
    redis,
    nameSpace: `${keyPrefix}rate:`,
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

  // No cache keeps an error: Cloudflare would otherwise hold a 404 by its
  // status for minutes (section 29), e.g. for a picture still being checked.
  app.setNotFoundHandler((request, reply) =>
    reply
      .code(404)
      .header('cache-control', 'no-store')
      .send(errorBody('not_found', 'Route not found', request.id)),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    reply.header('cache-control', 'no-store');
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
    if (error instanceof TooManyAttemptsError) {
      return reply
        .code(429)
        .header('retry-after', String(error.retryAfterSeconds))
        .send(errorBody(error.code, error.message, request.id));
    }
    if (error instanceof AccountLockedError) {
      return reply
        .code(403)
        .send(errorBody('account_locked', 'This account is locked', request.id));
    }
    if (error instanceof DbRuleViolation) {
      request.log.error({ err: error, rule: error.rule }, 'database rule violation');
      return reply.code(500).send(errorBody('internal_error', 'Something went wrong', request.id));
    }
    if (error instanceof ApiError) {
      // A failure on this side or at the payment provider: the client hears
      // only the code, so the reason goes to the log for whoever looks into it.
      if (error.statusCode >= 500 && error.cause !== undefined) {
        request.log.error({ code: error.code, cause: causeForLog(error.cause) }, 'request failed');
      }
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
  await app.register(authRoutes, { config, db, sessions, limiter, emails, now });
  await app.register(secondFactorRoutes, {
    config,
    db,
    sessions,
    limiter,
    challenges: createChallenges(redis, `${keyPrefix}challenge:`),
    totpBox: createSecretBox(config.auth.encryptionKey, 'totp'),
    now,
  });
  await app.register(oauthRoutes, {
    config,
    db,
    redis,
    sessions,
    limiter,
    clients: oauth,
    keyPrefix,
    now,
  });

  await app.register(mediaRoutes, { config, db, storage, jobs: mediaJobs, now });
  await app.register(onboardingRoutes, { config, db, emails, limiter, now });
  await app.register(guardianConsentRoutes, { config, db, now });
  await app.register(pageRoutes, { config, db, limiter, now });
  await app.register(launchRoutes, { config, db, jobs: paymentJobs, now });
  await app.register(payoutRoutes, { config, db, provider, emails, limiter, now });
  await app.register(payoutSetupRoutes, { config, db, provider, limiter, now });
  await app.register(incomeRoutes, { config, db, provider, now });
  await app.register(originRoutes, { config, db, limiter, now });
  await app.register(stripeWebhookRoutes, { db, provider, jobs: paymentJobs });
  await app.register(checkoutRoutes, { config, db, provider, purchaseKeys, limiter, now });
  // A connection of its own, opened at the first page that waits for an order.
  const orderEvents =
    givenOrderEvents ??
    createRedisOrderEvents(redis.duplicate({ lazyConnect: true }), ORDER_EVENTS_CHANNEL, app.log);
  if (givenOrderEvents === undefined) app.addHook('onClose', async () => orderEvents.close());
  await app.register(orderLiveRoutes, { config, db, orderEvents, recheckMs: orderRecheckMs });
  const membershipEvents =
    givenMembershipEvents ??
    createRedisMembershipEvents(
      redis.duplicate({ lazyConnect: true }),
      MEMBERSHIP_EVENTS_CHANNEL,
      app.log,
    );
  if (givenMembershipEvents === undefined) {
    app.addHook('onClose', async () => membershipEvents.close());
  }
  await app.register(membershipRoutes, {
    config,
    db,
    provider,
    purchaseKeys,
    limiter,
    membershipEvents,
    recheckMs: orderRecheckMs,
    now,
  });
  await app.register(myMembershipRoutes, {
    config,
    db,
    provider,
    emails,
    limiter,
    locks: actionLocks,
    now,
  });
  await app.register(recoveryRoutes, {
    config,
    db,
    provider,
    limiter,
    locks: actionLocks,
    now,
  });
  await app.register(offerRoutes, { config, db, jobs: mediaJobs, paymentJobs, now });
  await app.register(postRoutes, { config, db, jobs: mediaJobs, postMails, now });
  await app.register(broadcastRoutes, { config, db, postMails, now });
  await app.register(commentRoutes, { config, db, limiter, now });
  // Says over the shared connection; hears over one of its own, opened at the first page.
  const inboxEvents =
    givenInboxEvents ??
    createRedisInboxEvents(
      redis,
      redis.duplicate({ lazyConnect: true }),
      INBOX_EVENTS_CHANNEL,
      app.log,
    );
  if (givenInboxEvents === undefined) app.addHook('onClose', async () => inboxEvents.close());
  await app.register(forumRoutes, {
    config,
    db,
    limiter,
    storage,
    jobs: mediaJobs,
    emails,
    inboxJobs,
    inboxEvents,
    forumMails,
    now,
  });
  await app.register(followRoutes, { config, db, sessions, limiter, emails, now });
  await app.register(collectionRoutes, { config, db, now });
  await app.register(notificationRoutes, { config, db, now });
  await app.register(bellRoutes, { db, now });
  await app.register(libraryRoutes, { config, db, storage, exportJobs, now });
  await app.register(deletionRoutes, {
    config,
    db,
    sessions,
    mediaJobs,
    paymentJobs,
    provider,
    now,
  });
  await app.register(studioRoutes, { config, db, now });
  await app.register(promoRoutes, { config, db, limiter, now });
  await app.register(giftRoutes, {
    config,
    db,
    provider,
    emails,
    limiter,
    locks: actionLocks,
    now,
  });
  await app.register(discoverRoutes, { db, now });
  await app.register(moderationRoutes, { config, db, limiter, now });
  await app.register(appealRoutes, { db, limiter, now });
  const channelEvents =
    givenChannelEvents ??
    createRedisChannelEvents(
      redis,
      redis.duplicate({ lazyConnect: true }),
      CHANNEL_EVENTS_CHANNEL,
      app.log,
    );
  if (givenChannelEvents === undefined) app.addHook('onClose', async () => channelEvents.close());
  await app.register(adminRoutes, {
    config,
    db,
    emails,
    storage,
    jobs: paymentJobs,
    mediaJobs,
    channelEvents,
    now,
  });
  await app.register(adminPayoutRoutes, { config, db, emails, now });
  await app.register(inboxRoutes, { config, db, inboxJobs, inboxEvents, limiter, now });
  await app.register(inboxStudioRoutes, { config, db, inboxJobs, inboxEvents, now });
  await app.register(inboxLiveRoutes, {
    config,
    db,
    inboxEvents,
    recheckMs: inboxRecheckMs,
    lifetimeMs: inboxLifetimeMs,
    now,
  });
  await app.register(channelRoutes, {
    config,
    db,
    limiter,
    channelEvents,
    storage,
    jobs: mediaJobs,
    emails,
    recheckMs: channelRecheckMs,
    lifetimeMs: channelLifetimeMs,
    now,
  });
  const streamAlertEvents =
    givenStreamAlertEvents ??
    createRedisStreamAlertEvents(
      redis,
      redis.duplicate({ lazyConnect: true }),
      STREAM_ALERT_EVENTS_CHANNEL,
      app.log,
    );
  if (givenStreamAlertEvents === undefined) {
    app.addHook('onClose', async () => streamAlertEvents.close());
  }
  await app.register(streamAlertRoutes, {
    config,
    db,
    storage,
    limiter,
    streamAlertEvents,
    recheckMs: streamRecheckMs,
    lifetimeMs: streamLifetimeMs,
    helloMs: streamHelloMs,
    now,
  });

  app.get(
    '/v1/openapi.json',
    {
      schema: { hide: true },
      config: {
        auth: 'public',
        tenancy: { kind: 'none', reason: 'Describes the API; holds no data' },
      },
    },
    async () => app.swagger(),
  );

  return app;
}
