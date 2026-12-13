import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';

/**
 * The API's tests connect as the services do on Railway (section 29): with a
 * role that owns nothing. This keeps them from passing only because the test
 * connection could step around the database's own rules.
 */
let testDb: TestDatabase;

async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  testDb = await createTestDatabase();
});

afterAll(async () => {
  await testDb?.drop();
});

describe('the database role of the tests', () => {
  it('is the services’ role, not the superuser', async () => {
    const result = await query(
      testDb.url,
      `SELECT rolsuper, rolcreaterole, rolbypassrls,
              pg_has_role(current_user, 'pg_write_all_data', 'MEMBER') AS writes_all
         FROM pg_roles WHERE rolname = current_user`,
    );
    expect(result.rows).toEqual([
      { rolsuper: false, rolcreaterole: false, rolbypassrls: false, writes_all: false },
    ]);
  });

  it('cannot switch off the ledger’s rules', async () => {
    await expect(
      query(testDb.url, 'ALTER TABLE ledger_entries DISABLE TRIGGER ALL'),
    ).rejects.toThrow(/must be owner/);
    await expect(query(testDb.url, 'TRUNCATE ledger_entries')).rejects.toThrow(/permission denied/);
  });

  it('owns no table', async () => {
    const result = await query(
      testDb.adminUrl,
      `SELECT count(*)::int AS count FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relowner <> (SELECT oid FROM pg_roles WHERE rolname = 'aera_test_owner')`,
    );
    expect(result.rows[0].count).toBe(0);
  });
});
