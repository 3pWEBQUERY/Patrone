import type { CronConfig } from '@aera/config';
import { purgeSignInRecords, purgeTrash, type Database } from '@aera/db';

/**
 * Scheduled jobs. Each one runs once per call and ends; the schedule itself
 * lives with the host (a cron service on Railway, see section 29).
 */
export interface JobContext {
  readonly config: CronConfig;
  readonly db: Database;
  readonly now: Date;
}

export interface Job {
  readonly description: string;
  /** Returns a summary for the log; throws when the job failed. */
  run(context: JobContext): Promise<Record<string, unknown>>;
}

export const JOBS: Readonly<Record<string, Job>> = {
  trash: {
    description: 'Removes soft-deleted rows after TRASH_RETENTION_DAYS (PRD section 11).',
    async run({ config, db, now }) {
      const tables = await purgeTrash(db, { now, retentionDays: config.trashRetentionDays });
      return { retentionDays: config.trashRetentionDays, tables };
    },
  },
  'sign-in-records': {
    description:
      'Removes sign-in links and sessions that ended SIGN_IN_RECORD_RETENTION_DAYS ago (F-35).',
    async run({ config, db, now }) {
      const retentionDays = config.signInRecordRetentionDays;
      const tables = await purgeSignInRecords(db, { now, retentionDays });
      return { retentionDays, tables };
    },
  },
};
