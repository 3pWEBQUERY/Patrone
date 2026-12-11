import { purgeTrash, type Database, type PurgeResult } from '@aera/db';
import { trashCutoff } from '@aera/domain';
import { storedVariants } from '@aera/media';
import {
  mediaKey,
  TRASH_PREFIX,
  trashedMediaOf,
  trashKey,
  UPLOADS_PREFIX,
  uploadKey,
  type Storage,
} from '@aera/storage';

/**
 * Clearing files out of the bucket (PRD section 12). The database decides,
 * the bucket follows: rows go first, objects after, and an object is only
 * removed once no row needs it. A run that stops halfway leaves objects
 * behind, never a row without its files; the next run removes them.
 */

const ACTOR = { kind: 'service', name: 'cron.media' } as const;
/** Objects removed per call to the bucket, and files looked up per query. */
const BATCH = 1000;

function batchSizeOf(options: { readonly batchSize?: number }): number {
  const size = options.batchSize ?? BATCH;
  if (!Number.isSafeInteger(size) || size < 1 || size > BATCH) {
    throw new RangeError(`batchSize must be between 1 and ${BATCH}`);
  }
  return size;
}

/** Every object a file may have: its upload, and each variant live and in the trash. */
function objectsOf(row: { id: string; creatorId: string; variants: unknown }): string[] {
  const keys = [uploadKey(row.creatorId, row.id)];
  for (const { name } of storedVariants.parse(row.variants)) {
    const live = mediaKey(row.creatorId, row.id, name);
    keys.push(live, trashKey(live));
  }
  return keys;
}

async function removeAll(
  storage: Storage,
  keys: AsyncIterable<string>,
  size: number,
): Promise<number> {
  let removed = 0;
  let batch: string[] = [];
  for await (const key of keys) {
    batch.push(key);
    if (batch.length === size) {
      await storage.remove(batch);
      removed += batch.length;
      batch = [];
    }
  }
  await storage.remove(batch);
  return removed + batch.length;
}

export interface TrashResult {
  readonly tables: readonly PurgeResult[];
  /** Files whose rows were removed, with all their objects. */
  readonly files: number;
  /** Trash objects of rows removed in an earlier run. */
  readonly leftovers: number;
}

/**
 * Empties the trash: rows deleted before the retention period, then their
 * objects. A file restored while this runs keeps its row and its objects.
 */
export async function emptyTrash(
  db: Database,
  storage: Storage,
  options: { readonly now: Date; readonly retentionDays: number; readonly batchSize?: number },
): Promise<TrashResult> {
  const cutoff = trashCutoff(options.now, options.retentionDays);
  const size = batchSizeOf(options);
  const audit = {
    actor: ACTOR,
    target: { type: 'table', id: 'media' },
    metadata: { cutoff: cutoff.toISOString(), retentionDays: options.retentionDays },
  };
  const due = await db.withPlatformAccess(
    { ...audit, action: 'media.trash.read', reason: 'Dateien im Papierkorb vor dem Leeren lesen' },
    (client) =>
      client.media.findMany({
        where: { deletedAt: { lt: cutoff } },
        select: { id: true, creatorId: true, variants: true },
      }),
  );
  const tables = await purgeTrash(db, { now: options.now, retentionDays: options.retentionDays });
  const kept = await existing(
    db,
    due.map((row) => row.id),
  );
  const gone = due.filter((row) => !kept.has(row.id));
  await removeAll(storage, iterate(gone.flatMap(objectsOf)), size);

  // Objects of rows removed by an earlier run that stopped before the bucket.
  const leftovers = await removeAll(storage, orphansIn(db, storage, cutoff, size), size);
  return { tables, files: gone.length, leftovers };
}

async function* iterate(keys: readonly string[]): AsyncIterable<string> {
  yield* keys;
}

/** Which of these files still have a row, in the trash or not. */
async function existing(db: Database, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.withPlatformAccess(
    {
      actor: ACTOR,
      action: 'media.exists',
      target: { type: 'table', id: 'media' },
      reason: 'Prüfen, ob Objekte im Speicher noch zu einer Datei gehören',
      metadata: { count: ids.length },
    },
    (client) => client.media.findMany({ where: { id: { in: [...ids] } }, select: { id: true } }),
  );
  return new Set(rows.map((row) => row.id));
}

/** Trash objects older than the cutoff whose file has no row any more. */
async function* orphansIn(
  db: Database,
  storage: Storage,
  cutoff: Date,
  size: number,
): AsyncIterable<string> {
  let page: { key: string; mediaId: string }[] = [];
  const settle = async function* () {
    const kept = await existing(db, [...new Set(page.map((object) => object.mediaId))]);
    for (const object of page) if (!kept.has(object.mediaId)) yield object.key;
    page = [];
  };
  for await (const object of storage.listOlderThan(TRASH_PREFIX, cutoff)) {
    const file = trashedMediaOf(object.key);
    // Something else under trash/ is no file of ours: left alone.
    if (file === null) continue;
    page.push({ key: object.key, mediaId: file.mediaId });
    if (page.length === size) yield* settle();
  }
  if (page.length > 0) yield* settle();
}

export interface UnfinishedResult {
  /** Checks that never finished, now marked as failed for the creator to see. */
  readonly stuck: number;
  /** Rows of uploads never sent, or refused, removed. */
  readonly rows: number;
  /** Upload objects removed. */
  readonly uploads: number;
}

/**
 * Clears what never became a file: uploads that were started and not sent,
 * refused uploads once the creator had time to see why, and checks that never
 * finished (the queue lost them). Rows go first, then every upload object
 * older than the period; the worker removes uploads it is done with, so an
 * old one belongs to nothing.
 */
export async function clearUnfinishedUploads(
  db: Database,
  storage: Storage,
  options: { readonly now: Date; readonly retentionHours: number; readonly batchSize?: number },
): Promise<UnfinishedResult> {
  const { now, retentionHours } = options;
  const size = batchSizeOf(options);
  if (!Number.isSafeInteger(retentionHours) || retentionHours < 1) {
    throw new RangeError('retentionHours must be a positive integer');
  }
  const cutoff = new Date(now.getTime() - retentionHours * 60 * 60 * 1000);
  const { stuck, rows } = await db.withPlatformAccess(
    {
      actor: ACTOR,
      action: 'media.unfinished.clear',
      target: { type: 'table', id: 'media' },
      reason: `Unfertige Uploads entfernen: begonnen vor ${cutoff.toISOString()}`,
      metadata: { cutoff: cutoff.toISOString(), retentionHours },
    },
    async (client) => {
      const failed = await client.media.updateMany({
        where: { status: 'processing', createdAt: { lt: cutoff } },
        data: { status: 'rejected', rejection: 'processing_failed', processedAt: now },
      });
      const removed = await client.media.deleteMany({
        where: {
          OR: [
            { status: 'awaiting_upload', createdAt: { lt: cutoff } },
            { status: 'rejected', processedAt: { lt: cutoff } },
          ],
        },
      });
      return { stuck: failed.count, rows: removed.count };
    },
  );
  const uploads = await removeAll(storage, keysOlderThan(storage, UPLOADS_PREFIX, cutoff), size);
  return { stuck, rows, uploads };
}

async function* keysOlderThan(storage: Storage, prefix: string, cutoff: Date) {
  for await (const object of storage.listOlderThan(prefix, cutoff)) yield object.key;
}
