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

/**
 * Rows the trash keeps for good (sections 19 and 20): a post or a product
 * someone bought or started to buy, and the files of such a post or
 * product; a tier someone was or wanted to be a member of. Their orders and
 * memberships name them, and a receipt must still say what was paid for;
 * the free tier anyone followed (F-41), which their follows name.
 * `t` is the row being purged.
 */
const KEEP: Readonly<Record<string, string>> = {
  tiers: `NOT EXISTS (
            SELECT 1 FROM "subscriptions" s WHERE s."tier_id" = t."id" AND s."creator_id" = t."creator_id")
          AND NOT EXISTS (
            SELECT 1 FROM "subscription_payments" sp
            WHERE sp."tier_id" = t."id" AND sp."creator_id" = t."creator_id")
          AND NOT EXISTS (
            SELECT 1 FROM "subscriptions" s JOIN "prices" p
              ON p."id" IN (s."change_price_id", s."pending_price_id") AND p."creator_id" = s."creator_id"
            WHERE p."tier_id" = t."id" AND s."creator_id" = t."creator_id")
          AND NOT EXISTS (
            SELECT 1 FROM "follows" f WHERE f."tier_id" = t."id" AND f."creator_id" = t."creator_id")`,
  posts: `NOT EXISTS (
            SELECT 1 FROM "orders" o WHERE o."post_id" = t."id" AND o."creator_id" = t."creator_id")`,
  products: `NOT EXISTS (
            SELECT 1 FROM "orders" o WHERE o."product_id" = t."id" AND o."creator_id" = t."creator_id")`,
  media: `NOT EXISTS (
            SELECT 1 FROM "product_files" f JOIN "orders" o ON o."product_id" = f."product_id"
            WHERE f."media_id" = t."id")
          AND NOT EXISTS (
            SELECT 1 FROM "post_media" m JOIN "orders" o ON o."post_id" = m."post_id"
            WHERE m."media_id" = t."id")`,
};

/** The filter that reads rows in the trash only. */
export const IN_TRASH = { deletedAt: { not: null } } as const;

/**
 * Rows live and in the trash alike (F-59: what was bought stays for its
 * buyers). Reads twice, since a query that does not name `deletedAt` reads
 * live rows only (tenant.ts); `find` spreads the filter it is given into its
 * `where`.
 */
export async function liveAndTrashed<T>(
  find: (trash: { readonly deletedAt?: { readonly not: null } }) => Promise<readonly T[]>,
): Promise<T[]> {
  const [live, trashed] = await Promise.all([find({}), find(IN_TRASH)]);
  return [...live, ...trashed];
}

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

/**
 * Removes rows whose `deleted_at` lies before the retention cutoff, except
 * what was sold (KEEP).
 */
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
    const keep = KEEP[table] ?? 'true';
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
          // The table name is checked against IDENTIFIER above, the conditions
          // are constants; values are bound.
          const count = await client.$executeRawUnsafe(
            `DELETE FROM "${table}" WHERE ctid IN (
               SELECT ctid FROM "${table}" t WHERE t.deleted_at < $1 AND ${keep} LIMIT $2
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
