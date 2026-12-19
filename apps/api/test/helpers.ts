import pg from 'pg';
import { Redis } from 'ioredis';
import type { FastifyInstance } from 'fastify';
import { loadApiConfig, type ApiConfig, type AuthConfig } from '@aera/config';
import { createDatabase, type Database } from '@aera/db';
import type { EmailJob } from '@aera/email/jobs';
import type { MediaJob } from '@aera/media';
import { createStorage, type Storage } from '@aera/storage';
import type { MediaHolders, ResourceResolvers } from '@aera/access';
import { buildApp } from '../src/app.js';
import type { Limiter } from '../src/auth/limiter.js';
import type { OAuthClients } from '../src/auth/oauth.js';
import type { DataExportJobs } from '../src/data-export-jobs.js';
import type { EmailOutbox } from '../src/email-outbox.js';
import type { InboxEvents } from '../src/inbox-events.js';
import type { ChannelEvents } from '../src/channel-events.js';
import type { ForumMailJobs } from '../src/forum-mail-jobs.js';
import type { InboxJobs } from '../src/inbox-jobs.js';
import type { MediaJobs } from '../src/media-jobs.js';
import type { MembershipEvents, OrderEvents } from '../src/order-events.js';
import type { PaymentJobs } from '../src/payment-jobs.js';
import type { PaymentProvider } from '@aera/payments';
import type { PostMailJobs } from '../src/post-mail-jobs.js';
import type { StreamAlertEvents } from '../src/stream-alert-events.js';

/** The bucket of the API tests; nothing touches the development bucket. */
export const TEST_BUCKET = 'aera-test-api';

export interface TestApp {
  app: FastifyInstance;
  config: ApiConfig;
  pool: pg.Pool;
  redis: Redis;
  db: Database;
  emails: RecordingOutbox;
  storage: Storage;
  mediaJobs: RecordingMediaJobs;
  postMails: RecordingPostMailJobs;
  exportJobs: RecordingDataExportJobs;
  paymentJobs: RecordingPaymentJobs;
  inboxJobs: RecordingInboxJobs;
  forumMails: RecordingForumMailJobs;
  /** The app's Redis key prefix, unique per test app. */
  keyPrefix: string;
  close: () => Promise<void>;
}

/** Keeps the e-mails the app would hand to the worker. */
export interface RecordingOutbox extends EmailOutbox {
  readonly sent: EmailJob[];
}

export function recordingOutbox(): RecordingOutbox {
  const sent: EmailJob[] = [];
  return {
    sent,
    send: async (job) => {
      sent.push(job);
    },
    close: async () => {},
  };
}

/** Keeps the jobs the app would hand to the media worker. */
export interface RecordingMediaJobs extends MediaJobs {
  readonly queued: MediaJob[];
}

export function recordingMediaJobs(): RecordingMediaJobs {
  const queued: MediaJob[] = [];
  return {
    queued,
    enqueue: async (job) => {
      queued.push(job);
    },
    close: async () => {},
  };
}

/** Keeps the post e-mails the app would hand to the worker, with their time. */
export interface RecordingPostMailJobs extends PostMailJobs {
  readonly scheduled: { creatorId: string; mailingId: string; at: Date }[];
  readonly broadcasts: { creatorId: string; broadcastId: string }[];
  readonly notices: { creatorId: string; postId: string; at: Date }[];
}

export function recordingPostMailJobs(): RecordingPostMailJobs {
  const scheduled: { creatorId: string; mailingId: string; at: Date }[] = [];
  const broadcasts: { creatorId: string; broadcastId: string }[] = [];
  const notices: { creatorId: string; postId: string; at: Date }[] = [];
  return {
    scheduled,
    broadcasts,
    notices,
    schedule: async (mailing, at) => {
      scheduled.push({ ...mailing, at });
    },
    broadcast: async (ref) => {
      broadcasts.push({ ...ref });
    },
    notice: async (ref, at) => {
      notices.push({ ...ref, at });
    },
    close: async () => {},
  };
}

/** Keeps the exports the app would hand to the worker. */
export interface RecordingDataExportJobs extends DataExportJobs {
  readonly queued: string[];
}

export function recordingDataExportJobs(): RecordingDataExportJobs {
  const queued: string[] = [];
  return {
    queued,
    queue: async (exportId) => {
      queued.push(exportId);
    },
    close: async () => {},
  };
}

/** Keeps the provider events the app would hand to the worker. */
export interface RecordingPaymentJobs extends PaymentJobs {
  readonly queued: string[];
  /** Closures handed to the worker, as `creatorId/closureId`. */
  readonly closures: string[];
  /** Tier closures handed to the worker, as `creatorId/closureId` (F-63). */
  readonly tierClosures: string[];
  /** Refunds handed to the worker, as `creatorId/refundId`. */
  readonly refunds: string[];
  /** Runs for deleted accounts handed to the worker (F-54). */
  deletedAccounts: number;
  /** Makes the next calls fail, as with Redis down. */
  failing: boolean;
}

export function recordingPaymentJobs(): RecordingPaymentJobs {
  const queued: string[] = [];
  const closures: string[] = [];
  const tierClosures: string[] = [];
  const refunds: string[] = [];
  const jobs: RecordingPaymentJobs = {
    queued,
    closures,
    tierClosures,
    refunds,
    deletedAccounts: 0,
    failing: false,
    queueEvent: async (eventId) => {
      if (jobs.failing) throw new Error('queue unreachable');
      queued.push(eventId);
    },
    queueClosure: async (creatorId, closureId) => {
      if (jobs.failing) throw new Error('queue unreachable');
      closures.push(`${creatorId}/${closureId}`);
    },
    queueTierClosure: async (creatorId, closureId) => {
      if (jobs.failing) throw new Error('queue unreachable');
      tierClosures.push(`${creatorId}/${closureId}`);
    },
    queueRefund: async (creatorId, refundId) => {
      if (jobs.failing) throw new Error('queue unreachable');
      refunds.push(`${creatorId}/${refundId}`);
    },
    queueDeletedAccounts: async () => {
      if (jobs.failing) throw new Error('queue unreachable');
      jobs.deletedAccounts += 1;
    },
    close: async () => {},
  };
  return jobs;
}

/** Keeps the inbox e-mails the app would hand to the worker. */
export interface RecordingInboxJobs extends InboxJobs {
  /** As `creatorId/conversationId/to`. */
  readonly notified: string[];
  /** Makes the next calls fail, as with Redis down. */
  failing: boolean;
}

export function recordingInboxJobs(): RecordingInboxJobs {
  const notified: string[] = [];
  const jobs: RecordingInboxJobs = {
    notified,
    failing: false,
    queueNotify: async ({ creatorId, conversationId, to }) => {
      if (jobs.failing) throw new Error('queue unreachable');
      notified.push(`${creatorId}/${conversationId}/${to}`);
    },
    close: async () => {},
  };
  return jobs;
}

/** Keeps the forum's e-mail jobs the app would hand to the worker. */
export interface RecordingForumMailJobs extends ForumMailJobs {
  /** The jobs as handed over. */
  readonly jobs: Parameters<ForumMailJobs['written']>[0][];
  /** Makes the next calls fail, as with Redis down. */
  failing: boolean;
}

export function recordingForumMailJobs(): RecordingForumMailJobs {
  const recorded: RecordingForumMailJobs = {
    jobs: [],
    failing: false,
    written: async (input) => {
      if (recorded.failing) throw new Error('queue unreachable');
      recorded.jobs.push(input);
    },
    close: async () => {},
  };
  return recorded;
}
/** Sign-in settings of the local .env with some values replaced. */
export function authConfig(overrides: Partial<AuthConfig> = {}): AuthConfig {
  return { ...loadApiConfig().auth, ...overrides };
}

export function testConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  // Payments stay off unless a test switches them on with its own provider.
  return { ...loadApiConfig(), logLevel: 'silent', stripe: null, ...overrides };
}

/** Builds the app against the real Postgres and Redis from docker-compose.yml. */
export async function createTestApp(
  overrides: Partial<ApiConfig> = {},
  options: {
    redis?: Redis;
    pool?: pg.Pool;
    db?: Database;
    resolvers?: ResourceResolvers;
    mediaHolders?: readonly MediaHolders[];
    emails?: RecordingOutbox;
    storage?: Storage;
    mediaJobs?: RecordingMediaJobs;
    postMails?: RecordingPostMailJobs;
    exportJobs?: RecordingDataExportJobs;
    paymentJobs?: RecordingPaymentJobs;
    inboxJobs?: RecordingInboxJobs;
    forumMails?: RecordingForumMailJobs;
    inboxEvents?: InboxEvents;
    inboxRecheckMs?: number;
    inboxLifetimeMs?: number;
    channelEvents?: ChannelEvents;
    channelRecheckMs?: number;
    channelLifetimeMs?: number;
    /** The payment provider; without one the app has none, whatever the .env says. */
    provider?: PaymentProvider | null;
    now?: () => Date;
    limiter?: Limiter;
    oauth?: OAuthClients;
    logStream?: { write(line: string): void };
    orderEvents?: OrderEvents;
    membershipEvents?: MembershipEvents;
    orderRecheckMs?: number;
    streamAlertEvents?: StreamAlertEvents;
    streamRecheckMs?: number;
    streamLifetimeMs?: number;
    streamHelloMs?: number;
  } = {},
): Promise<TestApp> {
  const config = testConfig(overrides);
  const pool = options.pool ?? new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
  const redis = options.redis ?? new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
  // Tests that read or write data pass the database of their test file.
  const db = options.db ?? createDatabase(config.databaseUrl, { maxConnections: 1 });
  const emails = options.emails ?? recordingOutbox();
  const storage = options.storage ?? createStorage({ ...config.storage, bucket: TEST_BUCKET });
  const mediaJobs = options.mediaJobs ?? recordingMediaJobs();
  const postMails = options.postMails ?? recordingPostMailJobs();
  const exportJobs = options.exportJobs ?? recordingDataExportJobs();
  const paymentJobs = options.paymentJobs ?? recordingPaymentJobs();
  const inboxJobs = options.inboxJobs ?? recordingInboxJobs();
  const forumMails = options.forumMails ?? recordingForumMailJobs();
  // Limits count per test app, so parallel test files never share a counter.
  const keyPrefix = `aera:test:${crypto.randomUUID()}:`;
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
    // Tests never reach Stripe itself: a provider is always passed in.
    provider: options.provider ?? null,
    keyPrefix,
    ...(options.resolvers ? { resolvers: options.resolvers } : {}),
    ...(options.mediaHolders ? { mediaHolders: options.mediaHolders } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.limiter ? { limiter: options.limiter } : {}),
    ...(options.oauth ? { oauth: options.oauth } : {}),
    ...(options.logStream ? { logStream: options.logStream } : {}),
    ...(options.orderEvents ? { orderEvents: options.orderEvents } : {}),
    ...(options.membershipEvents ? { membershipEvents: options.membershipEvents } : {}),
    ...(options.orderRecheckMs ? { orderRecheckMs: options.orderRecheckMs } : {}),
    ...(options.inboxEvents ? { inboxEvents: options.inboxEvents } : {}),
    ...(options.inboxRecheckMs ? { inboxRecheckMs: options.inboxRecheckMs } : {}),
    ...(options.inboxLifetimeMs ? { inboxLifetimeMs: options.inboxLifetimeMs } : {}),
    ...(options.channelEvents ? { channelEvents: options.channelEvents } : {}),
    ...(options.channelRecheckMs ? { channelRecheckMs: options.channelRecheckMs } : {}),
    ...(options.channelLifetimeMs ? { channelLifetimeMs: options.channelLifetimeMs } : {}),
    ...(options.streamAlertEvents ? { streamAlertEvents: options.streamAlertEvents } : {}),
    ...(options.streamRecheckMs ? { streamRecheckMs: options.streamRecheckMs } : {}),
    ...(options.streamLifetimeMs ? { streamLifetimeMs: options.streamLifetimeMs } : {}),
    ...(options.streamHelloMs ? { streamHelloMs: options.streamHelloMs } : {}),
  });
  return {
    app,
    config,
    pool,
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
    keyPrefix,
    close: async () => {
      await app.close();
      if (!options.storage) storage.close();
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
