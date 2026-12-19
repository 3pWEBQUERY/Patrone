import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import { zipSync, strToU8 } from 'fflate';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { AccessControl } from '@aera/access';
import {
  liveAndTrashed,
  type DataExportRow,
  type Database,
  type HeldEntitlement,
  type PersonalData,
} from '@aera/db';
import { EXPORT_PARTS, exportExpiresAt, type ExportPart, type Viewer } from '@aera/domain';
import {
  DATA_EXPORT_JOB_OPTIONS,
  DATA_EXPORT_QUEUE,
  EMAIL_QUEUE,
  dataExportJob,
  type DataExportJob,
  type EmailJob,
} from '@aera/email';
import { messages, type Locale } from '@aera/i18n';
import { exportKey, type Storage } from '@aera/storage';

/**
 * A person's export of their own data (PRD F-7, section 12; F-50): a ZIP
 * with one JSON file per part and a README, written to the bucket, then an
 * e-mail that it is ready. Entitlements come from the one access check, and
 * so does every post title: a title is in the archive only where the person
 * may still see the post.
 *
 * An export is taken on with a lease. An attempt that goes wrong hands it
 * back to the queue for the next attempt; the last one fails it. The hourly
 * sweep queues exports whose job was lost or whose worker stopped, and gives
 * up those asked for more than GIVE_UP_AFTER_MS ago.
 */

/** A lease this old belongs to a worker that stopped; the export is taken on again. */
export const LEASE_MS = 15 * 60_000;
/** A queued export not taken on for this long lost its job. */
export const LOST_AFTER_MS = 15 * 60_000;
/** An export still not ready this long after it was asked for is given up. */
export const GIVE_UP_AFTER_MS = 24 * 3_600_000;
/** How often the worker looks for lost and stopped exports. */
export const SWEEP_EVERY_MS = 60 * 60_000;
/** How many exports one sweep handles at most; the next sweep finds the rest. */
export const SWEEP_LIMIT = 500;
const DAY_SECONDS = 24 * 60 * 60;

export interface QueuedJob<T> {
  readonly id: string;
  readonly data: T;
  /** Milliseconds to wait before the job runs; none for at once. */
  readonly delay?: number;
}

export interface DataExportDeps {
  readonly db: Database;
  readonly access: AccessControl;
  readonly storage: Pick<Storage, 'write'>;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Puts exports into this worker's own queue (the sweep). */
  readonly exports: { queue(jobs: readonly QueuedJob<DataExportJob>[]): Promise<void> };
  readonly platform: { readonly webOrigin: string; readonly timeZone: string };
  /** Days the archive can be downloaded (DATA_EXPORT_KEEP_DAYS). */
  readonly keepDays: number;
  readonly logger: Logger;
  readonly now: () => Date;
}

export type BuildOutcome =
  | { readonly kind: 'skipped' | 'gone' | 'taken_over' }
  | { readonly kind: 'ready'; readonly byteSize: number };

/** The page of the account where the person downloads the archive. */
export function dataPageUrl(webOrigin: string): string {
  return new URL('/konto/daten', webOrigin).toString();
}

type Titles = ReadonlyMap<string, string>;

/**
 * The titles of these posts or the names of these products, for those the
 * person may still see; the access check decides per creator, the names come
 * from that creator only.
 */
async function visibleNames(
  deps: DataExportDeps,
  viewer: Viewer,
  type: 'post' | 'product',
  refs: readonly { readonly creatorId: string; readonly id: string }[],
): Promise<Titles> {
  const byCreator = new Map<string, Set<string>>();
  for (const { creatorId, id } of refs) {
    const ids = byCreator.get(creatorId) ?? new Set<string>();
    ids.add(id);
    byCreator.set(creatorId, ids);
  }
  const names = new Map<string, string>();
  for (const [creatorId, ids] of byCreator) {
    const decisions = await deps.access.canAccessMany(viewer, creatorId, type, [...ids]);
    const allowed = [...ids].filter((id) => decisions.get(id)?.allowed === true);
    if (allowed.length === 0) continue;
    const tenant = deps.db.forCreator(creatorId);
    // What the creator deleted since stays its buyer's, with its name (F-59).
    const rows =
      type === 'post'
        ? (
            await liveAndTrashed((trash) =>
              tenant.post.findMany({
                where: { id: { in: allowed }, ...trash },
                select: { id: true, title: true },
              }),
            )
          ).map((row) => [row.id, row.title] as const)
        : (
            await liveAndTrashed((trash) =>
              tenant.product.findMany({
                where: { id: { in: allowed }, ...trash },
                select: { id: true, name: true },
              }),
            )
          ).map((row) => [row.id, row.name] as const);
    for (const [id, name] of rows) names.set(id, name);
  }
  return names;
}

const json = (value: unknown) => strToU8(`${JSON.stringify(value, null, 2)}\n`);

/** The text of the README, in the language the export was asked in. */
export function readme(locale: Locale, email: string, madeAt: Date, timeZone: string): string {
  const texts = messages[locale].dataExport.readme;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(madeAt);
  return [
    texts.title,
    '',
    texts.made.replace('{date}', date).replace('{email}', email),
    '',
    texts.intro,
    '',
    ...EXPORT_PARTS.map((part) => `${part}.json – ${texts.parts[part]}`),
    '',
    texts.times,
    '',
    texts.notIncluded,
    '',
  ].join('\n');
}

/** The JSON files of the archive, one per part (EXPORT_PARTS). */
export function archiveParts(
  data: PersonalData,
  entitlements: readonly HeldEntitlement[],
  titles: Titles,
  productNames: Titles,
): Record<ExportPart, unknown> {
  const address = (creatorId: string | null) =>
    creatorId === null ? null : (data.addresses.get(creatorId) ?? null);
  const titleOf = (postId: string) => titles.get(postId) ?? null;
  return {
    account: data.account,
    'sign-in': data.signIn,
    teams: data.creators.map((creator) => ({
      creatorId: creator.creatorId,
      address: creator.address,
      role: creator.role,
      since: creator.since,
    })),
    pages: {
      pages: data.creators.map(({ role: _role, since: _since, ...creator }) => creator),
      guardianConsents: data.consents.map((consent) => ({
        ...consent,
        address: address(consent.creatorId),
      })),
    },
    entitlements: entitlements.map((row) => ({ ...row, address: address(row.creatorId) })),
    purchases: data.purchases.map((row) => ({
      ...row,
      address: address(row.creatorId),
      postTitle: row.postId === null ? null : titleOf(row.postId),
      productName: row.productId === null ? null : (productNames.get(row.productId) ?? null),
    })),
    conversations: data.conversations.map((row) => ({ ...row, address: address(row.creatorId) })),
    polls: data.pollVotes.map((row) => ({
      ...row,
      address: address(row.creatorId),
      postTitle: titleOf(row.postId),
    })),
    comments: {
      comments: data.comments.map((row) => ({
        ...row,
        address: address(row.creatorId),
        postTitle: titleOf(row.postId),
      })),
      hearts: data.hearts.map((row) => ({
        ...row,
        address: address(row.creatorId),
        postTitle: titleOf(row.postId),
      })),
    },
    forum: {
      topics: data.forum.topics.map((row) => ({ ...row, address: address(row.creatorId) })),
      replies: data.forum.replies.map((row) => ({ ...row, address: address(row.creatorId) })),
      votes: data.forum.votes.map((row) => ({ ...row, address: address(row.creatorId) })),
      pollVotes: data.forum.pollVotes.map((row) => ({
        ...row,
        address: address(row.creatorId),
      })),
    },
    channels: {
      messages: data.channels.messages.map((row) => ({
        ...row,
        address: address(row.creatorId),
      })),
      reads: data.channels.reads.map((row) => ({ ...row, address: address(row.creatorId) })),
      reactions: data.channels.reactions.map((row) => ({
        ...row,
        address: address(row.creatorId),
      })),
    },
    emails: data.emails.map((row) => ({
      ...row,
      address: address(row.creatorId),
      postTitle: titleOf(row.postId),
    })),
    notifications: data.notifications.map((row) => ({ ...row, address: address(row.creatorId) })),
    reports: data.reports.map((row) => ({ ...row, address: address(row.creatorId) })),
    moderation: data.moderation.map((row) => ({ ...row, address: address(row.creatorId) })),
    activity: data.activity.map((row) => ({ ...row, address: address(row.creatorId) })),
    uploads: data.uploads.map((row) => ({ ...row, address: address(row.creatorId) })),
    playback: data.playback.map((row) => ({
      ...row,
      address: address(row.creatorId),
      postTitle: titleOf(row.postId),
    })),
    discover: {
      watchlist: data.discover.watchlist.map((row) => ({
        ...row,
        address: address(row.creatorId),
      })),
      signals: data.discover.signals.map((row) => ({ ...row, address: address(row.creatorId) })),
    },
    origins: data.origins.map((row) => ({ ...row, address: address(row.creatorId) })),
    exports: data.exports,
  };
}

async function writeArchive(
  deps: DataExportDeps,
  claimed: DataExportRow,
  lease: Date,
): Promise<BuildOutcome> {
  const data = await deps.db.privacy.personalDataOf(claimed.userId);
  if (data === null) {
    await deps.db.exports.fail(claimed.id, lease, deps.now());
    return { kind: 'gone' };
  }
  const viewer: Viewer = { kind: 'user', userId: claimed.userId };
  const postRefs = [
    ...data.pollVotes,
    ...data.comments,
    ...data.hearts,
    ...data.emails,
    ...data.playback,
    ...data.purchases,
  ].flatMap(({ creatorId, postId }) => (postId === null ? [] : [{ creatorId, id: postId }]));
  const productRefs = data.purchases.flatMap(({ creatorId, productId }) =>
    productId === null ? [] : [{ creatorId, id: productId }],
  );
  const [entitlements, titles, productNames] = await Promise.all([
    deps.access.entitlementsOf(viewer),
    visibleNames(deps, viewer, 'post', postRefs),
    visibleNames(deps, viewer, 'product', productRefs),
  ]);
  const parts = archiveParts(data, entitlements, titles, productNames);
  const files: Record<string, Uint8Array> = {
    'README.txt': strToU8(
      readme(claimed.locale, data.account.email, lease, deps.platform.timeZone),
    ),
  };
  for (const part of EXPORT_PARTS) files[`${part}.json`] = json(parts[part]);
  const archive = zipSync(files, { level: 6, mtime: lease });
  await deps.storage.write(exportKey(claimed.userId, claimed.id), Buffer.from(archive), {
    contentType: 'application/zip',
  });

  const finishedAt = deps.now();
  const expiresAt = exportExpiresAt(finishedAt, deps.keepDays);
  const finished = await deps.db.exports.finish(claimed.id, lease, {
    byteSize: archive.byteLength,
    finishedAt,
    expiresAt,
  });
  // Another worker took the export over; it finishes and tells the person.
  if (!finished) return { kind: 'taken_over' };
  try {
    await deps.emails.queue([
      {
        id: `export_${claimed.id}`,
        data: {
          kind: 'data_export_ready',
          to: data.account.email,
          locale: claimed.locale,
          url: dataPageUrl(deps.platform.webOrigin),
          expiresAt: expiresAt.toISOString(),
          timeZone: deps.platform.timeZone,
        },
      },
    ]);
  } catch (error) {
    // The archive is ready and listed under «Daten»; only the e-mail is missing.
    deps.logger.error(
      { exportId: claimed.id, reason: (error as Error).message },
      'data export ready, but its e-mail could not be queued',
    );
  }
  return { kind: 'ready', byteSize: archive.byteLength };
}

/** Writes one export; on the last attempt a failure fails the export. */
export async function buildExport(
  deps: DataExportDeps,
  exportId: string,
  attempt: { readonly final: boolean },
): Promise<BuildOutcome> {
  const lease = deps.now();
  const claimed = await deps.db.exports.claim(
    exportId,
    lease,
    new Date(lease.getTime() - LEASE_MS),
  );
  if (claimed === null) return { kind: 'skipped' };
  try {
    const outcome = await writeArchive(deps, claimed, lease);
    deps.logger.info({ exportId, outcome: outcome.kind }, 'data export written');
    return outcome;
  } catch (error) {
    if (attempt.final) await deps.db.exports.fail(exportId, lease, deps.now());
    else await deps.db.exports.release(exportId, lease);
    throw error;
  }
}

/** Queues exports that were lost or stopped; gives up those asked for too long ago. */
export async function sweepDataExports(
  deps: DataExportDeps,
): Promise<{ requeued: number; givenUp: number }> {
  const at = deps.now();
  const staleBefore = new Date(at.getTime() - LEASE_MS);
  const giveUpBefore = new Date(at.getTime() - GIVE_UP_AFTER_MS);
  const stalled = await deps.db.exports.stalled({
    lostBefore: new Date(at.getTime() - LOST_AFTER_MS),
    staleBefore,
    limit: SWEEP_LIMIT,
  });
  const requeue: QueuedJob<DataExportJob>[] = [];
  let givenUp = 0;
  for (const entry of stalled) {
    if (entry.requestedAt >= giveUpBefore) {
      requeue.push({
        id: `sweep_${entry.id}_${at.getTime()}`,
        data: { kind: 'build', exportId: entry.id },
      });
      continue;
    }
    const claimed = await deps.db.exports.claim(entry.id, at, staleBefore);
    if (claimed !== null && (await deps.db.exports.fail(entry.id, at, at))) givenUp += 1;
  }
  if (requeue.length > 0) await deps.exports.queue(requeue);
  deps.logger.info({ requeued: requeue.length, givenUp }, 'data exports swept');
  return { requeued: requeue.length, givenUp };
}

export function dataExportProcessor(deps: DataExportDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = dataExportJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'data export job is invalid');
      throw new UnrecoverableError('invalid data export job');
    }
    if (parsed.data.kind === 'sweep') return sweepDataExports(deps);
    const attempts = job.opts.attempts ?? 1;
    return buildExport(deps, parsed.data.exportId, { final: job.attemptsMade + 1 >= attempts });
  };
}

export interface DataExportWorkerDeps extends Omit<DataExportDeps, 'emails' | 'exports'> {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly prefix: string;
}

export interface DataExportWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

/** Starts the consumer and the hourly sweep. One export at a time. */
export async function startDataExportWorker(deps: DataExportWorkerDeps): Promise<DataExportWorker> {
  const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: DAY_SECONDS },
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const exportQueue = new Queue<DataExportJob>(DATA_EXPORT_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: DATA_EXPORT_JOB_OPTIONS,
  });
  const full: DataExportDeps = {
    ...deps,
    emails: {
      async queue(jobs) {
        await emailQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
    exports: {
      async queue(jobs) {
        await exportQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
  };
  const worker = new Worker(DATA_EXPORT_QUEUE, dataExportProcessor(full), {
    connection: deps.connection,
    concurrency: 1,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'data export job failed',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'data export worker error');
  });
  await exportQueue.upsertJobScheduler(
    'data-export-sweep',
    { every: SWEEP_EVERY_MS },
    { name: 'sweep', data: { kind: 'sweep' } },
  );
  return {
    worker,
    async close() {
      await worker.close();
      await Promise.all([emailQueue.close(), exportQueue.close()]);
    },
  };
}
