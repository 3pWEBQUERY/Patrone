import { trashCutoff } from '@aera/domain';
import type { Database } from './database.js';

/**
 * Soft delete (PRD section 11): content is first marked with `deleted_at`
 * and removed for good after the retention period (TRASH_RETENTION_DAYS).
 *
 * Every table with a `deleted_at` column must be listed here; a test compares
 * this list with the database, another one with the read filter in
 * tenant.ts. Order matters: tables that others refer to come last.
 *
 * The rows go here; their files in the bucket's trash path are removed by
 * the cron job after the same period (apps/cron).
 */
export const SOFT_DELETE_TABLES: readonly string[] = [
  'posts',
  'tiers',
  'products',
  'media',
  'collections',
];

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export interface PurgeOptions {
  readonly now: Date;
  readonly retentionDays: number;
  readonly tables?: readonly string[];
  /** Rows per DELETE statement, so no statement holds locks for long. */
  readonly batchSize?: number;
}

export interface PurgeResult {
  readonly table: string;
  readonly deleted: number;
}

/** Removes rows whose `deleted_at` lies before the retention cutoff. */
export async function purgeTrash(db: Database, options: PurgeOptions): Promise<PurgeResult[]> {
  const cutoff = trashCutoff(options.now, options.retentionDays);
  const tables = options.tables ?? SOFT_DELETE_TABLES;
  const batchSize = options.batchSize ?? 1000;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new RangeError('batchSize must be a positive integer');
  }

  const results: PurgeResult[] = [];
  for (const table of tables) {
    if (!IDENTIFIER.test(table)) throw new RangeError(`Invalid table name: ${table}`);
    const deleted = await db.withPlatformAccess(
      {
        actor: { kind: 'service', name: 'cron.trash' },
        action: 'trash.purge',
        target: { type: 'table', id: table },
        reason: `Papierkorb leeren: gelöscht vor ${cutoff.toISOString()}`,
        metadata: { cutoff: cutoff.toISOString(), retentionDays: options.retentionDays },
      },
      async (client) => {
        let total = 0;
        for (;;) {
          // The table name is checked against IDENTIFIER above; values are bound.
          const count = await client.$executeRawUnsafe(
            `DELETE FROM "${table}" WHERE ctid IN (
               SELECT ctid FROM "${table}" WHERE deleted_at < $1 LIMIT $2
             )`,
            cutoff,
            batchSize,
          );
          total += count;
          if (count < batchSize) return total;
        }
      },
    );
    results.push({ table, deleted });
  }
  return results;
}
