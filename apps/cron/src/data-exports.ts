import type { Database } from '@aera/db';
import { EXPORTS_PREFIX, exportKey, exportOf, type Storage } from '@aera/storage';

/**
 * Deleting the archives of data exports once their time is up (F-50,
 * DATA_EXPORT_KEEP_DAYS). The object goes first, then the export is marked
 * as expired: a run that stops halfway leaves an export past its time,
 * which the API no longer hands out and the next run deletes. Objects that
 * belong to no export kept any more (a failed or lost attempt) go once
 * they are older than ORPHAN_AFTER_MS, which leaves time to a worker that
 * is still writing one.
 */

/** Exports handled per query, and objects removed per call to the bucket. */
const BATCH = 500;
/** An archive object this old with no export kept for it is left over. */
export const ORPHAN_AFTER_MS = 24 * 60 * 60 * 1000;

export interface DataExportCleanup {
  /** Archives deleted because their time was up. */
  readonly expired: number;
  /** Objects left over from failed or lost attempts. */
  readonly leftovers: number;
}

export async function deleteExpiredExports(
  db: Database,
  storage: Pick<Storage, 'remove' | 'listOlderThan'>,
  options: { readonly now: Date; readonly batchSize?: number },
): Promise<DataExportCleanup> {
  const { now } = options;
  const size = options.batchSize ?? BATCH;
  if (!Number.isSafeInteger(size) || size < 1 || size > BATCH) {
    throw new RangeError(`batchSize must be between 1 and ${BATCH}`);
  }

  let expired = 0;
  for (;;) {
    const due = await db.exports.due(now, size);
    if (due.length === 0) break;
    await storage.remove(due.map((entry) => exportKey(entry.userId, entry.id)));
    for (const entry of due) if (await db.exports.expire(entry.id, now)) expired += 1;
    if (due.length < size) break;
  }

  let leftovers = 0;
  let page: { key: string; exportId: string }[] = [];
  const settle = async () => {
    const kept = await db.exports.kept(
      page.map((object) => object.exportId),
      now,
    );
    const gone = page.filter((object) => !kept.has(object.exportId)).map((object) => object.key);
    await storage.remove(gone);
    leftovers += gone.length;
    page = [];
  };
  const cutoff = new Date(now.getTime() - ORPHAN_AFTER_MS);
  for await (const object of storage.listOlderThan(EXPORTS_PREFIX, cutoff)) {
    const archive = exportOf(object.key);
    // Something else under exports/ is no archive of ours: left alone.
    if (archive === null) continue;
    page.push({ key: object.key, exportId: archive.exportId });
    if (page.length === size) await settle();
  }
  if (page.length > 0) await settle();
  return { expired, leftovers };
}
