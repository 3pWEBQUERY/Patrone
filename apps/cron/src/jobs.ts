import type { CronConfig } from '@aera/config';
import { purgeSignInRecords, type Database } from '@aera/db';
import type { Storage } from '@aera/storage';
import { clearUnfinishedUploads, emptyTrash } from './media-cleanup.js';

/**
 * Scheduled jobs. Each one runs once per call and ends; the schedule itself
 * lives with the host (a cron service on Railway, see section 29).
 */
export interface JobContext {
  readonly config: CronConfig;
  readonly db: Database;
  readonly storage: Storage;
  readonly now: Date;
}

export interface Job {
  readonly description: string;
  /** Returns a summary for the log; throws when the job failed. */
  run(context: JobContext): Promise<Record<string, unknown>>;
}

export const JOBS: Readonly<Record<string, Job>> = {
  trash: {
    description:
      'Removes soft-deleted rows and their files after TRASH_RETENTION_DAYS (PRD sections 11, 12).',
    async run({ config, db, storage, now }) {
      const retentionDays = config.trashRetentionDays;
      return { retentionDays, ...(await emptyTrash(db, storage, { now, retentionDays })) };
    },
  },
  uploads: {
    description:
      'Removes uploads never sent or refused, after MEDIA_UNFINISHED_RETENTION_HOURS (PRD section 12).',
    async run({ config, db, storage, now }) {
      const retentionHours = config.mediaUnfinishedRetentionHours;
      return {
        retentionHours,
        ...(await clearUnfinishedUploads(db, storage, { now, retentionHours })),
      };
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
