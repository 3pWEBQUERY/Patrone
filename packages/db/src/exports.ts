import type { ExportStatus } from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import { isUniqueViolation } from './errors.js';
import { isUuid } from './tenant.js';

/**
 * A person's exports of their own data (PRD F-7, section 12; F-50). Every
 * operation acts for one person or on one export; no creator data.
 *
 * queued → running → ready → expired, or running → failed. The worker takes
 * an export on with a lease (`startedAt`); one whose worker stopped is taken
 * on again once the lease is old; the worker's sweep gives up one asked
 * for too long ago by taking it on and failing it. The database allows one queued or running export per person.
 */

export type ExportLocale = 'de-CH' | 'en';

export interface DataExportRow {
  readonly id: string;
  readonly userId: string;
  readonly status: ExportStatus;
  readonly locale: ExportLocale;
  readonly requestedAt: Date;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly byteSize: number | null;
}

export interface DataExports {
  /**
   * Asks for an export. While one of the person's is still queued or
   * running, that one is returned instead (`created: false`).
   */
  request(
    userId: string,
    locale: ExportLocale,
    now: Date,
  ): Promise<{ created: boolean; entry: DataExportRow }>;
  /** The person's exports, newest first. */
  listOf(userId: string, limit: number): Promise<DataExportRow[]>;
  /** One export of the person; null for anyone else's. */
  find(userId: string, exportId: string): Promise<DataExportRow | null>;
  /**
   * For the worker: takes on a queued export, or a running one whose lease
   * began before `staleBefore`. The lease is `now`; null when there is
   * nothing to do (another worker holds it, or it is finished).
   */
  claim(exportId: string, now: Date, staleBefore: Date): Promise<DataExportRow | null>;
  /** The archive is written; only while the lease still holds. */
  finish(
    exportId: string,
    lease: Date,
    result: { byteSize: number; finishedAt: Date; expiresAt: Date },
  ): Promise<boolean>;
  /** The worker gives up; only while the lease still holds. */
  fail(exportId: string, lease: Date, now: Date): Promise<boolean>;
  /** An attempt went wrong and another follows: back to the queue. */
  release(exportId: string, lease: Date): Promise<boolean>;
  /**
   * For the worker's sweep: exports queued before `lostBefore` (their job
   * was lost) and running ones whose lease began before `staleBefore`.
   */
  stalled(input: {
    lostBefore: Date;
    staleBefore: Date;
    limit: number;
  }): Promise<{ id: string; status: 'queued' | 'running'; requestedAt: Date }[]>;
  /** For the cleanup: ready archives whose time is up, the oldest first. */
  due(now: Date, limit: number): Promise<{ id: string; userId: string }[]>;
  /** Marks a ready archive whose time is up as gone. */
  expire(exportId: string, now: Date): Promise<boolean>;
  /** Which of these exports have an archive that may still be downloaded. */
  kept(exportIds: readonly string[], now: Date): Promise<Set<string>>;
}

const ROW = {
  id: true,
  userId: true,
  status: true,
  locale: true,
  requestedAt: true,
  startedAt: true,
  finishedAt: true,
  expiresAt: true,
  byteSize: true,
} as const;

function toRow(row: {
  id: string;
  userId: string;
  status: ExportStatus;
  locale: string;
  requestedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  expiresAt: Date | null;
  byteSize: number | null;
}): DataExportRow {
  // The database allows these two only (check constraint).
  return { ...row, locale: row.locale === 'en' ? 'en' : 'de-CH' };
}

export function createDataExports(client: PrismaClient): DataExports {
  const pendingOf = (userId: string) =>
    client.dataExport.findFirst({
      where: { userId, status: { in: ['queued', 'running'] } },
      select: ROW,
    });

  return {
    async request(userId, locale, now) {
      const pending = await pendingOf(userId);
      if (pending !== null) return { created: false, entry: toRow(pending) };
      try {
        const entry = await client.dataExport.create({
          data: { userId, locale, requestedAt: now },
          select: ROW,
        });
        return { created: true, entry: toRow(entry) };
      } catch (error) {
        // Asked twice at once: the other request won.
        if (!isUniqueViolation(error, 'data_exports_one_pending')) throw error;
        const winner = await pendingOf(userId);
        if (winner === null) throw error;
        return { created: false, entry: toRow(winner) };
      }
    },

    async listOf(userId, limit) {
      if (!isUuid(userId) || limit < 1) return [];
      const rows = await client.dataExport.findMany({
        where: { userId },
        select: ROW,
        orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
      return rows.map(toRow);
    },

    async find(userId, exportId) {
      if (!isUuid(userId) || !isUuid(exportId)) return null;
      const row = await client.dataExport.findFirst({
        where: { id: exportId, userId },
        select: ROW,
      });
      return row === null ? null : toRow(row);
    },

    async claim(exportId, now, staleBefore) {
      if (!isUuid(exportId)) return null;
      const taken = await client.dataExport.updateManyAndReturn({
        where: {
          id: exportId,
          OR: [{ status: 'queued' }, { status: 'running', startedAt: { lt: staleBefore } }],
        },
        data: { status: 'running', startedAt: now },
        select: ROW,
      });
      const row = taken[0];
      return row === undefined ? null : toRow(row);
    },

    async finish(exportId, lease, result) {
      const changed = await client.dataExport.updateMany({
        where: { id: exportId, status: 'running', startedAt: lease },
        data: {
          status: 'ready',
          finishedAt: result.finishedAt,
          expiresAt: result.expiresAt,
          byteSize: result.byteSize,
        },
      });
      return changed.count === 1;
    },

    async fail(exportId, lease, now) {
      const changed = await client.dataExport.updateMany({
        where: { id: exportId, status: 'running', startedAt: lease },
        data: { status: 'failed', finishedAt: now },
      });
      return changed.count === 1;
    },

    async release(exportId, lease) {
      const changed = await client.dataExport.updateMany({
        where: { id: exportId, status: 'running', startedAt: lease },
        data: { status: 'queued', startedAt: null },
      });
      return changed.count === 1;
    },

    async stalled({ lostBefore, staleBefore, limit }) {
      if (limit < 1) return [];
      const rows = await client.dataExport.findMany({
        where: {
          OR: [
            { status: 'queued', requestedAt: { lt: lostBefore } },
            { status: 'running', startedAt: { lt: staleBefore } },
          ],
        },
        select: { id: true, status: true, requestedAt: true },
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });
      return rows.map((row) => ({
        id: row.id,
        status: row.status === 'queued' ? 'queued' : 'running',
        requestedAt: row.requestedAt,
      }));
    },

    async due(now, limit) {
      if (limit < 1) return [];
      return client.dataExport.findMany({
        where: { status: 'ready', expiresAt: { lte: now } },
        select: { id: true, userId: true },
        orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });
    },

    async expire(exportId, now) {
      const changed = await client.dataExport.updateMany({
        where: { id: exportId, status: 'ready', expiresAt: { lte: now } },
        data: { status: 'expired' },
      });
      return changed.count === 1;
    },

    async kept(exportIds, now) {
      const ids = exportIds.filter(isUuid);
      if (ids.length === 0) return new Set();
      const rows = await client.dataExport.findMany({
        where: { id: { in: ids }, status: 'ready', expiresAt: { gt: now } },
        select: { id: true },
      });
      return new Set(rows.map((row) => row.id));
    },
  };
}
