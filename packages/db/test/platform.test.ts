import { describe, expect, it } from 'vitest';
import { AuditInputError, validateAuditEntry, writeAudit } from '../src/audit.js';
import { createDatabase } from '../src/database.js';
import { purgeTrash } from '../src/trash.js';
import { createCreator, createUser, useDatabase } from './helpers.js';

const ctx = useDatabase();

describe('withPlatformAccess', () => {
  it('writes the audit entry before the work, with actor, action, target, reason and time', async () => {
    const admin = await createUser(ctx.client);
    const { creator } = await createCreator(ctx.client);
    const count = await ctx.db.withPlatformAccess(
      {
        actor: { kind: 'user', userId: admin.id },
        action: 'support.view_account',
        target: { type: 'creator', id: creator.id },
        creatorId: creator.id,
        reason: 'Support-Anfrage #12',
        requestId: 'req-1',
        metadata: { ticket: 12 },
      },
      async (client) => {
        const entries = await client.auditLog.findMany({ where: { requestId: 'req-1' } });
        expect(entries).toHaveLength(1);
        return client.entitlement.count();
      },
    );
    expect(count).toBe(0);
    const [entry] = await ctx.client.auditLog.findMany({ where: { requestId: 'req-1' } });
    expect(entry).toMatchObject({
      actorUserId: admin.id,
      actorService: null,
      action: 'support.view_account',
      targetType: 'creator',
      targetId: creator.id,
      creatorId: creator.id,
      reason: 'Support-Anfrage #12',
      metadata: { ticket: 12, unscoped: true },
    });
    expect(entry?.occurredAt).toBeInstanceOf(Date);
  });

  it('keeps the audit entry when the work fails', async () => {
    await expect(
      ctx.db.withPlatformAccess(
        {
          actor: { kind: 'service', name: 'cron.test' },
          action: 'test.failing',
          target: { type: 'table' },
          reason: 'Test',
          requestId: 'req-fail',
        },
        async () => {
          throw new Error('boom');
        },
      ),
    ).rejects.toThrow('boom');
    expect(await ctx.client.auditLog.count({ where: { requestId: 'req-fail' } })).toBe(1);
  });

  it('refuses to start without a usable reason', async () => {
    let ran = false;
    await expect(
      ctx.db.withPlatformAccess(
        {
          actor: { kind: 'service', name: 'cron.test' },
          action: 'test.x',
          target: { type: 'table' },
          reason: ' ',
        },
        async () => {
          ran = true;
        },
      ),
    ).rejects.toBeInstanceOf(AuditInputError);
    expect(ran).toBe(false);
  });
});

describe('audit entries', () => {
  it('validates action, target type, reason and service name', () => {
    const valid = {
      actor: { kind: 'service', name: 'cron.trash' },
      action: 'trash.purge',
      target: { type: 'table' },
      reason: 'Test',
    } as const;
    expect(() => validateAuditEntry(valid)).not.toThrow();
    expect(() => validateAuditEntry({ ...valid, action: 'purge' })).toThrow(/action/);
    expect(() => validateAuditEntry({ ...valid, target: { type: 'Table' } })).toThrow(/target/);
    expect(() => validateAuditEntry({ ...valid, reason: '' })).toThrow(/reason/);
    expect(() =>
      validateAuditEntry({ ...valid, actor: { kind: 'service', name: 'Cron' } }),
    ).toThrow(/service/);
  });

  it('can be written inside a transaction', async () => {
    const user = await createUser(ctx.client);
    const entry = await ctx.client.$transaction((tx) =>
      writeAudit(tx, {
        actor: { kind: 'user', userId: user.id },
        action: 'test.in_transaction',
        target: { type: 'user', id: user.id },
        reason: 'Test',
      }),
    );
    expect(entry.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('are written for a creator through the database', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const entry = await ctx.db.audit({
      actor: { kind: 'user', userId: owner.id },
      action: 'creator.members_exported',
      target: { type: 'creator', id: creator.id },
      creatorId: creator.id,
      reason: 'Test',
      metadata: { rows: 2 },
    });
    const row = await ctx.client.auditLog.findUniqueOrThrow({ where: { id: entry.id } });
    expect(row).toMatchObject({
      actorUserId: owner.id,
      creatorId: creator.id,
      action: 'creator.members_exported',
      metadata: { rows: 2 },
    });
    await expect(
      ctx.db.audit({
        actor: { kind: 'user', userId: owner.id },
        action: 'x',
        target: { type: 'creator' },
        reason: 'Test',
      }),
    ).rejects.toThrow(/action/);
  });
});

describe('feature flags', () => {
  it('are off until switched on, and every change is audited with before and after', async () => {
    const admin = await createUser(ctx.client);
    expect(await ctx.db.featureFlags.isEnabled('discovery.feed')).toBe(false);

    await ctx.db.featureFlags.set({
      key: 'discovery.feed',
      enabled: true,
      description: 'Entdeckungs-Feed auf der Startseite',
      actorUserId: admin.id,
      reason: 'F-02: Feed freigeschaltet',
      requestId: 'req-flag',
    });
    expect(await ctx.db.featureFlags.isEnabled('discovery.feed')).toBe(true);

    await ctx.db.featureFlags.set({
      key: 'discovery.feed',
      enabled: false,
      description: 'Entdeckungs-Feed auf der Startseite',
      actorUserId: admin.id,
      reason: 'Test: wieder aus',
    });
    expect(await ctx.db.featureFlags.isEnabled('discovery.feed')).toBe(false);

    const entries = await ctx.client.auditLog.findMany({
      where: { action: 'feature_flag.set', targetId: 'discovery.feed' },
      orderBy: { occurredAt: 'asc' },
    });
    expect(entries.map((entry) => entry.metadata)).toEqual([
      {
        before: null,
        after: { enabled: true, description: 'Entdeckungs-Feed auf der Startseite' },
      },
      {
        before: { enabled: true, description: 'Entdeckungs-Feed auf der Startseite' },
        after: { enabled: false, description: 'Entdeckungs-Feed auf der Startseite' },
      },
    ]);
  });

  it('refuse malformed keys and empty descriptions', async () => {
    const admin = await createUser(ctx.client);
    const change = { enabled: true, description: 'x', actorUserId: admin.id, reason: 'Test' };
    await expect(ctx.db.featureFlags.set({ ...change, key: 'Bad Key' })).rejects.toThrow(
      RangeError,
    );
    await expect(
      ctx.db.featureFlags.set({ ...change, key: 'ok', description: ' ' }),
    ).rejects.toThrow(RangeError);
  });
});

describe('purgeTrash', () => {
  it('removes rows past the retention period, in batches, and audits each table', async () => {
    await ctx.client.$executeRawUnsafe(
      'CREATE TABLE trash_probe (id serial PRIMARY KEY, deleted_at timestamptz)',
    );
    const now = new Date('2026-12-31T00:00:00Z');
    const day = 86_400_000;
    await ctx.client.$executeRawUnsafe(
      `INSERT INTO trash_probe (deleted_at)
       SELECT $1::timestamptz FROM generate_series(1, 5)
       UNION ALL SELECT $2::timestamptz
       UNION ALL SELECT NULL`,
      new Date(now.getTime() - 31 * day),
      new Date(now.getTime() - 29 * day),
    );
    const results = await purgeTrash(ctx.db, {
      now,
      retentionDays: 30,
      tables: ['trash_probe'],
      batchSize: 2,
    });
    expect(results).toEqual([{ table: 'trash_probe', deleted: 5 }]);
    const left = await ctx.client.$queryRawUnsafe<{ n: number }[]>(
      'SELECT count(*)::int AS n FROM trash_probe',
    );
    expect(left[0]?.n).toBe(2);
    const audit = await ctx.client.auditLog.findMany({ where: { action: 'trash.purge' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorService: 'cron.trash',
      targetType: 'table',
      targetId: 'trash_probe',
    });
  });

  it('runs over the registered tables by default and checks its input', async () => {
    expect(await purgeTrash(ctx.db, { now: new Date(), retentionDays: 30 })).toEqual([
      { table: 'posts', deleted: 0 },
      { table: 'tiers', deleted: 0 },
      { table: 'products', deleted: 0 },
      { table: 'media', deleted: 0 },
      { table: 'collections', deleted: 0 },
    ]);
    await expect(
      purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, tables: ['x; DROP TABLE users'] }),
    ).rejects.toThrow(/Invalid table/);
    await expect(
      purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, batchSize: 0 }),
    ).rejects.toThrow(/batchSize/);
  });
});

describe('createDatabase', () => {
  it('opens its own pool and closes it again', async () => {
    const db = createDatabase(ctx.url, { maxConnections: 1 });
    expect(await db.featureFlags.isEnabled('nothing.here')).toBe(false);
    await db.close();
  });
});
