import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { EXIT, runCli, usage, type CliDeps } from '../src/cli.js';
import { JOBS, type Job } from '../src/jobs.js';

let testDb: TestDatabase;
beforeAll(async () => {
  testDb = await createTestDatabase();
});
afterAll(async () => {
  await testDb.drop();
});

function harness(overrides: Partial<CliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const log: Record<string, unknown>[] = [];
  const deps: CliDeps = {
    env: { ...process.env, DATABASE_URL: testDb.url, LOG_LEVEL: 'info' },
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
      result: { retentionDays: Number(process.env.TRASH_RETENTION_DAYS), tables: [] },
    });
    expect(typeof log[1]?.durationMs).toBe('number');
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
    try {
      const { deps } = harness();
      const env = { ...deps.env, TRASH_RETENTION_DAYS: '45' };
      const { loadCronConfig } = await import('@aera/config');
      const result = await JOBS.trash?.run({ config: loadCronConfig(env), db, now: new Date() });
      expect(result).toEqual({ retentionDays: 45, tables: [] });
    } finally {
      await db.close();
    }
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

  it('aligns the job list', () => {
    const text = usage({
      a: { description: 'one', run: async () => ({}) },
      long: JOBS.trash as Job,
    });
    expect(text).toContain('  a     one');
  });
});
