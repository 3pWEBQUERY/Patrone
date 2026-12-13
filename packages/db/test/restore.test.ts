import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { useDatabase } from './helpers.js';

/**
 * A backup made with pg_dump must restore (PRD section 12, quarterly restore
 * drill in tools/restore-drill.sh). pg_restore runs with an empty
 * search_path and checks CHECK constraints while it copies the rows in,
 * before any trigger exists. A function that a constraint, a default, an
 * index or a domain uses, or that such a function calls, must therefore not
 * look names up when it runs: it has a SQL-standard body (bound when it is
 * created) or a fixed search_path.
 */

const ctx = useDatabase();

/** Functions reached from constraints, defaults, indexes and domains. */
const REACHED_FUNCTIONS = `
  WITH RECURSIVE reached(fn) AS (
    SELECT d.refobjid FROM pg_depend d
    WHERE d.refclassid = 'pg_proc'::regclass
      AND d.classid IN ('pg_constraint'::regclass, 'pg_attrdef'::regclass,
                        'pg_class'::regclass, 'pg_type'::regclass)
    UNION
    SELECT d.refobjid FROM pg_depend d JOIN reached r ON d.objid = r.fn
    WHERE d.classid = 'pg_proc'::regclass AND d.refclassid = 'pg_proc'::regclass
  )
  SELECT p.proname AS name,
         (p.prosqlbody IS NOT NULL
          OR EXISTS (SELECT 1 FROM unnest(p.proconfig) AS c WHERE c LIKE 'search_path=%')) AS bound
  FROM reached r
  JOIN pg_proc p ON p.oid = r.fn
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  ORDER BY p.proname`;

async function withClient<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: ctx.url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

describe('restore from a backup', () => {
  it('binds every function that constraints, defaults, indexes and domains use', async () => {
    const { rows } = await withClient((client) =>
      client.query<{ name: string; bound: boolean }>(REACHED_FUNCTIONS),
    );
    // The constraints on texts and lists use these three; the check is not empty.
    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['aera_clean_text', 'aera_message_text', 'aera_valid_lines']),
    );
    expect(rows.filter((row) => !row.bound).map((row) => row.name)).toEqual([]);
  });

  it('would notice a function that looks a name up when it runs', async () => {
    const unbound = await withClient(async (client) => {
      await client.query('BEGIN');
      try {
        await client.query(`
          CREATE FUNCTION "probe_inner"(value text) RETURNS boolean LANGUAGE sql IMMUTABLE
            RETURN char_length(value) > 0;
          CREATE FUNCTION "probe_outer"(value text) RETURNS boolean LANGUAGE sql IMMUTABLE
            AS $$ SELECT "probe_inner"(value) $$;
          CREATE FUNCTION "probe_called"(value text) RETURNS boolean LANGUAGE sql IMMUTABLE
            AS $$ SELECT char_length(value) > 0 $$;
          CREATE FUNCTION "probe_caller"(value text) RETURNS boolean LANGUAGE sql IMMUTABLE
            RETURN "probe_called"(value);
          CREATE TABLE "probe" (
            "a" text CHECK ("probe_outer"("a")),
            "b" text CHECK ("probe_caller"("b"))
          );`);
        const { rows } = await client.query<{ name: string; bound: boolean }>(REACHED_FUNCTIONS);
        return rows.filter((row) => !row.bound).map((row) => row.name);
      } finally {
        await client.query('ROLLBACK');
      }
    });
    // Direct use with a string body, and a string body reached through a bound caller.
    expect(unbound).toEqual(['probe_called', 'probe_outer']);
  });

  it('checks texts and lists with an empty search_path, as pg_restore does', async () => {
    const { rows } = await withClient(async (client) => {
      await client.query(`SET search_path TO ''`);
      return client.query<Record<string, boolean>>(`
        SELECT public.aera_message_text('Hallo') AS message_ok,
               public.aera_message_text('a') AS message_short,
               public.aera_message_text(E'a\\u0001b') AS message_control,
               public.aera_clean_text(E'a\\nb', 10, false) AS text_lines,
               public.aera_clean_text(E'a\\nb', 10, true) AS text_one_line,
               public.aera_clean_text(' a', 10, false) AS text_space,
               public.aera_valid_lines(ARRAY['eins', 'zwei'], 8, 600) AS lines_ok,
               public.aera_valid_lines(ARRAY['eins', ' zwei'], 8, 600) AS lines_space,
               public.aera_valid_lines(ARRAY['a', 'b', 'c'], 2, 600) AS lines_many`);
    });
    expect(rows[0]).toEqual({
      message_ok: true,
      message_short: false,
      message_control: false,
      text_lines: true,
      text_one_line: false,
      text_space: false,
      lines_ok: true,
      lines_space: false,
      lines_many: false,
    });
  });
});
