#!/usr/bin/env bash
# Tests for tools/backup/pitr-check.sh.
#
#   DATABASE_URL=postgresql://… tools/backup/test-pitr-check.sh
#
# DATABASE_URL opens a migrated database on a server where its role is a
# superuser (the local or CI database). The test takes the schema and the
# recorded migrations from it, never its rows, and works only in databases it
# creates next to it and drops at the end:
#   source   a migrated database with a creator and three bookings;
#   snapshot a file copy of the source (CREATE DATABASE … TEMPLATE), taken at
#            the target time: what a point-in-time restore gives;
# after the target the source gets one more booking and one audit entry. Each
# case then checks a copy of the snapshot, changed where the case says so.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is not set}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
check="$here/pitr-check.sh"

base="${DATABASE_URL%%\?*}"
query="${DATABASE_URL:${#base}}"
template_db="${base##*/}"
[[ $template_db =~ ^[A-Za-z0-9_]+$ ]] || {
  echo "the database name in DATABASE_URL is not a plain name" >&2
  exit 2
}
prefix="pitr_test_$(date -u +%H%M%S)_$$"
url_of() { echo "${base%/*}/$1${query}"; }
psql_on() {
  local db="$1"
  shift
  psql "$(url_of "$db")" -X -A -t -q -v ON_ERROR_STOP=1 "$@"
}

work="$(mktemp -d)"
chmod 700 "$work"
created=()
cleanup() {
  local status=$? db
  for db in "${created[@]}"; do
    psql_on "$template_db" -c "DROP DATABASE IF EXISTS \"$db\" WITH (FORCE)" || true
  done
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

new_db() {
  local db="$1" template="${2:-template0}"
  created+=("$db")
  psql_on "$template_db" -c "CREATE DATABASE \"$db\" TEMPLATE \"$template\""
}

[[ $(psql_on "$template_db" -c "SELECT rolsuper FROM pg_roles WHERE rolname = current_user") == t ]] || {
  echo "the role in DATABASE_URL is not a superuser" >&2
  exit 2
}

# ── Source: schema, migrations, a creator and three bookings ────────────

source_db="${prefix}_source"
new_db "$source_db"
pg_dump "$DATABASE_URL" --schema-only --format=custom --file="$work/schema.pgc"
pg_dump "$DATABASE_URL" --data-only --table=_prisma_migrations --format=custom --file="$work/migrations.pgc"
pg_restore --dbname="$(url_of "$source_db")" --no-owner --single-transaction --exit-on-error "$work/schema.pgc"
pg_restore --dbname="$(url_of "$source_db")" --no-owner --single-transaction --exit-on-error "$work/migrations.pgc"

booking_sql() {
  # One payment of $1 minor units in CHF: processor balance against the
  # creator's share and the platform fee.
  cat << SQL
BEGIN;
WITH t AS (
  INSERT INTO ledger_transactions (id, creator_id, kind, idempotency_key, occurred_at)
  VALUES (gen_random_uuid(), (SELECT id FROM creators WHERE slug = 'pitr-test'), 'payment',
          'pitr-test-' || gen_random_uuid(), now())
  RETURNING id, creator_id
)
INSERT INTO ledger_entries (id, transaction_id, creator_id, line, account, amount, currency)
SELECT gen_random_uuid(), t.id, t.creator_id, e.line, e.account::ledger_account, e.amount, 'CHF'
FROM t, (VALUES (1, 'processor_balance', $1), (2, 'creator_payable', -($1 - 100)),
                (3, 'platform_fee', -100)) AS e (line, account, amount);
COMMIT;
SQL
}

psql_on "$source_db" << 'SQL'
INSERT INTO users (id, email, updated_at) VALUES (gen_random_uuid(), 'pitr-test@example.org', now());
INSERT INTO creators (id, slug, updated_at) VALUES (gen_random_uuid(), 'pitr-test', now());
SQL
for amount in 500 1200 2500; do booking_sql "$amount" | psql_on "$source_db"; done

# ── Snapshot at the target, then more on the source ─────────────────────

snapshot_db="${prefix}_snapshot"
new_db "$snapshot_db" "$source_db"
target="$(psql_on "$source_db" -c "SET TIME ZONE 'UTC'; SELECT to_char(now(), 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")"
psql_on "$source_db" -c "SELECT pg_sleep(1.1)" > /dev/null
booking_sql 4000 | psql_on "$source_db"
psql_on "$source_db" << 'SQL'
INSERT INTO audit_log (id, actor_service, action, target_type, target_id, reason)
VALUES (gen_random_uuid(), 'pitr-test', 'test.after_target', 'creator',
        (SELECT id FROM creators WHERE slug = 'pitr-test')::text, 'after the target');
SQL

# ── Cases ───────────────────────────────────────────────────────────────

passed=0
failures=0
case_number=0

# run_case <name> <expected exit> <expected text> [margin] [sql that changes the copy]
run_case() {
  local name="$1" expect_status="$2" expect_text="$3" margin="${4:-0}" change="${5:-}"
  case_number=$((case_number + 1))
  local copy_db="${prefix}_case${case_number}" status=0
  new_db "$copy_db" "$snapshot_db"
  if [[ -n $change ]]; then
    psql_on "$copy_db" <<< "$change"
  fi
  SOURCE_DATABASE_URL="$(url_of "$source_db")" RESTORED_DATABASE_URL="$(url_of "$copy_db")" \
    RESTORE_TARGET_TIME="${TARGET_OVERRIDE:-$target}" PITR_CHECK_MARGIN_MINUTES="$margin" \
    "$check" > "$work/out" 2>&1 || status=$?
  if [[ $status == "$expect_status" ]] && grep -qF -- "$expect_text" "$work/out"; then
    passed=$((passed + 1))
    echo "ok   $name"
  else
    failures=$((failures + 1))
    echo "FAIL $name (exit $status, expected $expect_status and «$expect_text»)"
    sed 's/^/       /' "$work/out"
  fi
  psql_on "$template_db" -c "DROP DATABASE \"$copy_db\" WITH (FORCE)"
}

# Changes to the copy go around the guards the way only a broken restore or
# a superuser could: with triggers off for the session.
bypass="SET session_replication_role = replica;"

run_case "a faithful copy passes (no margin)" 0 "Point-in-time restore check passed."
run_case "a faithful copy passes (margin of 15 minutes)" 0 \
  "ledger_entries: 0 rows before the cutoff equal, 9 newer equal in the source; the source has 3 more after the target" 15
run_case "the report names the rows the source got after the target" 0 \
  "audit_log: 0 rows before the cutoff equal, 0 newer equal in the source; the source has 1 more after the target; newest none"
run_case "a lost booking fails" 1 "ledger_transactions: WRONG: rows before the cutoff differ (copy 2, source 3)" 0 \
  "$bypass DELETE FROM ledger_entries WHERE transaction_id = (SELECT id FROM ledger_transactions ORDER BY id LIMIT 1);
   DELETE FROM ledger_transactions WHERE id = (SELECT id FROM ledger_transactions ORDER BY id LIMIT 1);"
run_case "a changed entry fails, newer rows too" 1 "ledger_entries: WRONG: 2 of 9 newer rows of the copy are not in the source as they are" 15 \
  "$bypass UPDATE ledger_entries SET amount = amount + 1 WHERE line = 1 AND amount = 500;
   UPDATE ledger_entries SET amount = amount - 1 WHERE line = 2 AND amount = -400;"
run_case "an unbalanced booking fails" 1 "ledger:     WRONG: 1 booking currencies do not add up to zero" 0 \
  "$bypass UPDATE ledger_entries SET amount = amount + 1 WHERE line = 1 AND amount = 500;"
run_case "a row stamped after the target fails" 1 "1 rows are stamped after the target" 0 \
  "$bypass INSERT INTO audit_log (id, actor_service, action, target_type, target_id, reason, occurred_at)
   VALUES (gen_random_uuid(), 'pitr-test', 'test.late', 'creator', 'x', 'late', now() + interval '1 hour');"
run_case "a copy that accepts changes to the ledger fails" 1 "guards:     WRONG: ledger_entries accepted UPDATE" 0 \
  "ALTER TABLE ledger_entries DISABLE TRIGGER ledger_entries_append_only;"
run_case "a copy one migration behind passes without the schema" 0 "the source has 1 more, applied after the target" 0 \
  "DELETE FROM _prisma_migrations WHERE migration_name = (SELECT max(migration_name) FROM _prisma_migrations);"
run_case "an unfinished migration fails" 1 "migrations: WRONG: 1 of" 0 \
  "UPDATE _prisma_migrations SET finished_at = NULL WHERE migration_name = (SELECT max(migration_name) FROM _prisma_migrations);"
TARGET_OVERRIDE="2999-01-01T00:00:00Z" run_case "a target in the future is refused" 2 "RESTORE_TARGET_TIME lies in the future"
TARGET_OVERRIDE="yesterday-ish" run_case "a target that is no time is refused" 2 "RESTORE_TARGET_TIME is not a time"

# The same database twice is refused before anything is compared.
status=0
SOURCE_DATABASE_URL="$(url_of "$source_db")" RESTORED_DATABASE_URL="$(url_of "$source_db")" \
  RESTORE_TARGET_TIME="$target" "$check" > "$work/out" 2>&1 || status=$?
if [[ $status == 2 ]] && grep -qF "both connection strings open the same database" "$work/out"; then
  passed=$((passed + 1))
  echo "ok   the same database twice is refused"
else
  failures=$((failures + 1))
  echo "FAIL the same database twice is refused (exit $status)"
  sed 's/^/       /' "$work/out"
fi

echo "$passed passed, $failures failed"
((failures == 0))
