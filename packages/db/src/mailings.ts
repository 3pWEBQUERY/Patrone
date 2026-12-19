import type { Database } from './database.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * E-mails of posts (I-8). The worker asks the one access check which fans
 * may read a post; this module only tells it where to write to them, and
 * which mailings are due across creators.
 */

export interface MailAddress {
  readonly userId: string;
  readonly email: string;
  /** Language of e-mails (de-CH or en). */
  readonly locale: string;
}

export interface MailDirectory {
  /** Addresses and languages of these people; unknown ids and deleted accounts are left out. */
  addressesOf(userIds: readonly string[]): Promise<MailAddress[]>;
}

export function createMailDirectory(client: PrismaClient): MailDirectory {
  return {
    async addressesOf(userIds) {
      const ids = [...new Set(userIds.filter(isUuid))];
      if (ids.length === 0) return [];
      const users = await client.user.findMany({
        // A deleted account receives nothing (F-15).
        where: { id: { in: ids }, anonymizedAt: null },
        select: { id: true, email: true, locale: true },
      });
      return users.map((user) => ({ userId: user.id, email: user.email, locale: user.locale }));
    },
  };
}

export interface DueMailing {
  readonly creatorId: string;
  readonly mailingId: string;
}

/**
 * Mailings whose post is live and that are still waiting (a next wave only
 * once its time has come), or that the worker took on before `staleBefore`
 * and never finished (it stopped half-way). Runs across creators, so it goes through the audited platform
 * access, with one audit entry per run.
 */
export async function duePostMailings(
  db: Database,
  options: { readonly now: Date; readonly staleBefore: Date; readonly limit: number },
): Promise<DueMailing[]> {
  const { now, staleBefore, limit } = options;
  return db.withPlatformAccess(
    {
      actor: { kind: 'service', name: 'worker.post-mail' },
      action: 'post_mailings.sweep',
      target: { type: 'table', id: 'post_mailings' },
      reason: `Liegengebliebene Beitrags-E-Mails finden, fällig bis ${now.toISOString()}`,
      metadata: { due: now.toISOString(), staleBefore: staleBefore.toISOString(), limit },
    },
    async (client) => {
      const rows = await client.postMailing.findMany({
        where: {
          OR: [
            // A next wave (early access, F-93 point 3) waits for its time.
            { state: 'pending', OR: [{ nextAt: null }, { nextAt: { lte: now } }] },
            { state: 'sending', startedAt: { lt: staleBefore } },
          ],
          post: {
            deletedAt: null,
            OR: [
              { status: 'published', publishedAt: { lte: now } },
              { status: 'scheduled', publishAt: { lte: now } },
            ],
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, creatorId: true },
      });
      return rows.map((row) => ({ creatorId: row.creatorId, mailingId: row.id }));
    },
  );
}

export interface DueBroadcast {
  readonly creatorId: string;
  readonly broadcastId: string;
}

/**
 * Broadcasts (F-93) still waiting, or taken on before `staleBefore` and never
 * finished. Runs across creators, through the audited platform access.
 */
export async function dueBroadcasts(
  db: Database,
  options: { readonly now: Date; readonly staleBefore: Date; readonly limit: number },
): Promise<DueBroadcast[]> {
  const { now, staleBefore, limit } = options;
  return db.withPlatformAccess(
    {
      actor: { kind: 'service', name: 'worker.post-mail' },
      action: 'broadcasts.sweep',
      target: { type: 'table', id: 'broadcasts' },
      reason: `Liegengebliebene Rundnachrichten finden, Stand ${now.toISOString()}`,
      metadata: { at: now.toISOString(), staleBefore: staleBefore.toISOString(), limit },
    },
    async (client) => {
      const rows = await client.broadcast.findMany({
        where: {
          OR: [{ state: 'pending' }, { state: 'sending', startedAt: { lt: staleBefore } }],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, creatorId: true },
      });
      return rows.map((row) => ({ creatorId: row.creatorId, broadcastId: row.id }));
    },
  );
}

export interface DuePostNotice {
  readonly creatorId: string;
  readonly postId: string;
}

/**
 * The bell's news of posts (F-97) that is due and still not told: its job
 * was lost, or the worker stopped. Only live posts; runs across creators,
 * through the audited platform access.
 */
export async function duePostNotices(
  db: Database,
  options: { readonly now: Date; readonly limit: number },
): Promise<DuePostNotice[]> {
  const { now, limit } = options;
  return db.withPlatformAccess(
    {
      actor: { kind: 'service', name: 'worker.post-mail' },
      action: 'post_notices.sweep',
      target: { type: 'table', id: 'post_notices' },
      reason: `Liegengebliebene Glocken-Meldungen zu Beiträgen finden, fällig bis ${now.toISOString()}`,
      metadata: { due: now.toISOString(), limit },
    },
    async (client) => {
      const rows = await client.postNotice.findMany({
        where: {
          nextAt: { lte: now },
          post: {
            deletedAt: null,
            OR: [
              { status: 'published', publishedAt: { lte: now } },
              { status: 'scheduled', publishAt: { lte: now } },
            ],
          },
        },
        orderBy: [{ nextAt: 'asc' }, { postId: 'asc' }],
        take: limit,
        select: { postId: true, creatorId: true },
      });
      return rows.map((row) => ({ creatorId: row.creatorId, postId: row.postId }));
    },
  );
}
