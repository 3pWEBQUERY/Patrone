import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import type { DatabaseRole, DatabaseRolesConfig } from '@aera/config';

/**
 * Database roles (section 29, PRD section 11).
 *
 * The services connect with a role that owns nothing: it may read and write
 * rows, use sequences and call functions, but it may not change, empty or
 * drop a table, switch a trigger off or set session_replication_role. The
 * append-only ledger and audit tables thus stay protected by their triggers
 * even against the services' own connection. The migrations run with a
 * second role that owns the schema and every object in it.
 *
 * `setupDatabaseRoles` connects as a superuser, creates or repairs both roles,
 * hands every object in the schema to the owner and grants the services'
 * role its rights, including on tables that later migrations create. It can
 * run any number of times; a run that finds everything in place changes
 * nothing. Passwords reach the server only as SCRAM verifiers, never in
 * plain text, so they cannot end up in its statement log.
 */

const SCHEMA = 'public';
/** Prisma's own bookkeeping: the migrations, not the services, write it. */
const MIGRATIONS_TABLE = '_prisma_migrations';
const SCRAM_ITERATIONS = 4096;
const SAFE_ROLE_ATTRIBUTES =
  'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS';

export interface DatabaseRolesResult {
  /** Roles that did not exist before. */
  readonly created: readonly string[];
  /** Roles whose password was set because it did not match. */
  readonly passwordsSet: readonly string[];
  /** Memberships of the two roles in other roles that were taken away. */
  readonly membershipsRevoked: number;
  /** Objects handed to the owner. */
  readonly ownersChanged: number;
}

export class DatabaseRolesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseRolesError';
  }
}

function hmac(key: Buffer, text: string): Buffer {
  return createHmac('sha256', key).update(text).digest();
}

function scramKeys(password: string, salt: Buffer, iterations: number) {
  // The configuration only accepts printable ASCII, which SASLprep leaves as it is.
  const salted = pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
  return {
    storedKey: createHash('sha256').update(hmac(salted, 'Client Key')).digest(),
    serverKey: hmac(salted, 'Server Key'),
  };
}

/** The SCRAM-SHA-256 verifier Postgres stores for a password (RFC 5802, RFC 7677). */
export function scramVerifier(
  password: string,
  salt: Buffer = randomBytes(16),
  iterations: number = SCRAM_ITERATIONS,
): string {
  const { storedKey, serverKey } = scramKeys(password, salt, iterations);
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

const VERIFIER = /^SCRAM-SHA-256\$(\d+):([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+)$/;

/** Whether a stored verifier belongs to this password. Anything but a SCRAM verifier does not. */
export function matchesVerifier(password: string, stored: string | null): boolean {
  const match = stored === null ? null : VERIFIER.exec(stored);
  if (match === null) return false;
  const [, iterations, salt, storedKey, serverKey] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
  ];
  const keys = scramKeys(password, Buffer.from(salt, 'base64'), Number(iterations));
  const expected = Buffer.concat([keys.storedKey, keys.serverKey]);
  const actual = Buffer.concat([
    Buffer.from(storedKey, 'base64'),
    Buffer.from(serverKey, 'base64'),
  ]);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const ident = (name: string) => pg.escapeIdentifier(name);
const literal = (text: string) => pg.escapeLiteral(text);

interface RoleRow {
  safe: boolean;
  rolpassword: string | null;
}

async function ensureRole(client: pg.Client, role: DatabaseRole) {
  const found = await client.query<RoleRow>(
    `SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit
                                 OR rolreplication OR rolbypassrls) AS safe,
            rolpassword
       FROM pg_authid WHERE rolname = $1`,
    [role.name],
  );
  const existing = found.rows[0];
  if (existing === undefined) {
    await client.query(
      `CREATE ROLE ${ident(role.name)} ${SAFE_ROLE_ATTRIBUTES} PASSWORD ${literal(scramVerifier(role.password))}`,
    );
    return { created: true, passwordSet: true };
  }
  // A role that exists is put back to the safe attributes, whatever it had. Roles
  // are shared by all databases of the server: a run that changes nothing writes
  // nothing, so that runs in several databases at once do not collide.
  if (!existing.safe) await client.query(`ALTER ROLE ${ident(role.name)} ${SAFE_ROLE_ATTRIBUTES}`);
  if (matchesVerifier(role.password, existing.rolpassword)) {
    return { created: false, passwordSet: false };
  }
  await client.query(
    `ALTER ROLE ${ident(role.name)} PASSWORD ${literal(scramVerifier(role.password))}`,
  );
  return { created: false, passwordSet: true };
}

/** Takes the role out of every role it is a member of, so that it holds no rights but its own. */
async function revokeMemberships(client: pg.Client, role: string): Promise<number> {
  const { rows } = await client.query<{ granted: string; grantor: string }>(
    `SELECT g.rolname AS granted, gr.rolname AS grantor
       FROM pg_auth_members m
       JOIN pg_roles g ON g.oid = m.roleid
       JOIN pg_roles gr ON gr.oid = m.grantor
       JOIN pg_roles r ON r.oid = m.member
      WHERE r.rolname = $1`,
    [role],
  );
  for (const { granted, grantor } of rows) {
    await client.query(`REVOKE ${ident(granted)} FROM ${ident(role)} GRANTED BY ${ident(grantor)}`);
  }
  return rows.length;
}

/**
 * Creates or repairs roles on the server of `client`, a superuser's
 * connection, inside the caller's transaction. Touches no database object.
 */
export async function prepareRoles(
  client: pg.Client,
  roles: readonly DatabaseRole[],
): Promise<Pick<DatabaseRolesResult, 'created' | 'passwordsSet' | 'membershipsRevoked'>> {
  const created: string[] = [];
  const passwordsSet: string[] = [];
  let membershipsRevoked = 0;
  for (const role of roles) {
    const outcome = await ensureRole(client, role);
    if (outcome.created) created.push(role.name);
    if (outcome.passwordSet) passwordsSet.push(role.name);
    membershipsRevoked += await revokeMemberships(client, role.name);
  }
  return { created, passwordsSet, membershipsRevoked };
}

/** Objects of the schema that the owner does not own yet, as ALTER … OWNER statements. */
const FOREIGN_OWNED = `
  WITH owner AS (SELECT oid FROM pg_roles WHERE rolname = $1),
  schema AS (SELECT oid FROM pg_namespace WHERE nspname = $2),
  extension_member AS (SELECT objid FROM pg_depend WHERE deptype = 'e')
  SELECT kind, name FROM (
    SELECT 1 AS step,
           CASE c.relkind WHEN 'r' THEN 'TABLE' WHEN 'p' THEN 'TABLE' WHEN 'v' THEN 'VIEW'
                          WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE'
                          ELSE 'SEQUENCE' END AS kind,
           format('%I.%I', $2::text, c.relname) AS name
      FROM pg_class c
     WHERE c.relnamespace = (SELECT oid FROM schema)
       AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
       AND c.relowner <> (SELECT oid FROM owner)
       AND c.oid NOT IN (SELECT objid FROM extension_member)
       -- A sequence that belongs to a column follows its table.
       AND NOT (c.relkind = 'S' AND EXISTS (
             SELECT 1 FROM pg_depend d
              WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
                AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')))
    UNION ALL
    SELECT 2,
           CASE p.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END,
           format('%I.%I(%s)', $2::text, p.proname, pg_get_function_identity_arguments(p.oid))
      FROM pg_proc p
     WHERE p.pronamespace = (SELECT oid FROM schema)
       AND p.proowner <> (SELECT oid FROM owner)
       AND p.oid NOT IN (SELECT objid FROM extension_member)
    UNION ALL
    SELECT 3,
           CASE t.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END,
           format('%I.%I', $2::text, t.typname)
      FROM pg_type t
     WHERE t.typnamespace = (SELECT oid FROM schema)
       AND t.typowner <> (SELECT oid FROM owner)
       AND t.oid NOT IN (SELECT objid FROM extension_member)
       -- Enums, domains, ranges and composite types of their own; array, multirange
       -- and row types follow the type or table they belong to.
       AND (t.typtype IN ('e', 'd', 'r')
            OR (t.typtype = 'c' AND (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c'))
  ) AS objects
  ORDER BY step, name`;

async function handToOwner(client: pg.Client, owner: string): Promise<number> {
  const { rows } = await client.query<{ kind: string; name: string }>(FOREIGN_OWNED, [
    owner,
    SCHEMA,
  ]);
  for (const { kind, name } of rows) {
    await client.query(`ALTER ${kind} ${name} OWNER TO ${ident(owner)}`);
  }
  const left = await client.query(FOREIGN_OWNED, [owner, SCHEMA]);
  if (left.rowCount !== 0) {
    throw new DatabaseRolesError(`${left.rowCount} objects still belong to another role`);
  }
  return rows.length;
}

async function grant(client: pg.Client, database: string, owner: string, app: string) {
  const db = ident(database);
  const schema = ident(SCHEMA);
  const o = ident(owner);
  const a = ident(app);
  const statements = [
    // Only the two roles (and superusers) may connect; nobody else gets temporary tables.
    `REVOKE ALL ON DATABASE ${db} FROM PUBLIC`,
    `GRANT CONNECT, TEMPORARY ON DATABASE ${db} TO ${o}`,
    `REVOKE ALL ON DATABASE ${db} FROM ${a}`,
    `GRANT CONNECT ON DATABASE ${db} TO ${a}`,
    `ALTER SCHEMA ${schema} OWNER TO ${o}`,
    `REVOKE ALL ON SCHEMA ${schema} FROM PUBLIC`,
    `REVOKE ALL ON SCHEMA ${schema} FROM ${a}`,
    `GRANT USAGE ON SCHEMA ${schema} TO ${a}`,
    // Rows, not tables: no TRUNCATE (it skips row triggers), no REFERENCES, no TRIGGER.
    `REVOKE ALL ON ALL TABLES IN SCHEMA ${schema} FROM ${a}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${a}`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${schema} FROM ${a}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${a}`,
    `GRANT EXECUTE ON ALL ROUTINES IN SCHEMA ${schema} TO ${a}`,
    // Tables, sequences and functions of later migrations get the same rights.
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA ${schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${a}`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA ${schema} GRANT USAGE, SELECT ON SEQUENCES TO ${a}`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA ${schema} GRANT EXECUTE ON ROUTINES TO ${a}`,
  ];
  for (const statement of statements) await client.query(statement);
  const migrations = await client.query('SELECT to_regclass($1) IS NOT NULL AS present', [
    `${SCHEMA}.${MIGRATIONS_TABLE}`,
  ]);
  if (migrations.rows[0]?.present === true) {
    await client.query(`REVOKE ALL ON TABLE ${schema}.${ident(MIGRATIONS_TABLE)} FROM ${a}`);
  }
}

/** Creates or repairs both roles and their rights in the database of `config`. */
export async function setupDatabaseRoles(
  config: DatabaseRolesConfig,
): Promise<DatabaseRolesResult> {
  const client = new pg.Client({ connectionString: config.adminUrl });
  await client.connect();
  try {
    const me = await client.query<{ superuser: boolean; database: string }>(
      'SELECT rolsuper AS superuser, current_database() AS database FROM pg_roles WHERE rolname = current_user',
    );
    const { superuser, database } = me.rows[0] ?? { superuser: false, database: '' };
    if (!superuser) throw new DatabaseRolesError('DATABASE_ADMIN_URL must name a superuser');
    if (database !== config.database) {
      throw new DatabaseRolesError('DATABASE_ADMIN_URL is connected to another database');
    }
    await client.query('BEGIN');
    try {
      // Two deploys at the same time wait for each other.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('aera_database_roles'))");
      const { created, passwordsSet, membershipsRevoked } = await prepareRoles(client, [
        config.owner,
        config.app,
      ]);
      const ownersChanged = await handToOwner(client, config.owner.name);
      await grant(client, config.database, config.owner.name, config.app.name);
      await client.query('COMMIT');
      return { created, passwordsSet, membershipsRevoked, ownersChanged };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    await client.end();
  }
}
