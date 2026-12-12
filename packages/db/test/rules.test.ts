import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { SOFT_DELETE_TABLES } from '../src/trash.js';
import { createCreator, createUser, someUuid, useDatabase } from './helpers.js';

/**
 * The rules in the hand-written part of the migration, tested with plain SQL
 * as a buggy service or a careless console session would send it.
 */

const ctx = useDatabase();

async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  const client = new pg.Client({ connectionString: ctx.url });
  await client.connect();
  try {
    return await client.query<T>(text, values);
  } finally {
    await client.end();
  }
}

/** Runs statements in one transaction on one connection. */
async function inTransaction(statements: [string, unknown[]?][]): Promise<void> {
  const client = new pg.Client({ connectionString: ctx.url });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const [text, values] of statements) await client.query(text, values ?? []);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function expectSqlState(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

const insertBooking = (
  id: string,
  creatorId: string,
  key: string,
  reversesId: string | null = null,
) =>
  [
    `INSERT INTO ledger_transactions (id, creator_id, kind, idempotency_key, reverses_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [id, creatorId, reversesId ? 'reversal' : 'payment', key, reversesId],
  ] as [string, unknown[]];

const insertEntry = (
  txId: string,
  creatorId: string,
  line: number,
  account: string,
  amount: number,
  currency = 'CHF',
) =>
  [
    `INSERT INTO ledger_entries (id, transaction_id, creator_id, line, account, amount, currency)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
    [txId, creatorId, line, account, amount, currency],
  ] as [string, unknown[]];

async function balancedBooking(creatorId: string, key = `k-${someUuid()}`) {
  const id = someUuid();
  await inTransaction([
    insertBooking(id, creatorId, key),
    insertEntry(id, creatorId, 1, 'processor_balance', 1000),
    insertEntry(id, creatorId, 2, 'platform_fee', -50),
    insertEntry(id, creatorId, 3, 'creator_payable', -950),
  ]);
  return id;
}

describe('ledger: append only', () => {
  it('accepts a balanced booking written in one transaction', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = await balancedBooking(creator.id);
    const rows = await sql(
      'SELECT count(*)::int AS n FROM ledger_entries WHERE transaction_id = $1',
      [id],
    );
    expect(rows.rows[0]).toEqual({ n: 3 });
  });

  it('refuses UPDATE, DELETE and TRUNCATE on bookings and entries', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = await balancedBooking(creator.id);
    await expectSqlState(
      sql('UPDATE ledger_entries SET amount = 1 WHERE transaction_id = $1', [id]),
      'AE001',
    );
    await expectSqlState(
      sql('DELETE FROM ledger_entries WHERE transaction_id = $1', [id]),
      'AE001',
    );
    await expectSqlState(
      sql("UPDATE ledger_transactions SET idempotency_key = 'x' WHERE id = $1", [id]),
      'AE001',
    );
    await expectSqlState(sql('DELETE FROM ledger_transactions WHERE id = $1', [id]), 'AE001');
    await expectSqlState(sql('TRUNCATE ledger_entries'), 'AE001');
    await expectSqlState(sql('TRUNCATE ledger_transactions CASCADE'), 'AE001');
  });
});

describe('ledger: zero sum per booking and currency', () => {
  it('refuses an unbalanced booking at commit', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = someUuid();
    await expectSqlState(
      inTransaction([
        insertBooking(id, creator.id, `k-${id}`),
        insertEntry(id, creator.id, 1, 'processor_balance', 1000),
        insertEntry(id, creator.id, 2, 'creator_payable', -999),
      ]),
      'AE002',
    );
    const rows = await sql('SELECT 1 FROM ledger_transactions WHERE id = $1', [id]);
    expect(rows.rowCount).toBe(0);
  });

  it('checks every currency on its own', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = someUuid();
    await expectSqlState(
      inTransaction([
        insertBooking(id, creator.id, `k-${id}`),
        insertEntry(id, creator.id, 1, 'processor_balance', 1000, 'CHF'),
        insertEntry(id, creator.id, 2, 'creator_payable', -1000, 'EUR'),
      ]),
      'AE002',
    );
  });

  it('refuses a booking with no or a single entry', async () => {
    const { creator } = await createCreator(ctx.client);
    const empty = someUuid();
    await expectSqlState(inTransaction([insertBooking(empty, creator.id, `k-${empty}`)]), 'AE002');
    const single = someUuid();
    await expectSqlState(
      inTransaction([
        insertBooking(single, creator.id, `k-${single}`),
        insertEntry(single, creator.id, 1, 'processor_balance', 1),
      ]),
      'AE002',
    );
  });

  it('refuses entries added to a booking from an earlier transaction, even balanced ones', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = await balancedBooking(creator.id);
    await expectSqlState(
      inTransaction([
        insertEntry(id, creator.id, 4, 'processor_balance', 10),
        insertEntry(id, creator.id, 5, 'creator_payable', -10),
      ]),
      'AE004',
    );
  });

  it('cannot be fooled by a forged transaction id or time', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = someUuid();
    await inTransaction([
      [
        `INSERT INTO ledger_transactions (id, creator_id, kind, idempotency_key, occurred_at, created_at, created_xact)
         VALUES ($1, $2, 'payment', $3, now(), '2000-01-01', '1'::xid8)`,
        [id, creator.id, `k-${id}`],
      ],
      insertEntry(id, creator.id, 1, 'processor_balance', 5),
      insertEntry(id, creator.id, 2, 'creator_payable', -5),
    ]);
    const row = await sql<{ year: number }>(
      'SELECT extract(year FROM created_at)::int AS year FROM ledger_transactions WHERE id = $1',
      [id],
    );
    expect(row.rows[0]?.year).toBeGreaterThan(2000);
  });

  it('refuses zero amounts, bad currency codes and lines below 1', async () => {
    const { creator } = await createCreator(ctx.client);
    for (const [entry, constraint] of [
      [insertEntry('', creator.id, 1, 'processor_balance', 0), 'ledger_entries_amount_not_zero'],
      [
        insertEntry('', creator.id, 1, 'processor_balance', 5, 'chf'),
        'ledger_entries_currency_code',
      ],
      [insertEntry('', creator.id, 0, 'processor_balance', 5), 'ledger_entries_line_positive'],
    ] as const) {
      const id = someUuid();
      const [text, values] = entry;
      await expect(
        inTransaction([
          insertBooking(id, creator.id, `k-${id}`),
          [text, [id, ...(values ?? []).slice(1)]],
        ]),
      ).rejects.toMatchObject({ code: '23514', constraint });
    }
  });

  it('keeps entries in the creator of their booking', async () => {
    const { creator } = await createCreator(ctx.client);
    const { creator: other } = await createCreator(ctx.client);
    const id = someUuid();
    await expectSqlState(
      inTransaction([
        insertBooking(id, creator.id, `k-${id}`),
        insertEntry(id, other.id, 1, 'processor_balance', 5),
        insertEntry(id, other.id, 2, 'creator_payable', -5),
      ]),
      '23503',
    );
  });

  it('keeps idempotency keys unique', async () => {
    const { creator } = await createCreator(ctx.client);
    await balancedBooking(creator.id, 'stripe:evt_1');
    await expect(balancedBooking(creator.id, 'stripe:evt_1')).rejects.toMatchObject({
      code: '23505',
      constraint: 'ledger_transactions_idempotency_key_key',
    });
  });
});

describe('ledger: reversals', () => {
  const reversal = (original: string, creatorId: string, lines: [string, number][]) => {
    const id = someUuid();
    return inTransaction([
      insertBooking(id, creatorId, `r-${id}`, original),
      ...lines.map(([account, amount], index) =>
        insertEntry(id, creatorId, index + 1, account, amount),
      ),
    ]);
  };

  it('accepts the exact mirror image once', async () => {
    const { creator } = await createCreator(ctx.client);
    const original = await balancedBooking(creator.id);
    const mirror: [string, number][] = [
      ['processor_balance', -1000],
      ['platform_fee', 50],
      ['creator_payable', 950],
    ];
    await reversal(original, creator.id, mirror);
    await expect(reversal(original, creator.id, mirror)).rejects.toMatchObject({
      code: '23505',
      constraint: 'ledger_transactions_reverses_id_key',
    });
  });

  it('refuses a reversal that is balanced but not the mirror image', async () => {
    const { creator } = await createCreator(ctx.client);
    const original = await balancedBooking(creator.id);
    await expectSqlState(
      reversal(original, creator.id, [
        ['processor_balance', -1000],
        ['creator_payable', 1000],
      ]),
      'AE003',
    );
    await expectSqlState(
      reversal(original, creator.id, [
        ['processor_balance', -1000],
        ['creator_payable', 950],
        ['platform_fee', 50],
      ]),
      'AE003',
    );
  });

  it('refuses reversing another creator’s booking or a reversal', async () => {
    const { creator } = await createCreator(ctx.client);
    const { creator: other } = await createCreator(ctx.client);
    const original = await balancedBooking(creator.id);
    const mirror: [string, number][] = [
      ['processor_balance', -1000],
      ['platform_fee', 50],
      ['creator_payable', 950],
    ];
    await expectSqlState(reversal(original, other.id, mirror), 'AE003');

    const reversalId = someUuid();
    await inTransaction([
      insertBooking(reversalId, creator.id, `r-${reversalId}`, original),
      ...mirror.map(([account, amount], index) =>
        insertEntry(reversalId, creator.id, index + 1, account, amount),
      ),
    ]);
    await expectSqlState(
      reversal(reversalId, creator.id, [
        ['processor_balance', 1000],
        ['platform_fee', -50],
        ['creator_payable', -950],
      ]),
      'AE003',
    );
  });

  it('ties the kind to the link', async () => {
    const { creator } = await createCreator(ctx.client);
    const id = someUuid();
    await expect(
      inTransaction([
        [
          `INSERT INTO ledger_transactions (id, creator_id, kind, idempotency_key, occurred_at)
           VALUES ($1, $2, 'reversal', $3, now())`,
          [id, creator.id, `k-${id}`],
        ],
      ]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'ledger_transactions_reversal_link' });
  });
});

describe('audit log', () => {
  it('is append only and stamped by the database', async () => {
    const user = await createUser(ctx.client);
    const inserted = await sql<{ id: string; occurred_at: Date }>(
      `INSERT INTO audit_log (id, occurred_at, actor_user_id, action, target_type, reason)
       VALUES (gen_random_uuid(), '2001-01-01', $1, 'test.action', 'user', 'Test') RETURNING id, occurred_at`,
      [user.id],
    );
    const row = inserted.rows[0];
    expect(row?.occurred_at.getUTCFullYear()).toBeGreaterThan(2001);
    await expectSqlState(
      sql("UPDATE audit_log SET reason = 'x' WHERE id = $1", [row?.id]),
      'AE001',
    );
    await expectSqlState(sql('DELETE FROM audit_log WHERE id = $1', [row?.id]), 'AE001');
    await expectSqlState(sql('TRUNCATE audit_log'), 'AE001');
  });

  it('requires exactly one actor, a dotted action and a reason', async () => {
    const user = await createUser(ctx.client);
    const insert = (
      actorUser: string | null,
      service: string | null,
      action: string,
      reason: string,
    ) =>
      sql(
        `INSERT INTO audit_log (id, actor_user_id, actor_service, action, target_type, reason)
         VALUES (gen_random_uuid(), $1, $2, $3, 'user', $4)`,
        [actorUser, service, action, reason],
      );
    await expect(insert(null, null, 'a.b', 'x')).rejects.toMatchObject({
      constraint: 'audit_log_one_actor',
    });
    await expect(insert(user.id, 'cron', 'a.b', 'x')).rejects.toMatchObject({
      constraint: 'audit_log_one_actor',
    });
    await expect(insert(user.id, null, 'nodot', 'x')).rejects.toMatchObject({
      constraint: 'audit_log_action_format',
    });
    await expect(insert(user.id, null, 'a.b', '  ')).rejects.toMatchObject({
      constraint: 'audit_log_reason_present',
    });
  });
});

describe('entitlements', () => {
  async function entitlement() {
    const { creator } = await createCreator(ctx.client);
    const fan = await createUser(ctx.client);
    return ctx.client.entitlement.create({
      data: {
        userId: fan.id,
        creatorId: creator.id,
        resourceType: 'tier',
        resourceId: someUuid(),
        // A gift names its source and is checked by no other rule.
        sourceType: 'gift',
        sourceId: someUuid(),
        startsAt: new Date('2026-12-01T00:00:00Z'),
      },
    });
  }

  it('lets only the end and the revocation change', async () => {
    const row = await entitlement();
    await sql("UPDATE entitlements SET ends_at = '2027-01-01' WHERE id = $1", [row.id]);
    await expectSqlState(
      sql('UPDATE entitlements SET resource_id = gen_random_uuid() WHERE id = $1', [row.id]),
      'AE005',
    );
    await expectSqlState(
      sql("UPDATE entitlements SET starts_at = '2026-11-01' WHERE id = $1", [row.id]),
      'AE005',
    );
    await expectSqlState(
      sql('UPDATE entitlements SET user_id = gen_random_uuid() WHERE id = $1', [row.id]),
      'AE005',
    );
  });

  it('keeps a revocation for good and never deletes', async () => {
    const row = await entitlement();
    await expectSqlState(sql('DELETE FROM entitlements WHERE id = $1', [row.id]), 'AE005');
    await expectSqlState(sql('TRUNCATE entitlements'), 'AE001');
    await sql('UPDATE entitlements SET revoked_at = now() WHERE id = $1', [row.id]);
    await expectSqlState(
      sql('UPDATE entitlements SET revoked_at = NULL WHERE id = $1', [row.id]),
      'AE005',
    );
    await expectSqlState(
      sql("UPDATE entitlements SET ends_at = '2030-01-01' WHERE id = $1", [row.id]),
      'AE005',
    );
  });

  it('checks period and source', async () => {
    const row = await entitlement();
    await expect(
      sql("UPDATE entitlements SET ends_at = '2026-11-30' WHERE id = $1", [row.id]),
    ).rejects.toMatchObject({
      constraint: 'entitlements_period',
    });
    const { creator } = await createCreator(ctx.client);
    await expect(
      ctx.client.entitlement.create({
        data: {
          userId: row.userId,
          creatorId: creator.id,
          resourceType: 'post',
          resourceId: someUuid(),
          sourceType: 'order',
          startsAt: new Date(),
        },
      }),
    ).rejects.toThrow();
    await ctx.client.entitlement.create({
      data: {
        userId: row.userId,
        creatorId: creator.id,
        resourceType: 'post',
        resourceId: someUuid(),
        sourceType: 'manual',
        startsAt: new Date(),
      },
    });
  });
});

describe('accounts and creators', () => {
  it('stores e-mail addresses in lower case only', async () => {
    await expect(createUser(ctx.client, 'Fan@Example.test')).rejects.toThrow();
    await expect(createUser(ctx.client, 'no-at-sign')).rejects.toThrow();
  });

  it('accepts addresses as the onboarding allows them', async () => {
    for (const slug of ['ab', '-abc', 'abc-', 'Abc', 'a_bc', 'a'.repeat(31)]) {
      await expect(createCreator(ctx.client, slug), slug).rejects.toThrow();
    }
    for (const slug of ['abc', 'mira-vale', '7x7', 'a'.repeat(30)]) {
      await expect(createCreator(ctx.client, slug), slug).resolves.toBeDefined();
    }
  });

  it('allows one owner per creator', async () => {
    const { creator } = await createCreator(ctx.client);
    const second = await createUser(ctx.client);
    await expect(
      ctx.client.creatorMember.create({
        data: { creatorId: creator.id, userId: second.id, role: 'owner' },
      }),
    ).rejects.toThrow();
  });

  it('never deletes a creator or user that has bookings or audit entries', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    await balancedBooking(creator.id);
    await expectSqlState(
      sql('DELETE FROM creator_members WHERE creator_id = $1', [creator.id]).then(() =>
        sql('DELETE FROM creators WHERE id = $1', [creator.id]),
      ),
      '23503',
    );
    await sql(
      `INSERT INTO audit_log (id, actor_user_id, action, target_type, reason)
       VALUES (gen_random_uuid(), $1, 'test.action', 'user', 'Test')`,
      [owner.id],
    );
    await expectSqlState(sql('DELETE FROM users WHERE id = $1', [owner.id]), '23503');
  });
});

describe('schema', () => {
  it('lists every table with deleted_at for the trash job', async () => {
    const result = await sql<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'deleted_at' ORDER BY table_name`,
    );
    expect(result.rows.map((row) => row.table_name).sort()).toEqual([...SOFT_DELETE_TABLES].sort());
  });

  it('matches the Prisma schema exactly (no drift between migrations and schema.prisma)', async () => {
    const require = createRequire(import.meta.url);
    const cli = require.resolve('prisma/build/index.js');
    const cwd = fileURLToPath(new URL('..', import.meta.url));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        cli,
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      { cwd, env: { ...process.env, DATABASE_URL: ctx.url } },
    );
    expect(stdout).toContain('No difference detected');
  });
});
