import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pino } from 'pino';
import { loadCronConfig } from '@aera/config';
import { createDatabase, raiseTestStreamAlert, type Database } from '@aera/db';
import { createStorage } from '@aera/storage';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { EXIT, runCli, usage, type CliDeps } from '../src/cli.js';
import { JOBS, type Job } from '../src/jobs.js';

const TEST_BUCKET = 'aera-test-cron-cli';

let testDb: TestDatabase;
beforeAll(async () => {
  testDb = await createTestDatabase();
  const storage = createStorage({
    ...loadCronConfig({ ...process.env, DATABASE_URL: testDb.url }).storage,
    bucket: TEST_BUCKET,
  });
  await storage.prepareBucket({
    uploadOrigins: [process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000'],
  });
  storage.close();
});
afterAll(async () => {
  await testDb.drop();
});

function harness(overrides: Partial<CliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const log: Record<string, unknown>[] = [];
  const deps: CliDeps = {
    // A bucket of its own: the jobs remove objects.
    env: { ...process.env, DATABASE_URL: testDb.url, LOG_LEVEL: 'info', S3_BUCKET: TEST_BUCKET },
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    logDestination: { write: (line: string) => void log.push(JSON.parse(line)) },
    ...overrides,
  };
  return { deps, out, err, log };
}

describe('aera-cron', () => {
  it('lists the jobs on --help', async () => {
    const { deps, out } = harness();
    expect(await runCli(['--help'], deps)).toBe(EXIT.ok);
    expect(out.join('')).toContain('Usage: aera-cron <job>');
    expect(out.join('')).toContain('trash');
    expect(out.join('')).toContain('sign-in-records');
    expect(out.join('')).toContain('uploads');
    expect(await runCli(['-h'], deps)).toBe(EXIT.ok);
  });

  it('refuses a missing, unknown or extra argument with usage', async () => {
    for (const argv of [[], ['purge-all'], ['trash', 'now'], ['__proto__'], ['toString']]) {
      const { deps, err, log } = harness();
      expect(await runCli(argv, deps), argv.join(' ')).toBe(EXIT.usage);
      expect(err.join('')).toContain('Usage: aera-cron <job>');
      expect(log).toEqual([]);
    }
    const { deps, err } = harness();
    await runCli(['purge-all'], deps);
    expect(err.join('')).toContain('Unknown job: purge-all');
  });

  it('stops before any work when the configuration is incomplete', async () => {
    const { deps, err } = harness({
      env: { ...process.env, DATABASE_URL: 'mysql://root:very-secret@host/db' },
    });
    expect(await runCli(['trash'], deps)).toBe(EXIT.config);
    expect(err.join('')).toContain('DATABASE_URL');
    expect(err.join('')).not.toContain('very-secret');
  });

  it('empties the trash and logs a structured summary', async () => {
    const { deps, log } = harness();
    expect(await runCli(['trash'], deps)).toBe(EXIT.ok);
    expect(log.map((line) => line.msg)).toEqual(['job started', 'job finished']);
    expect(log[1]).toMatchObject({
      service: 'cron',
      job: 'trash',
      result: {
        retentionDays: Number(process.env.TRASH_RETENTION_DAYS),
        tables: [
          { table: 'posts', deleted: 0 },
          { table: 'tiers', deleted: 0 },
          { table: 'products', deleted: 0 },
          { table: 'media', deleted: 0 },
          { table: 'collections', deleted: 0 },
        ],
        files: 0,
        leftovers: 0,
      },
    });
    expect(typeof log[1]?.durationMs).toBe('number');
  });

  it('publishes scheduled posts whose time has come', async () => {
    const db = createDatabase(testDb.url, { maxConnections: 1 });
    try {
      const owner = await db.withPlatformAccess(
        {
          actor: { kind: 'service', name: 'test.cron' },
          action: 'test.seed',
          reason: 'A creator with a scheduled post',
          target: { type: 'table', id: 'creators' },
        },
        async (client) => {
          const user = await client.user.create({ data: { email: 'geplant@example.test' } });
          return client.creator.create({
            data: { slug: 'geplant', members: { create: { userId: user.id, role: 'owner' } } },
          });
        },
      );
      const due = new Date(Date.now() - 60_000);
      const later = new Date(Date.now() + 3_600_000);
      const tenant = db.forCreator(owner.id);
      for (const at of [due, later]) {
        await tenant.post.create({
          data: {
            creatorId: owner.id,
            title: 'Neue Demo',
            status: 'scheduled',
            publishAt: at,
            publishedAt: at,
          },
        });
      }
      const { deps, log } = harness();
      expect(await runCli(['publish-scheduled'], deps)).toBe(EXIT.ok);
      expect(log[1]).toMatchObject({
        job: 'publish-scheduled',
        result: { published: 1, creators: 1 },
      });
      const states = await tenant.post.findMany({
        orderBy: { publishedAt: 'asc' },
        select: { status: true, publishAt: true, publishedAt: true },
      });
      expect(states).toEqual([
        { status: 'published', publishAt: null, publishedAt: due },
        { status: 'scheduled', publishAt: later, publishedAt: later },
      ]);
    } finally {
      await db.close();
    }
  });

  it('reports a failed job with exit code 1 and still closes the database', async () => {
    let opened: Database | undefined;
    const close = vi.fn();
    const failing: Job = {
      description: 'Fails on purpose',
      run: async () => {
        throw new Error('storage unreachable');
      },
    };
    const { deps, log } = harness({
      jobs: { failing },
      now: () => new Date('2026-12-11T03:00:00.000Z'),
      openDatabase: (config) => {
        opened = createDatabase(config.databaseUrl, { maxConnections: 1 });
        const original = opened.close.bind(opened);
        return {
          ...opened,
          close: async () => {
            close();
            await original();
          },
        };
      },
    });
    expect(await runCli(['failing'], deps)).toBe(EXIT.failed);
    expect(close).toHaveBeenCalledOnce();
    expect(log[0]).toMatchObject({ msg: 'job started', at: '2026-12-11T03:00:00.000Z' });
    expect(log[1]).toMatchObject({
      msg: 'job failed',
      level: 50,
      err: { message: 'storage unreachable' },
    });
  });

  it('passes the configured retention to the trash job', async () => {
    const db = createDatabase(testDb.url, { maxConnections: 1 });
    const { deps } = harness();
    const config = loadCronConfig({ ...deps.env, TRASH_RETENTION_DAYS: '45' });
    const storage = createStorage(config.storage);
    try {
      const result = await JOBS.trash?.run({
        config,
        db,
        storage,
        now: new Date(),
        fetch,
        mailer: null,
        logger: pino({ level: 'silent' }),
      });
      expect(result).toEqual({
        retentionDays: 45,
        tables: [
          { table: 'posts', deleted: 0 },
          { table: 'tiers', deleted: 0 },
          { table: 'products', deleted: 0 },
          { table: 'media', deleted: 0 },
          { table: 'collections', deleted: 0 },
        ],
        files: 0,
        leftovers: 0,
      });
    } finally {
      storage.close();
      await db.close();
    }
  });

  it('clears unfinished uploads after the configured hours', async () => {
    const { deps, log } = harness({
      env: { ...harness().deps.env, MEDIA_UNFINISHED_RETENTION_HOURS: '6' },
    });
    expect(await runCli(['uploads'], deps)).toBe(EXIT.ok);
    expect(log[1]).toMatchObject({
      msg: 'job finished',
      job: 'uploads',
      result: { retentionHours: 6, stuck: 0, rows: 0, uploads: 0 },
    });
  });

  it('deletes data exports after the configured days', async () => {
    const { deps, log } = harness({
      env: { ...harness().deps.env, DATA_EXPORT_KEEP_DAYS: '3' },
    });
    expect(await runCli(['data-exports'], deps)).toBe(EXIT.ok);
    expect(log[1]).toMatchObject({
      msg: 'job finished',
      job: 'data-exports',
      result: { keepDays: 3, expired: 0, leftovers: 0 },
    });
  });

  it('removes old sign-in links and sessions after the configured days', async () => {
    const { deps, log } = harness({
      env: { ...process.env, DATABASE_URL: testDb.url, SIGN_IN_RECORD_RETENTION_DAYS: '3' },
    });
    expect(await runCli(['sign-in-records'], deps)).toBe(EXIT.ok);
    expect(log[1]).toMatchObject({
      msg: 'job finished',
      job: 'sign-in-records',
      result: {
        retentionDays: 3,
        tables: [
          { table: 'sign_in_links', deleted: 0 },
          { table: 'sessions', deleted: 0 },
        ],
      },
    });
  });

  it('deletes stream alerts after the configured hours (F-74)', async () => {
    const db = createDatabase(testDb.url, { maxConnections: 1 });
    try {
      const creator = await db.withPlatformAccess(
        {
          actor: { kind: 'service', name: 'test' },
          action: 'test.seed',
          target: { type: 'table', id: 'creators' },
          reason: 'Testdaten',
        },
        (client) => client.creator.create({ data: { slug: 'stream-alerts' } }),
      );
      const tenant = db.forCreator(creator.id);
      const hour = 3_600_000;
      for (const hoursAgo of [5, 1]) {
        await raiseTestStreamAlert(tenant, {
          kind: 'tip',
          at: new Date(Date.now() - hoursAgo * hour),
        });
      }
      const { deps, log } = harness({
        env: { ...process.env, DATABASE_URL: testDb.url, STREAM_ALERT_KEEP_HOURS: '3' },
      });
      expect(await runCli(['stream-alerts'], deps)).toBe(EXIT.ok);
      expect(log[1]).toMatchObject({
        msg: 'job finished',
        job: 'stream-alerts',
        result: { keepHours: 3, deleted: 1 },
      });
      expect(await tenant.streamAlert.count()).toBe(1);
    } finally {
      await db.close();
    }
  });

  it('reports the onboarding of the last 30 days and deletes what is older than 90 (F-37)', async () => {
    const now = new Date('2031-03-31T12:00:00.000Z');
    const db = createDatabase(testDb.url, { maxConnections: 1 });
    const subject = crypto.randomUUID();
    try {
      for (const [step, kind, durationMs, daysAgo] of [
        ['name', 'completed', null, 2],
        ['types', 'completed', 30_000, 2],
        ['done', 'finished', 290_000, 1],
        ['name', 'completed', null, 40],
        ['name', 'completed', null, 89],
        ['name', 'completed', null, 91],
      ] as const) {
        await db.onboarding.recordEvent({
          subject: daysAgo > 30 ? crypto.randomUUID() : subject,
          step,
          kind,
          durationMs,
          at: new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000),
        });
      }
    } finally {
      await db.close();
    }
    const { deps, log } = harness({ now: () => now });
    expect(await runCli(['onboarding-report'], deps)).toBe(EXIT.ok);
    expect(log[1]).toMatchObject({
      msg: 'job finished',
      job: 'onboarding-report',
      result: {
        from: '2031-03-01T12:00:00.000Z',
        to: '2031-03-31T12:00:00.000Z',
        completed: { name: 1, types: 1 },
        offerSkipped: 0,
        finished: 1,
        medianMsToDraft: 290_000,
        retentionDays: 90,
        deleted: 1,
      },
    });
    const left = createDatabase(testDb.url, { maxConnections: 1 });
    try {
      const funnel = await left.onboarding.funnel({ from: new Date(0), to: now });
      // 40 and 89 days ago stay; 91 days ago is gone.
      expect(funnel.completed).toMatchObject({ name: 3 });
    } finally {
      await left.close();
    }
  });

  it('aligns the job list', () => {
    const text = usage({
      a: { description: 'one', run: async () => ({}) },
      long: JOBS.trash as Job,
    });
    expect(text).toContain('  a     one');
  });
});
