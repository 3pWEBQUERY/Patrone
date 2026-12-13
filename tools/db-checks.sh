# shellcheck shell=bash disable=SC2034  # sourced: the names are used by the scripts below
# Shared SQL and checks for the restore tools:
#   tools/restore-drill.sh                  dump, restore next to the source, compare
#   tools/backup/pitr-check.sh              compare a point-in-time restore with its source
#   tools/backup/offsite-restore-check.sh   restore an encrypted off-site dump and check it
#
# Sourced, not run. Everything here prints names and numbers only: no
# connection string and no row of data.

# Row text depends on these settings; both sides of a comparison read with the
# same ones.
CHECK_SETTINGS="SET TIME ZONE 'UTC'; SET datestyle = 'ISO, YMD'; SET intervalstyle = 'postgres';
SET extra_float_digits = 3; SET bytea_output = 'hex';"

# One line per table: name|rows|checksum of all rows (order does not matter).
CHECK_TABLES_SQL="$(
  cat << 'SQL'
SELECT format(
  'SELECT %L || ''|'' || count(*) || ''|'' || coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''-'') FROM %I.%I t',
  n.nspname || '.' || c.relname, n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
ORDER BY n.nspname, c.relname
\gexec
SQL
)"

# One line per trigger, constraint, index and function of the schema:
# kind|name|checksum without parentheses|checksum of the definition.
# The database keeps expressions as trees and writes them out with
# parentheses; pg_restore parses that text anew, which can flatten a nesting
# (BETWEEN is stored as a nested AND). The rule is the same, the text is not,
# so a dump and its restore are compared without parentheses and a difference
# in parentheses alone is reported by name, not failed. Such a difference
# could in principle also move an AND against an OR: the names are printed so
# that those definitions can be looked at. A point-in-time restore copies the
# files, not the text, and is compared with the parentheses.
CHECK_SCHEMA_SQL="$(
  cat << 'SQL'
SELECT kind || '|' || name || '|' || md5(translate(def, '()', '')) || '|' || md5(def) FROM (
  SELECT 'trigger', n.nspname || '.' || c.relname || '.' || t.tgname,
         t.tgenabled::text || ' ' || pg_get_triggerdef(t.oid)
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT t.tgisinternal AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
  UNION ALL
  SELECT 'constraint', con.conrelid::regclass::text || '.' || con.conname, pg_get_constraintdef(con.oid)
  FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
  WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
  UNION ALL
  SELECT 'index', schemaname || '.' || indexname, indexdef
  FROM pg_indexes WHERE schemaname <> 'information_schema' AND schemaname NOT LIKE 'pg\_%'
  UNION ALL
  SELECT 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         pg_get_functiondef(p.oid)
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p') AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
) objects (kind, name, def)
ORDER BY 1;
SQL
)"

# The migrations a database records, one line each: name|checksum.
CHECK_MIGRATIONS_SQL="SELECT migration_name || '|' || checksum FROM _prisma_migrations ORDER BY migration_name;"

# applied|unfinished or rolled back|latest name.
CHECK_MIGRATION_STATE_SQL="SELECT count(*) || '|' ||
  count(*) FILTER (WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) || '|' ||
  coalesce(max(migration_name), '-') FROM _prisma_migrations;"

# bookings|entries|booking currencies that do not add up to zero|bookings
# with fewer than two entries.
CHECK_LEDGER_SQL="SELECT
  (SELECT count(*) FROM ledger_transactions) || '|' ||
  (SELECT count(*) FROM ledger_entries) || '|' ||
  (SELECT count(*) FROM (SELECT 1 FROM ledger_entries GROUP BY transaction_id, currency
                         HAVING sum(amount) <> 0) unbalanced) || '|' ||
  (SELECT count(*) FROM ledger_transactions t
    WHERE (SELECT count(*) FROM ledger_entries e WHERE e.transaction_id = t.id) < 2);"

# The database must refuse to change the ledger (append only, code AE001).
# Nothing is changed either way: a refused statement changes nothing, and an
# accepted one raises the error that rolls the block back. On failure the
# error text names the statement that was accepted.
CHECK_GUARDS_SQL="$(
  cat << 'SQL'
DO $$
BEGIN
  BEGIN
    TRUNCATE ledger_entries;
    RAISE EXCEPTION 'ledger_entries accepted TRUNCATE' USING ERRCODE = 'P0001';
  EXCEPTION WHEN SQLSTATE 'AE001' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM ledger_entries) THEN
    BEGIN
      UPDATE ledger_entries SET amount = amount WHERE id = (SELECT id FROM ledger_entries LIMIT 1);
      RAISE EXCEPTION 'ledger_entries accepted UPDATE' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'AE001' THEN NULL;
    END;
    BEGIN
      DELETE FROM ledger_entries WHERE id = (SELECT id FROM ledger_entries LIMIT 1);
      RAISE EXCEPTION 'ledger_entries accepted DELETE' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'AE001' THEN NULL;
    END;
  END IF;
END
$$;
SQL
)"

# The tables that are only ever appended to, each as table:key:stamp. The
# database sets the stamp itself with now() on insert, so it is the start of
# the inserting transaction and never later than its commit.
CHECK_APPEND_ONLY_TABLES=(
  ledger_transactions:id:created_at
  ledger_entries:id:created_at
  audit_log:id:occurred_at
  moderation_actions:id:created_at
  payout_reviews:creator_id:created_at
)

# check_ledger <psql function> — prints the ledger line and
# returns 1 if the ledger is wrong.
check_ledger() {
  local run="$1" bookings entries unbalanced short
  IFS='|' read -r bookings entries unbalanced short < <("$run" -c "$CHECK_LEDGER_SQL")
  [[ $bookings =~ ^[0-9]+$ && $entries =~ ^[0-9]+$ && $unbalanced =~ ^[0-9]+$ && $short =~ ^[0-9]+$ ]] || {
    echo "  ledger:     WRONG: the ledger could not be read"
    return 1
  }
  if ((unbalanced == 0 && short == 0)); then
    echo "  ledger:     $bookings bookings, $entries entries; every booking has two entries or more and adds up to zero per currency"
  else
    echo "  ledger:     WRONG: $unbalanced booking currencies do not add up to zero, $short bookings have fewer than two entries"
    return 1
  fi
}

# check_guards <psql function> <file for the error text> — prints the guard
# line and returns 1 if the database accepted a change to the ledger.
check_guards() {
  local run="$1" errors="$2"
  if "$run" -c "$CHECK_GUARDS_SQL" > /dev/null 2> "$errors"; then
    echo "  guards:     the copy refuses to change or empty the ledger (AE001)"
  else
    echo "  guards:     WRONG: $(grep -o 'ledger_entries accepted [A-Z]*' "$errors" || echo 'the check did not run')"
    return 1
  fi
}
