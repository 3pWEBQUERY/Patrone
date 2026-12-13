import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Queue, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import {
  createPrismaClient,
  databaseFromClient,
  lastSettledDay,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, payTestOrder, type TestDatabase } from '@aera/db/testing';
import {
  addCalendarMonths,
  dayOf,
  dueStatementMonth,
  formatCalendarDate,
  monthBounds,
  monthKey,
  type CalendarDate,
} from '@aera/domain';
import {
  EMAIL_QUEUE,
  INCOME_QUEUE,
  emailJob,
  incomeSummarizeJobId,
  statementMailJobId,
  type EmailJob,
  type IncomeJob,
} from '@aera/email';
import type { QueuedJob } from '../src/data-export.js';
import {
  DAYS_PER_JOB,
  STATEMENT_CATCH_UP_MONTHS,
  SUMMARY_PAGE,
  SUMMARY_PAGES,
  incomeProcessor,
  runStatements,
  startIncomeWorker,
  summarizeCreator,
  sweepSummaries,
  type IncomeDeps,
} from '../src/income.js';
import { incomeUrl } from '../src/reversal-mail.js';

/**
 * The income figures of the studio (BAUPLAN section 23, F-70, F-71) against
 * a database and Redis: the hourly sweep that queues the creators whose
 * summary is behind, the job that sums up their days, and the monthly
 * statements with their e-mail to the page's owner, once.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TZ = 'Europe/Zurich';
const platform = { webOrigin: 'http://aera.localhost:3000', timeZone: TZ };
const redisUrl = process.env.REDIS_URL ?? '';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });

interface Sent {
  readonly emails: QueuedJob<EmailJob>[];
  readonly jobs: QueuedJob<IncomeJob>[];
}

function deps(overrides: Partial<IncomeDeps> = {}): { deps: IncomeDeps; sent: Sent } {
  const sent: Sent = { emails: [], jobs: [] };
  return {
    sent,
    deps: {
      db,
      emails: { queue: async (jobs) => void sent.emails.push(...jobs) },
      jobs: { queue: async (jobs) => void sent.jobs.push(...jobs) },
      platform,
      logger,
      now: () => new Date(),
      ...overrides,
    },
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A creator with its owner and page, and one tip of CHF 3.00 booked now. */
async function creatorWithTip(options: { locale?: string; page?: string | null } = {}) {
  const owner = await client.user.create({
    data: { email: `owner-${unique()}@example.test`, locale: options.locale ?? 'de-CH' },
  });
  const fan = await client.user.create({ data: { email: `fan-${unique()}@example.test` } });
  const creator = await client.creator.create({
    data: { slug: `mara-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(creator.id);
  if (options.page !== null) {
    await tenant.page.create({
      data: { creatorId: creator.id, name: options.page ?? 'Mara Keller' },
    });
  }
  await payTestOrder(tenant, {
    kind: 'tip',
    amount: 300,
    currency: 'CHF',
    tipMessage: null,
    buyer: { kind: 'user', userId: fan.id },
    locale: 'de-CH',
  });
  return { creatorId: creator.id, owner };
}

/**
 * Moves a creator's bookings back by `ms`; the ledger refuses this outside
 * tests, and only the superuser may switch its trigger off.
 */
async function backdate(creatorId: string, ms: number) {
  const admin = createPrismaClient(testDb.adminUrl, { maxConnections: 1 });
  try {
    await admin.$transaction([
      admin.$executeRawUnsafe(
        `ALTER TABLE "ledger_transactions" DISABLE TRIGGER "ledger_transactions_append_only"`,
      ),
      admin.$executeRawUnsafe(
        `UPDATE "ledger_transactions" SET "created_at" = "created_at" - make_interval(secs => $2)
          WHERE "creator_id" = $1::uuid`,
        creatorId,
        ms / 1000,
      ),
      admin.$executeRawUnsafe(
        `ALTER TABLE "ledger_transactions" ENABLE TRIGGER "ledger_transactions_append_only"`,
      ),
    ]);
  } finally {
    await admin.$disconnect();
  }
}

/** Moves a creator's bookings to the third day of a month. */
async function intoMonth(creatorId: string, month: CalendarDate) {
  const { from } = monthBounds(TZ, month);
  await backdate(creatorId, Date.now() - (from.getTime() + 2 * DAY));
}

const ids = (count: number): string[] =>
  Array.from({ length: count }, () => randomUUID()).sort((a, b) => a.localeCompare(b));

describe('the daily summary', () => {
  it('queues each creator behind once per day it is to reach', async () => {
    const behind = await creatorWithTip();
    await backdate(behind.creatorId, 3 * DAY);
    const caughtUp = await creatorWithTip();
    await backdate(caughtUp.creatorId, 3 * DAY);
    // Booked today only: nothing to sum up before tomorrow.
    const fresh = await creatorWithTip();
    const { deps: d, sent } = deps();
    await summarizeCreator(d, caughtUp.creatorId);

    const through = formatCalendarDate(lastSettledDay(TZ, new Date()));
    const swept = await sweepSummaries(d);
    expect(swept.through).toBe(through);
    expect(sent.jobs).toContainEqual({
      id: incomeSummarizeJobId(behind.creatorId, through),
      data: { kind: 'summarize', creatorId: behind.creatorId },
    });
    for (const s of [caughtUp, fresh]) {
      expect(sent.jobs.map((job) => job.data)).not.toContainEqual({
        kind: 'summarize',
        creatorId: s.creatorId,
      });
    }
    expect(swept.behind).toBe(sent.jobs.length);
  });

  it('pages through the creators behind, and stops after its last page', async () => {
    const all = ids(SUMMARY_PAGE + 1);
    const asked: (string | null)[] = [];
    const paged = {
      income: {
        async creatorsBehind(
          _through: CalendarDate,
          _timeZone: string,
          after: string | null,
          limit: number,
        ) {
          asked.push(after);
          const start = after === null ? 0 : all.indexOf(after) + 1;
          return all.slice(start, start + limit);
        },
      },
    } as unknown as Database;
    const { deps: d, sent } = deps({ db: paged });
    expect((await sweepSummaries(d)).behind).toBe(SUMMARY_PAGE + 1);
    expect(asked).toEqual([null, all[SUMMARY_PAGE - 1]]);
    expect(sent.jobs.map((job) => job.data)).toEqual(
      all.map((creatorId) => ({ kind: 'summarize', creatorId })),
    );

    // Never more than SUMMARY_PAGES pages in one sweep; the next one goes on.
    let calls = 0;
    const endless = {
      income: {
        async creatorsBehind() {
          calls += 1;
          return ids(SUMMARY_PAGE);
        },
      },
    } as unknown as Database;
    const { deps: capped } = deps({ db: endless });
    expect((await sweepSummaries(capped)).behind).toBe(SUMMARY_PAGES * SUMMARY_PAGE);
    expect(calls).toBe(SUMMARY_PAGES);
  });

  it('sums up the missing days of a creator, and does nothing when caught up', async () => {
    const s = await creatorWithTip();
    await backdate(s.creatorId, 3 * DAY);
    const { deps: d } = deps();
    const now = new Date();
    const last = lastSettledDay(TZ, now);
    const first = dayOf(TZ, new Date(now.getTime() - 3 * DAY));
    const done = await summarizeCreator(d, s.creatorId);
    expect(done.through).toBe(formatCalendarDate(last));
    expect(done.days).toBeGreaterThanOrEqual(3);
    const summed = await db.income.days(s.creatorId, first, last);
    expect(summed.through).toEqual(last);
    expect(summed.rows[0]).toMatchObject({ currency: 'CHF', payments: 1 });
    expect(await summarizeCreator(d, s.creatorId)).toEqual({ days: 0, through: null });
    expect(logLines.some((line) => line.includes('income days summed up'))).toBe(true);
  });

  it('sums up at most DAYS_PER_JOB days in one job', async () => {
    let calls = 0;
    const endless = {
      income: {
        async summarizeNext() {
          calls += 1;
          return { year: 2020, month: 1, day: 1 };
        },
      },
    } as unknown as Database;
    const { deps: d } = deps({ db: endless });
    expect(await summarizeCreator(d, randomUUID())).toEqual({
      days: DAYS_PER_JOB,
      through: '2020-01-01',
    });
    expect(calls).toBe(DAYS_PER_JOB);
  });
});

describe('the monthly statements', () => {
  it('makes the due statements ready and tells each owner once', async () => {
    const now = new Date();
    const due = dueStatementMonth(TZ, now);
    const named = await creatorWithTip({ locale: 'en', page: 'Klangwerk' });
    await intoMonth(named.creatorId, due);
    // Stopped across a month's end: the month before is made ready as well.
    const earlier = await creatorWithTip();
    await intoMonth(earlier.creatorId, addCalendarMonths(due, -(STATEMENT_CATCH_UP_MONTHS - 1)));
    // Only bookings this month: nothing is due.
    const current = await creatorWithTip();
    const gone = await creatorWithTip();
    await intoMonth(gone.creatorId, due);
    await client.user.update({
      where: { id: gone.owner.id },
      data: { email: `${gone.owner.id}@deleted.invalid`, anonymizedAt: now },
    });
    const pageless = await creatorWithTip({ page: null });
    await intoMonth(pageless.creatorId, due);

    const { deps: d, sent } = deps({ now: () => now });
    const run = await runStatements(d);
    expect(run.month).toBe(monthKey(due));
    expect(run.prepared).toBeGreaterThanOrEqual(4);
    expect(run.nobody).toBeGreaterThanOrEqual(2);
    expect(run.mailed).toBe(sent.emails.length);
    expect(await db.income.statements(named.creatorId)).toEqual([{ month: due, readyAt: now }]);
    expect(await db.income.statements(current.creatorId)).toEqual([]);

    const mine = (creatorId: string) =>
      sent.emails.filter((job) => job.id.startsWith(`statement_ready_${creatorId}_`));
    expect(mine(named.creatorId)).toEqual([
      {
        id: statementMailJobId(named.creatorId, monthKey(due)),
        data: {
          kind: 'statement_ready',
          to: named.owner.email,
          locale: 'en',
          pageName: 'Klangwerk',
          month: monthKey(due),
          url: incomeUrl(platform.webOrigin),
        },
      },
    ]);
    const earlierMonth = addCalendarMonths(due, -(STATEMENT_CATCH_UP_MONTHS - 1));
    expect(mine(earlier.creatorId)).toEqual([
      expect.objectContaining({
        id: statementMailJobId(earlier.creatorId, monthKey(earlierMonth)),
        data: expect.objectContaining({ locale: 'de-CH', month: monthKey(earlierMonth) }),
      }),
    ]);
    // A deleted owner and a page that is gone: nobody is told, and it is not tried again.
    expect(mine(gone.creatorId)).toEqual([]);
    expect(mine(pageless.creatorId)).toEqual([]);
    for (const job of sent.emails) expect(emailJob.safeParse(job.data).success).toBe(true);
    expect(
      (await db.income.unmailedStatements(10_000)).filter((row) =>
        [named, earlier, gone, pageless].some((s) => s.creatorId === row.creatorId),
      ),
    ).toEqual([]);
    expect(
      logLines.some((line) =>
        line.includes('statement e-mail not sent: the page has no owner with an account'),
      ),
    ).toBe(true);

    // Once per creator and month.
    const again = deps({ now: () => now });
    expect(await runStatements(again.deps)).toEqual({
      month: monthKey(due),
      prepared: 0,
      mailed: 0,
      nobody: 0,
    });
    expect(again.sent.emails).toEqual([]);
  });

  it('tells the owner on the next run when the e-mail could not be queued', async () => {
    const now = new Date();
    const due = dueStatementMonth(TZ, now);
    const s = await creatorWithTip();
    await intoMonth(s.creatorId, due);
    const broken = deps({
      now: () => now,
      emails: {
        queue: async () => {
          throw new Error('redis away');
        },
      },
    });
    await expect(runStatements(broken.deps)).rejects.toThrow('redis away');
    expect((await db.income.unmailedStatements(10_000)).map((row) => row.creatorId)).toContain(
      s.creatorId,
    );

    const { deps: d, sent } = deps({ now: () => now });
    expect((await runStatements(d)).mailed).toBe(1);
    expect(sent.emails.map((job) => job.id)).toEqual([
      statementMailJobId(s.creatorId, monthKey(due)),
    ]);
  });

  it('tells about at most one round of statements at a time, round after round', async () => {
    const now = new Date();
    const due = dueStatementMonth(TZ, now);
    const statements = ids(3).map((creatorId) => ({ creatorId, month: due, readyAt: now }));
    let rounds = 0;
    const marked: string[] = [];
    const fake = {
      forCreator: () => ({ page: { findUnique: async () => ({ name: 'Mara' }) } }),
      onboarding: { ownerOf: async () => randomUUID() },
      mail: {
        addressesOf: async ([userId]: string[]) => [
          { userId, email: `owner-${unique()}@example.test`, locale: 'fr' },
        ],
      },
      income: {
        prepareStatements: async () => 0,
        // Two full rounds of 200 (STATEMENT_MAIL_BATCH would repeat), then the last.
        async unmailedStatements(limit: number) {
          rounds += 1;
          if (rounds === 1) return Array.from({ length: limit }, () => statements[0]);
          return statements.slice(1);
        },
        async markStatementMailed(creatorId: string) {
          marked.push(creatorId);
          return true;
        },
      },
    } as unknown as Database;
    const { deps: d, sent } = deps({ db: fake, now: () => now });
    const run = await runStatements(d);
    expect(rounds).toBe(2);
    expect(run.mailed).toBe(sent.emails.length);
    // A language the platform does not offer falls back to de-CH.
    expect(sent.emails.every((job) => job.data.locale === 'de-CH')).toBe(true);
    expect(marked.at(-1)).toBe(statements[2]?.creatorId);
  });
});

describe('the jobs', () => {
  const job = (data: unknown) => ({ id: 'j1', name: 'x', data }) as unknown as Job;

  it('refuses a broken job and runs the three kinds', async () => {
    const s = await creatorWithTip();
    await backdate(s.creatorId, 2 * DAY);
    const { deps: d, sent } = deps();
    const process = incomeProcessor(d);
    await expect(process(job({ kind: 'nope' }))).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(process(job({ kind: 'summarize', creatorId: 'x' }))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(await process(job({ kind: 'summaries' }))).toMatchObject({ behind: sent.jobs.length });
    expect(await process(job({ kind: 'summarize', creatorId: s.creatorId }))).toMatchObject({
      through: formatCalendarDate(lastSettledDay(TZ, new Date())),
    });
    expect(await process(job({ kind: 'statements' }))).toMatchObject({
      month: monthKey(dueStatementMonth(TZ, new Date())),
    });
  });

  it('runs on BullMQ: sums up a queued creator, queues statement e-mails, and runs every hour', async () => {
    const s = await creatorWithTip();
    await backdate(s.creatorId, 2 * DAY);
    const due = dueStatementMonth(TZ, new Date());
    const told = await creatorWithTip();
    await intoMonth(told.creatorId, due);
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const started = await startIncomeWorker({
      connection,
      db,
      platform,
      logger,
      now: () => new Date(),
      prefix,
    });
    const income = new Queue<IncomeJob>(INCOME_QUEUE, { connection, prefix });
    const emails = new Queue<EmailJob>(EMAIL_QUEUE, { connection, prefix });
    cleanups.push(async () => {
      await started.close();
      await income.obliterate({ force: true });
      await emails.obliterate({ force: true });
      await income.close();
      await emails.close();
      await connection.quit();
    });

    expect((await income.getJobSchedulers()).map((scheduler) => scheduler.key).sort()).toEqual([
      'income-statements',
      'income-summaries',
    ]);
    const through = lastSettledDay(TZ, new Date());
    await income.add(
      'summarize',
      { kind: 'summarize', creatorId: s.creatorId },
      { jobId: incomeSummarizeJobId(s.creatorId, formatCalendarDate(through)) },
    );
    await vi.waitFor(
      async () =>
        expect((await db.income.days(s.creatorId, through, through)).through).toEqual(through),
      { timeout: 20_000, interval: 100 },
    );
    await income.add('statements', { kind: 'statements' });
    const mailId = statementMailJobId(told.creatorId, monthKey(due));
    await vi.waitFor(async () => expect(await emails.getJob(mailId)).toBeDefined(), {
      timeout: 20_000,
      interval: 100,
    });
    expect((await emails.getJob(mailId))?.data).toMatchObject({
      kind: 'statement_ready',
      to: told.owner.email,
    });
    // A job that is no income job is refused and not tried again.
    await income.add('nope', { kind: 'nope' } as unknown as IncomeJob, { attempts: 3 });
    await vi.waitFor(
      () => expect(logLines.some((line) => line.includes('income job failed'))).toBe(true),
      { timeout: 20_000, interval: 100 },
    );
  });
});
