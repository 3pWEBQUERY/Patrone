import { trashCutoff } from '@aera/domain';
import type { Database } from './database.js';

/**
 * Sign-in links and sessions are done once they have expired or were
 * revoked. After SIGN_IN_RECORD_RETENTION_DAYS the cron service removes them:
 * a link holds the address of someone who may never have opened an account.
 * Until then an old link still reads as expired rather than as unknown, and
 * the audit log keeps the sign-ins themselves.
 */
const RECORDS = [
  {
    table: 'sign_in_links',
    statement: `DELETE FROM sign_in_links WHERE ctid IN (
                  SELECT ctid FROM sign_in_links WHERE expires_at < $1 LIMIT $2
                )`,
  },
  {
    table: 'sessions',
    statement: `DELETE FROM sessions WHERE ctid IN (
                  SELECT ctid FROM sessions WHERE expires_at < $1 OR revoked_at < $1 LIMIT $2
                )`,
  },
] as const;

export type SignInRecordTable = (typeof RECORDS)[number]['table'];

export interface SignInPurgeOptions {
  readonly now: Date;
  readonly retentionDays: number;
  /** Rows per DELETE statement, so no statement holds locks for long. */
  readonly batchSize?: number;
}

export interface SignInPurgeResult {
  readonly table: SignInRecordTable;
  readonly deleted: number;
}

/** Removes links and sessions that ended before the retention cutoff. */
export async function purgeSignInRecords(
  db: Database,
  options: SignInPurgeOptions,
): Promise<SignInPurgeResult[]> {
  const cutoff = trashCutoff(options.now, options.retentionDays);
  const batchSize = options.batchSize ?? 1000;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new RangeError('batchSize must be a positive integer');
  }

  const results: SignInPurgeResult[] = [];
  for (const { table, statement } of RECORDS) {
    const deleted = await db.withPlatformAccess(
      {
        actor: { kind: 'service', name: 'cron.sign-in-records' },
        action: 'auth.purge',
        target: { type: 'table', id: table },
        reason: `Abgelaufene Anmeldedaten löschen: beendet vor ${cutoff.toISOString()}`,
        metadata: { cutoff: cutoff.toISOString(), retentionDays: options.retentionDays },
      },
      async (client) => {
        let total = 0;
        for (;;) {
          // The statements are constants above; values are bound.
          const count = await client.$executeRawUnsafe(statement, cutoff, batchSize);
          total += count;
          if (count < batchSize) return total;
        }
      },
    );
    results.push({ table, deleted });
  }
  return results;
}
