import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { DatabaseRolesConfig } from '@aera/config';
import { createPrismaClient } from '../src/client.js';
import { databaseFromClient } from '../src/database.js';
import { deployDatabase, runPrismaMigrations } from '../src/deploy.js';
import {
  DatabaseRolesError,
  matchesVerifier,
  scramVerifier,
  setupDatabaseRoles,
} from '../src/roles.js';
import { createTestDatabase, payTestOrder, type TestDatabase } from '../src/testing.js';
import { createCreator, createUser, runSql } from './helpers.js';

/**
 * Database roles (section 29): the services connect with a role that owns
 * nothing, the migrations with the owner of the schema. The roles are
 * cluster-wide, so every run uses names of its own and drops them at the end.
 */

const suffix = randomBytes(4).toString('hex');
const owner = { name: `aera_owner_${suffix}`, password: randomBytes(18).toString('base64url') };
const app = { name: `aera_app_${suffix}`, password: randomBytes(18).toString('base64url') };

function asUser(url: string, user: string, password: string): string {
  const parsed = new URL(url);
  parsed.username = user;
  parsed.password = password;
  return parsed.toString();
}

function rolesConfig(databaseUrl: string): DatabaseRolesConfig {
  return {
    adminUrl: databaseUrl,
    migrationUrl: asUser(databaseUrl, owner.name, owner.password),
    database: new URL(databaseUrl).pathname.slice(1),
    owner,
    app,
  };
}

const appUrl = (config: DatabaseRolesConfig) => asUser(config.adminUrl, app.name, app.password);

/** Objects of the schema that someone other than the owner owns. */
const NOT_OWNED = `
  SELECT count(*)::int AS count FROM (
    SELECT relowner AS who FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','f','S')
    UNION ALL SELECT proowner FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    UNION ALL SELECT typowner FROM pg_type
     WHERE typnamespace = 'public'::regnamespace AND typtype IN ('e','d','r')
  ) AS objects
  WHERE who IS DISTINCT FROM (SELECT oid FROM pg_roles WHERE rolname = $1)`;

async function deny(url: string, sql: string, message: RegExp) {
  await expect(runSql(url, sql)).rejects.toThrow(message);
}

const created: TestDatabase[] = [];

afterAll(async () => {
  for (const database of created) await database.drop();
  const admin = process.env.DATABASE_URL as string;
  for (const role of [app.name, owner.name]) {
    await runSql(admin, `DROP ROLE IF EXISTS ${pg.escapeIdentifier(role)}`);
  }
});

describe('scram verifiers', () => {
  it('match what Postgres stores for the same password', async () => {
    const admin = process.env.DATABASE_URL as string;
    const probe = `aera_probe_${suffix}`;
    await runSql(admin, `CREATE ROLE ${probe} NOLOGIN PASSWORD 'plain-text-from-postgres'`);
    try {
      const { rows } = await runSql(admin, 'SELECT rolpassword FROM pg_authid WHERE rolname = $1', [
        probe,
      ]);
      const stored = rows[0].rolpassword as string;
      expect(stored).toMatch(/^SCRAM-SHA-256\$4096:/);
      expect(matchesVerifier('plain-text-from-postgres', stored)).toBe(true);
      expect(matchesVerifier('plain-text-from-postgreS', stored)).toBe(false);
      // Rebuilt from the stored salt, ours is the very verifier Postgres made.
      const salt = Buffer.from(/^SCRAM-SHA-256\$\d+:([^$]+)\$/.exec(stored)?.[1] ?? '', 'base64');
      expect(scramVerifier('plain-text-from-postgres', salt, 4096)).toBe(stored);
    } finally {
      await runSql(admin, `DROP ROLE ${probe}`);
    }
  });

  it('never match an md5 hash, a missing password or a broken verifier', () => {
    expect(matchesVerifier('x', null)).toBe(false);
    expect(matchesVerifier('x', 'md5d41d8cd98f00b204e9800998ecf8427e')).toBe(false);
    expect(matchesVerifier('x', 'SCRAM-SHA-256$4096:c2FsdA==$AAAA:AAAA')).toBe(false);
    expect(scramVerifier('x')).not.toBe(scramVerifier('x'));
  });
});

describe('roles in a database whose objects belong to the superuser', () => {
  let config: DatabaseRolesConfig;

  beforeAll(async () => {
    const database = await createTestDatabase();
    created.push(database);
    config = rolesConfig(database.url);
  });

  it('creates both roles and hands every object to the owner', async () => {
    const before = await runSql(config.adminUrl, NOT_OWNED, [owner.name]);
    expect(before.rows[0].count).toBeGreaterThan(100);

    const result = await setupDatabaseRoles(config);
    expect(result.created).toEqual([owner.name, app.name]);
    expect(result.passwordsSet).toEqual([owner.name, app.name]);
    expect(result.ownersChanged).toBeGreaterThan(100);

    const after = await runSql(config.adminUrl, NOT_OWNED, [owner.name]);
    expect(after.rows[0].count).toBe(0);
    const schema = await runSql(
      config.adminUrl,
      "SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = 'public'",
    );
    expect(schema.rows[0].owner).toBe(owner.name);
  });

  it('gives both roles nothing but a login, with the passwords as SCRAM verifiers', async () => {
    const { rows } = await runSql(
      config.adminUrl,
      `SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolinherit, rolreplication,
              rolbypassrls, rolcanlogin, rolpassword
         FROM pg_authid WHERE rolname = ANY($1) ORDER BY rolname`,
      [[owner.name, app.name]],
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolinherit: false,
        rolreplication: false,
        rolbypassrls: false,
        rolcanlogin: true,
      });
    }
    const byName = Object.fromEntries(rows.map((row) => [row.rolname, row.rolpassword]));
    expect(matchesVerifier(app.password, byName[app.name])).toBe(true);
    expect(matchesVerifier(owner.password, byName[owner.name])).toBe(true);
    expect(matchesVerifier(owner.password, byName[app.name])).toBe(false);
  });

  it('lets the services read and write rows, book payments and run the triggers', async () => {
    const client = createPrismaClient(appUrl(config), { maxConnections: 2 });
    try {
      const { rows } = await runSql(appUrl(config), 'SELECT current_user AS me');
      expect(rows[0].me).toBe(app.name);
      const { creator } = await createCreator(client);
      const fan = await createUser(client);
      const db = databaseFromClient(client);
      const tenant = db.forCreator(creator.id);
      const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
      const price = await tenant.price.create({
        data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
      });
      await tenant.post.update({ where: { id: post.id }, data: { title: 'Neu' } });
      const order = await payTestOrder(tenant, {
        kind: 'post',
        postId: post.id,
        priceId: price.id,
        amount: 500,
        currency: 'CHF',
        buyer: { kind: 'user', userId: fan.id },
        locale: 'de-CH',
      });
      expect(order.status).toBe('paid');
      const entries = await client.ledgerEntry.count({ where: { creatorId: creator.id } });
      expect(entries).toBeGreaterThanOrEqual(2);
    } finally {
      await client.$disconnect();
    }
  });

  it('keeps the ledger append-only and the tables out of reach of the services', async () => {
    const url = appUrl(config);
    await deny(url, 'UPDATE ledger_entries SET amount = amount', /append only/);
    await deny(url, 'DELETE FROM ledger_entries', /append only/);
    await deny(url, 'ALTER TABLE ledger_entries DISABLE TRIGGER ALL', /must be owner/);
    await deny(
      url,
      "SET session_replication_role = 'replica'",
      /permission denied to set parameter/,
    );
    await deny(url, 'TRUNCATE ledger_entries', /permission denied for table ledger_entries/);
    await deny(url, 'DROP TABLE ledger_entries', /must be owner/);
    await deny(
      url,
      'CREATE TRIGGER t BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()',
      /permission denied for table ledger_entries/,
    );
    await deny(url, 'CREATE TABLE public.extra (id int)', /permission denied for schema public/);
    await deny(url, 'CREATE TEMP TABLE scratch (id int)', /permission denied to create temporary/);
    await deny(url, `CREATE ROLE intruder_${suffix}`, /permission denied to create role/);
    await deny(url, `SET ROLE ${owner.name}`, /permission denied to set role/);
    await deny(url, `ALTER ROLE ${app.name} CREATEROLE`, /permission denied/);
    await deny(url, 'SELECT rolpassword FROM pg_authid', /permission denied for table pg_authid/);
  });

  it('gives the services the same rights on a table a later migration creates', async () => {
    const ownerUrl = config.migrationUrl;
    await runSql(ownerUrl, 'CREATE TABLE later_table (id int PRIMARY KEY, note text)');
    await runSql(ownerUrl, 'CREATE SEQUENCE later_sequence');
    const url = appUrl(config);
    await runSql(url, "INSERT INTO later_table VALUES (1, 'a')");
    await runSql(url, "UPDATE later_table SET note = 'b' WHERE id = 1");
    expect((await runSql(url, 'SELECT note FROM later_table')).rows).toEqual([{ note: 'b' }]);
    expect((await runSql(url, "SELECT nextval('later_sequence') AS n")).rows[0].n).toBe('1');
    await runSql(url, 'DELETE FROM later_table');
    await deny(url, 'TRUNCATE later_table', /permission denied/);
    await deny(url, 'ALTER TABLE later_table ADD COLUMN x int', /must be owner/);
    await runSql(ownerUrl, 'DROP TABLE later_table');
    await runSql(ownerUrl, 'DROP SEQUENCE later_sequence');
  });

  it('changes nothing when everything is in place', async () => {
    const result = await setupDatabaseRoles(config);
    expect(result).toEqual({
      created: [],
      passwordsSet: [],
      membershipsRevoked: 0,
      ownersChanged: 0,
    });
  });

  it('repairs a role that was given more than it should have', async () => {
    const admin = config.adminUrl;
    await runSql(admin, `ALTER ROLE ${app.name} CREATEROLE CREATEDB INHERIT BYPASSRLS`);
    await runSql(admin, `GRANT ${owner.name} TO ${app.name}`);
    await runSql(admin, `GRANT pg_read_all_data TO ${app.name}`);
    await runSql(admin, `ALTER ROLE ${app.name} PASSWORD 'something-else-entirely'`);
    await runSql(admin, `CREATE TABLE stray (id int)`);
    await runSql(admin, `GRANT ALL ON stray TO ${app.name}`);

    const result = await setupDatabaseRoles(config);
    expect(result.created).toEqual([]);
    expect(result.passwordsSet).toEqual([app.name]);
    expect(result.membershipsRevoked).toBe(2);
    expect(result.ownersChanged).toBe(1);

    const role = await runSql(
      admin,
      'SELECT rolcreaterole, rolcreatedb, rolinherit, rolbypassrls, rolpassword FROM pg_authid WHERE rolname = $1',
      [app.name],
    );
    expect(role.rows[0]).toMatchObject({
      rolcreaterole: false,
      rolcreatedb: false,
      rolinherit: false,
      rolbypassrls: false,
    });
    expect(matchesVerifier(app.password, role.rows[0].rolpassword)).toBe(true);
    const memberships = await runSql(
      admin,
      'SELECT count(*)::int AS count FROM pg_auth_members WHERE member = $1::regrole',
      [app.name],
    );
    expect(memberships.rows[0].count).toBe(0);
    await deny(appUrl(config), 'TRUNCATE stray', /permission denied/);
    await runSql(config.migrationUrl, 'DROP TABLE stray');
  });

  it('refuses an admin that is not a superuser, or another database', async () => {
    await expect(
      setupDatabaseRoles({ ...config, adminUrl: config.migrationUrl }),
    ).rejects.toBeInstanceOf(DatabaseRolesError);
    await expect(setupDatabaseRoles({ ...config, database: 'elsewhere' })).rejects.toThrow(
      /another database/,
    );
  });

  it('leaves everything as it was when a step fails', async () => {
    const admin = config.adminUrl;
    await runSql(admin, `ALTER ROLE ${owner.name} CREATEROLE`);
    // The owner is repaired first; a reserved role in place of the services' one then fails.
    await expect(
      setupDatabaseRoles({ ...config, app: { ...app, name: 'pg_signal_backend' } }),
    ).rejects.toThrow();
    const role = await runSql(admin, 'SELECT rolcreaterole FROM pg_roles WHERE rolname = $1', [
      owner.name,
    ]);
    expect(role.rows[0].rolcreaterole).toBe(true);
    await setupDatabaseRoles(config);
  });
});

describe('a new database deployed with the owner', () => {
  let deployed: TestDatabase | undefined;
  /** The database the first test built from nothing; the tests after it reuse it. */
  const deployedDatabase = (): TestDatabase => {
    if (!deployed) throw new Error('the deploy from nothing has not run');
    return deployed;
  };

  it('runs every migration as the owner and keeps the services off Prisma’s bookkeeping', async () => {
    const empty = await createTestDatabase();
    created.push(empty);
    deployed = empty;
    // Start from nothing, as a new environment does.
    await runSql(empty.url, 'DROP SCHEMA public CASCADE');
    await runSql(empty.url, 'CREATE SCHEMA public');
    const config = rolesConfig(empty.url);

    const steps: string[] = [];
    const { before, after } = await deployDatabase(config, {
      migrate: async (url) => {
        steps.push('migrate');
        await runPrismaMigrations(url);
      },
      report: (step) => steps.push(step),
    });
    expect(steps).toEqual(['before', 'migrate', 'after']);
    expect(before.ownersChanged).toBeGreaterThanOrEqual(0);
    expect(after.created).toEqual([]);
    expect(after.ownersChanged).toBe(0);

    const migrations = await runSql(
      config.adminUrl,
      'SELECT count(*)::int AS count, count(finished_at)::int AS finished FROM _prisma_migrations',
    );
    expect(migrations.rows[0].count).toBeGreaterThan(30);
    expect(migrations.rows[0].finished).toBe(migrations.rows[0].count);
    expect((await runSql(config.adminUrl, NOT_OWNED, [owner.name])).rows[0].count).toBe(0);

    const url = appUrl(config);
    await deny(url, 'SELECT * FROM _prisma_migrations', /permission denied/);
    await deny(url, 'DELETE FROM _prisma_migrations', /permission denied/);
    // The ledger is still empty here, so its row triggers have nothing to refuse.
    await deny(url, 'ALTER TABLE ledger_entries DISABLE TRIGGER ALL', /must be owner/);
    await runSql(url, 'SELECT count(*) FROM ledger_entries');
  }, 180_000);

  it('stops when a migration fails', async () => {
    const config = rolesConfig(deployedDatabase().url);
    await expect(
      deployDatabase(config, {
        migrate: () => Promise.reject(new Error('migration failed')),
      }),
    ).rejects.toThrow('migration failed');
  });

  it('runs Prisma by default and changes nothing on a database that is up to date', async () => {
    const config = rolesConfig(deployedDatabase().url);
    const { before, after } = await deployDatabase(config);
    for (const result of [before, after]) {
      expect(result).toEqual({
        created: [],
        passwordsSet: [],
        membershipsRevoked: 0,
        ownersChanged: 0,
      });
    }
  }, 120_000);

  it('reports a failed `prisma migrate deploy`', async () => {
    // Nothing listens on port 1, so Prisma cannot connect and exits with an error.
    await expect(
      runPrismaMigrations('postgresql://aera_nobody@127.0.0.1:1/aera_nowhere'),
    ).rejects.toThrow(/prisma migrate deploy ended with code [1-9]/);
  }, 60_000);
});
