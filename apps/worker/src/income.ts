import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { lastSettledDay, type Database, type StatementDue } from '@aera/db';
import { addCalendarMonths, dueStatementMonth, formatCalendarDate, monthKey } from '@aera/domain';
import {
  EMAIL_QUEUE,
  INCOME_JOB_OPTIONS,
  INCOME_QUEUE,
  incomeJob,
  incomeSummarizeJobId,
  statementMailJobId,
  type EmailJob,
  type IncomeJob,
  type StatementReadyMail,
} from '@aera/email';
import { isLocale, type Locale } from '@aera/i18n';
import type { QueuedJob } from './data-export.js';
import { incomeUrl } from './reversal-mail.js';

/**
 * The income figures of the studio (BAUPLAN section 23, F-70, F-71): the
 * daily summary of every creator's ledger and the monthly statements with
 * their e-mail. A queue of its own that runs with or without a payment
 * provider, since it reads the ledger only.
 *
 * Both runs are hourly and catch up what they missed: the summary sweep
 * queues every creator whose summary does not reach the last closed day,
 * and each job sums up the days still missing one after the other. The
 * statement run makes the due month's statements ready (and those of the
 * months before it, should the worker have been stopped across a month's
 * end) and tells each page's owner once.
 */

/** How often the summary sweep and the statement run look for work. */
export const INCOME_RUN_EVERY_MS = 60 * 60_000;
/** Creators asked for at a time while the sweep pages through them. */
export const SUMMARY_PAGE = 500;
/** Pages one sweep reads at most; the next sweep finds the rest. */
export const SUMMARY_PAGES = 100;
/** Days one job sums up at most; the next sweep queues the creator again. */
export const DAYS_PER_JOB = 400;
/** The due month and the ones before it whose statements a run makes ready. */
export const STATEMENT_CATCH_UP_MONTHS = 3;
/** Statements told about per round. */
export const STATEMENT_MAIL_BATCH = 200;
/** Rounds one run makes at most; the next run tells the rest. */
export const STATEMENT_MAIL_ROUNDS = 50;
/** Summaries at once; each one is a creator's own lock in the database. */
export const INCOME_CONCURRENCY = 2;
const DAY_SECONDS = 24 * 60 * 60;

export interface IncomeDeps {
  readonly db: Database;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Puts jobs into this worker's own queue; a second job under an id it holds adds none. */
  readonly jobs: { queue(jobs: readonly QueuedJob<IncomeJob>[]): Promise<void> };
  readonly platform: { readonly webOrigin: string; readonly timeZone: string };
  readonly logger: Logger;
  readonly now: () => Date;
}

const localeOf = (value: string): Locale => (isLocale(value) ? value : 'de-CH');

/** Queues a summary job for every creator whose summary is behind the last closed day. */
export async function sweepSummaries(
  deps: IncomeDeps,
): Promise<{ readonly through: string; readonly behind: number }> {
  const through = lastSettledDay(deps.platform.timeZone, deps.now());
  const day = formatCalendarDate(through);
  let behind = 0;
  let after: string | null = null;
  for (let page = 0; page < SUMMARY_PAGES; page += 1) {
    const ids: string[] = await deps.db.income.creatorsBehind(
      through,
      deps.platform.timeZone,
      after,
      SUMMARY_PAGE,
    );
    if (ids.length > 0) {
      await deps.jobs.queue(
        ids.map((creatorId) => ({
          id: incomeSummarizeJobId(creatorId, day),
          data: { kind: 'summarize', creatorId },
        })),
      );
    }
    behind += ids.length;
    const last = ids.at(-1);
    if (last === undefined || ids.length < SUMMARY_PAGE) break;
    after = last;
  }
  deps.logger.info({ through: day, behind }, 'income summaries swept');
  return { through: day, behind };
}

/** Sums up a creator's missing days, oldest first, up to DAYS_PER_JOB. */
export async function summarizeCreator(
  deps: IncomeDeps,
  creatorId: string,
): Promise<{ readonly days: number; readonly through: string | null }> {
  let days = 0;
  let through: string | null = null;
  while (days < DAYS_PER_JOB) {
    const day = await deps.db.income.summarizeNext(creatorId, deps.platform.timeZone, deps.now());
    if (day === null) break;
    days += 1;
    through = formatCalendarDate(day);
  }
  deps.logger.info({ creatorId, days, through }, 'income days summed up');
  return { days, through };
}

/** The e-mail of a ready statement to the page's owner; null if there is nobody to tell. */
async function statementMail(
  deps: IncomeDeps,
  statement: StatementDue,
): Promise<StatementReadyMail | null> {
  const page = await deps.db.forCreator(statement.creatorId).page.findUnique({
    where: { creatorId: statement.creatorId },
    select: { name: true },
  });
  const ownerId = await deps.db.onboarding.ownerOf(statement.creatorId);
  // A deleted account receives nothing (F-15).
  const [address] = ownerId === null ? [] : await deps.db.mail.addressesOf([ownerId]);
  if (page === null || address === undefined) return null;
  return {
    kind: 'statement_ready',
    to: address.email,
    locale: localeOf(address.locale),
    pageName: page.name,
    month: monthKey(statement.month),
    url: incomeUrl(deps.platform.webOrigin),
  };
}

export interface StatementRun {
  /** The month that is due, as YYYY-MM. */
  readonly month: string;
  /** Statements made ready in this run. */
  readonly prepared: number;
  /** E-mails queued. */
  readonly mailed: number;
  /** Statements whose page has no owner with an account (or no page): nobody was told. */
  readonly nobody: number;
}

/**
 * Makes the due statements ready and queues their e-mail, once per creator
 * and month (F-71, points 3 and 5). A statement is noted as told after its
 * e-mail is queued; should noting fail, the next run queues it under the
 * same id, which the e-mail queue still holds.
 */
export async function runStatements(deps: IncomeDeps): Promise<StatementRun> {
  const at = deps.now();
  const timeZone = deps.platform.timeZone;
  const due = dueStatementMonth(timeZone, at);
  let prepared = 0;
  for (let back = STATEMENT_CATCH_UP_MONTHS - 1; back >= 0; back -= 1) {
    prepared += await deps.db.income.prepareStatements(addCalendarMonths(due, -back), timeZone, at);
  }
  let mailed = 0;
  let nobody = 0;
  for (let round = 0; round < STATEMENT_MAIL_ROUNDS; round += 1) {
    const statements = await deps.db.income.unmailedStatements(STATEMENT_MAIL_BATCH);
    const jobs: QueuedJob<EmailJob>[] = [];
    for (const statement of statements) {
      const mail = await statementMail(deps, statement);
      if (mail === null) {
        nobody += 1;
        deps.logger.warn(
          { creatorId: statement.creatorId, month: monthKey(statement.month) },
          'statement e-mail not sent: the page has no owner with an account',
        );
        continue;
      }
      jobs.push({ id: statementMailJobId(statement.creatorId, mail.month), data: mail });
    }
    if (jobs.length > 0) await deps.emails.queue(jobs);
    mailed += jobs.length;
    for (const statement of statements) {
      await deps.db.income.markStatementMailed(statement.creatorId, statement.month, at);
    }
    if (statements.length < STATEMENT_MAIL_BATCH) break;
  }
  const run = { month: monthKey(due), prepared, mailed, nobody };
  deps.logger.info(run, 'monthly statements run');
  return run;
}

export function incomeProcessor(deps: IncomeDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = incomeJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'income job is invalid');
      throw new UnrecoverableError('invalid income job');
    }
    switch (parsed.data.kind) {
      case 'summaries':
        return sweepSummaries(deps);
      case 'summarize':
        return summarizeCreator(deps, parsed.data.creatorId);
      case 'statements':
        return runStatements(deps);
    }
  };
}

export interface IncomeWorkerDeps extends Omit<IncomeDeps, 'emails' | 'jobs'> {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly prefix: string;
}

export interface IncomeWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

/** Starts the consumer and the two hourly runs. */
export async function startIncomeWorker(deps: IncomeWorkerDeps): Promise<IncomeWorker> {
  const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: DAY_SECONDS },
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const incomeQueue = new Queue<IncomeJob>(INCOME_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: INCOME_JOB_OPTIONS,
  });
  const full: IncomeDeps = {
    ...deps,
    emails: {
      async queue(jobs) {
        await emailQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
    jobs: {
      async queue(jobs) {
        await incomeQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
  };
  const worker = new Worker(INCOME_QUEUE, incomeProcessor(full), {
    connection: deps.connection,
    concurrency: INCOME_CONCURRENCY,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'income job failed',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'income worker error');
  });
  await incomeQueue.upsertJobScheduler(
    'income-summaries',
    { every: INCOME_RUN_EVERY_MS },
    { name: 'summaries', data: { kind: 'summaries' } },
  );
  await incomeQueue.upsertJobScheduler(
    'income-statements',
    { every: INCOME_RUN_EVERY_MS },
    { name: 'statements', data: { kind: 'statements' } },
  );
  return {
    worker,
    async close() {
      await worker.close();
      await Promise.all([emailQueue.close(), incomeQueue.close()]);
    },
  };
}
