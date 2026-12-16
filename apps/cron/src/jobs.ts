import type { Logger } from 'pino';
import type { CronConfig } from '@aera/config';
import {
  publishScheduledPosts,
  purgeSignInRecords,
  purgeStreamAlerts,
  type Database,
} from '@aera/db';
import type { Mailer } from '@aera/email';
import type { Storage } from '@aera/storage';
import { checkAlerts } from './alerts.js';
import { deleteExpiredExports } from './data-exports.js';
import { fetchExchangeRates } from './exchange-rates.js';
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
  /** Reaches outside services; tests answer themselves. */
  readonly fetch: typeof fetch;
  /** Sends the alarm e-mails; null without ALERT_EMAILS. */
  readonly mailer: Mailer | null;
  readonly logger: Logger;
}

export interface Job {
  readonly description: string;
  /** Returns a summary for the log; throws when the job failed. */
  run(context: JobContext): Promise<Record<string, unknown>>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The onboarding report looks back this far; it is a view, not a rule. */
export const ONBOARDING_REPORT_DAYS = 30;

export const JOBS: Readonly<Record<string, Job>> = {
  alerts: {
    description:
      'Opens and resolves the alarms on waiting Stripe events and failed payments, logs them and e-mails ALERT_EMAILS (PRD section 12, F-21). Every 5 minutes.',
    async run({ config, db, mailer, logger, now }) {
      return { ...(await checkAlerts({ db, config: config.alerts, mailer, logger, now })) };
    },
  },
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
  'data-exports': {
    description:
      'Deletes the archives of data exports after DATA_EXPORT_KEEP_DAYS, and objects left over from failed attempts (F-50). Hourly.',
    async run({ config, db, storage, now }) {
      return {
        keepDays: config.dataExportKeepDays,
        ...(await deleteExpiredExports(db, storage, { now })),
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
  'stream-alerts': {
    description:
      'Deletes stream alerts older than STREAM_ALERT_KEEP_HOURS: a browser source only replays the last STREAM_ALERT_REPLAY_SECONDS (F-74). Hourly.',
    async run({ config, db, now }) {
      const keepHours = config.streamAlerts.keepHours;
      return { keepHours, deleted: await purgeStreamAlerts(db, { now, keepHours }) };
    },
  },
  'exchange-rates': {
    description:
      'Stores the reference rates of the ECB from EXCHANGE_RATES_URL for the conversion suggestion of prices (F-10). Daily.',
    async run({ config, db, fetch }) {
      const store = (rates: Parameters<typeof db.exchangeRates.store>[0]) =>
        db.exchangeRates.store(rates);
      return { ...(await fetchExchangeRates(config.exchangeRatesUrl, fetch, store)) };
    },
  },
  'publish-scheduled': {
    description:
      'Publishes scheduled posts whose time has come, at that time (I-4). Every few minutes; fans see a due post even before this job has run.',
    async run({ db, now }) {
      return { ...(await publishScheduledPosts(db, now)) };
    },
  },
  'onboarding-report': {
    description: `Logs the onboarding of the last ${ONBOARDING_REPORT_DAYS} days: completions per step and time to the draft (ON-11). Then deletes the events older than ONBOARDING_EVENT_RETENTION_DAYS (F-37). Daily.`,
    async run({ config, db, now }) {
      const from = new Date(now.getTime() - ONBOARDING_REPORT_DAYS * DAY_MS);
      const funnel = await db.onboarding.funnel({ from, to: now });
      const retentionDays = config.onboardingEventRetentionDays;
      const deleted = await db.onboarding.purgeEventsBefore(
        new Date(now.getTime() - retentionDays * DAY_MS),
      );
      return { from: from.toISOString(), to: now.toISOString(), ...funnel, retentionDays, deleted };
    },
  },
};
