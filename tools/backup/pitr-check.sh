#!/usr/bin/env bash
# Point-in-time restore check (PRD section 12: a restore is tried once a quarter).
#
#   SOURCE_DATABASE_URL=postgresql://… RESTORED_DATABASE_URL=postgresql://… \
#     RESTORE_TARGET_TIME=2026-12-13T23:00:00Z tools/backup/pitr-check.sh
#
# Compares a database restored to a point in time (on Railway: a new service
# that rebuilt the database from the archive of the source) with the source,
# which has moved on since:
#   - the copy is a different server, out of recovery, of the same major
#     version;
#   - its migrations are the source's or an earlier part of them, all
#     finished; with the same migrations, it has the same triggers,
#     constraints, indexes and functions, written exactly alike (a restore of
#     the files does not parse anything anew);
#   - its ledger: every booking has two entries or more and adds up to zero
#     per currency;
#   - the tables that are only ever appended to (ledger, audit log, moderation
#     actions, payout reviews) agree with the source up to the target: every
#     row stamped more than PITR_CHECK_MARGIN_MINUTES (default 15) before the
#     target is in both and unchanged, every newer row of the copy is in the
#     source and unchanged, and no row of the copy is stamped after the
#     target. The margin covers transactions that started before the target
#     and committed after it;
#   - the copy still refuses to change the ledger (AE001).
#
# Nothing is changed in either database: the source is read in read-only
# sessions, the copy too except for the guard check, which changes nothing.
# It needs bash 4 or newer and psql, and on both databases a role that may
# read every table, the migrations included (the owner of the schema). It
# prints names, counts and times only: no connection string, no row of data.
set -euo pipefail

die() {
  echo "pitr check: $*" >&2
  exit 2
}

((BASH_VERSINFO[0] >= 4)) || die "needs bash 4 or newer"
: "${SOURCE_DATABASE_URL:?SOURCE_DATABASE_URL is not set}"
: "${RESTORED_DATABASE_URL:?RESTORED_DATABASE_URL is not set}"
: "${RESTORE_TARGET_TIME:?RESTORE_TARGET_TIME is not set}"
margin="${PITR_CHECK_MARGIN_MINUTES:-15}"
[[ $margin =~ ^[0-9]{1,4}$ ]] || die "PITR_CHECK_MARGIN_MINUTES is not a whole number of minutes"
command -v psql > /dev/null || die "psql is not installed"
# Keys are compared as text in this order on both sides.
export LC_ALL=C

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tools/db-checks.sh
. "$repo_root/tools/db-checks.sh"

work="$(mktemp -d)"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

readonly_session="-c default_transaction_read_only=on"
psql_source() { PGOPTIONS="$readonly_session" psql "$SOURCE_DATABASE_URL" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }
psql_copy() { PGOPTIONS="$readonly_session" psql "$RESTORED_DATABASE_URL" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }
psql_copy_writable() { psql "$RESTORED_DATABASE_URL" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }
lines() { echo $(($(wc -l < "$1"))); }

failed=0

# ── The two servers ─────────────────────────────────────────────────────

# The identity is server, start time and database: on one server (as in the
# tests) the copy is another database.
server_sql="SELECT current_setting('server_version_num')::int / 10000 || '|' || pg_is_in_recovery() || '|' ||
  coalesce(host(inet_server_addr()), 'local') || ':' || coalesce(inet_server_port(), 0) || '@' ||
  pg_postmaster_start_time() || '/' || current_database() || '|' || current_database() || '|' ||
  pg_size_pretty(pg_database_size(current_database()));"
IFS='|' read -r source_major _ source_server source_db source_size < <(psql_source -c "$server_sql") ||
  die "the source does not answer"
IFS='|' read -r copy_major copy_recovery copy_server copy_db copy_size < <(psql_copy -c "$server_sql") ||
  die "the copy does not answer"
[[ $source_server != "$copy_server" ]] || die "both connection strings open the same database"

# The target as the source reads it, and the cutoff before which every row
# must be in both.
IFS='|' read -r target cutoff target_past < <(psql_source -v t="$RESTORE_TARGET_TIME" -v m="$margin" << 'SQL'
SET TIME ZONE 'UTC';
SELECT to_char(:'t'::timestamptz, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') || '|' ||
       to_char(:'t'::timestamptz - make_interval(mins => :m), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') || '|' ||
       (:'t'::timestamptz < now());
SQL
) || die "RESTORE_TARGET_TIME is not a time (use RFC 3339, e.g. 2026-12-13T23:00:00Z)"
[[ $target_past == true ]] || die "RESTORE_TARGET_TIME lies in the future"

echo "Point-in-time restore check: copy $copy_db against source $source_db"
echo "  target:     $target (rows stamped before $cutoff must be in both)"

if [[ $copy_recovery != false ]]; then
  failed=1
  echo "  server:     WRONG: the copy is still in recovery"
elif [[ $copy_major != "$source_major" ]]; then
  failed=1
  echo "  server:     WRONG: Postgres $copy_major in the copy, $source_major in the source"
else
  echo "  server:     Postgres $copy_major, out of recovery; copy $copy_size, source $source_size"
fi

# ── Migrations and schema ───────────────────────────────────────────────

psql_source -c "$CHECK_MIGRATIONS_SQL" > "$work/source-migrations"
psql_copy -c "$CHECK_MIGRATIONS_SQL" > "$work/copy-migrations"
IFS='|' read -r applied unfinished latest < <(psql_copy -c "$CHECK_MIGRATION_STATE_SQL")
copy_count="$(lines "$work/copy-migrations")"
source_count="$(lines "$work/source-migrations")"
same_migrations=0
if ((unfinished > 0)); then
  failed=1
  echo "  migrations: WRONG: $unfinished of $applied in the copy are unfinished or rolled back"
elif ! head -n "$copy_count" "$work/source-migrations" | cmp -s - "$work/copy-migrations"; then
  failed=1
  echo "  migrations: WRONG: the copy's migrations are not the first $copy_count of the source's"
elif ((copy_count == source_count)); then
  same_migrations=1
  echo "  migrations: $applied applied and finished, latest $latest; the same as the source"
else
  echo "  migrations: $applied applied and finished, latest $latest; the source has $((source_count - copy_count)) more, applied after the target"
fi

if ((same_migrations)); then
  psql_source -c "$CHECK_SETTINGS" -c "$CHECK_SCHEMA_SQL" | cut -d'|' -f1,2,4 > "$work/source-schema"
  psql_copy -c "$CHECK_SETTINGS" -c "$CHECK_SCHEMA_SQL" | cut -d'|' -f1,2,4 > "$work/copy-schema"
  if cmp -s "$work/source-schema" "$work/copy-schema"; then
    echo "  schema:     $(lines "$work/copy-schema") triggers, constraints, indexes and functions; all written exactly alike"
  else
    failed=1
    echo "  schema:     DIFFERENT (kind and name: < source, > copy)"
    diff "$work/source-schema" "$work/copy-schema" | grep '^[<>]' | cut -d'|' -f1-2 |
      sed 's/^/                /' || true
  fi
else
  echo "  schema:     not compared: the migrations differ"
fi

# ── Ledger ──────────────────────────────────────────────────────────────

check_ledger psql_copy || failed=1

# ── Tables that are only appended to ────────────────────────────────────

for spec in "${CHECK_APPEND_ONLY_TABLES[@]}"; do
  IFS=':' read -r table key stamp <<< "$spec"
  [[ $table =~ ^[a-z_]+$ && $key =~ ^[a-z_]+$ && $stamp =~ ^[a-z_]+$ ]] || die "bad table entry $spec"
  label="$table:"

  # The copy's columns, quoted by the database: a later migration on the
  # source may have added one.
  cols="$(psql_copy -v tbl="$table" << 'SQL'
SELECT coalesce(string_agg(format('t.%I', attname), ', ' ORDER BY attnum), '')
FROM pg_attribute WHERE attrelid = to_regclass(:'tbl') AND attnum > 0 AND NOT attisdropped;
SQL
  )"
  if [[ -z $cols ]]; then
    echo "  $label not in the copy (created by a later migration)"
    continue
  fi
  row="md5(ROW($cols)::text)"

  before_sql="$CHECK_SETTINGS
SELECT count(*) || '|' || coalesce(md5(string_agg($row, '' ORDER BY t.$key)), '-')
FROM $table t WHERE t.$stamp < :'cutoff'::timestamptz;"
  source_before="$(psql_source -v cutoff="$cutoff" <<< "$before_sql")"
  copy_before="$(psql_copy -v cutoff="$cutoff" <<< "$before_sql")"

  psql_copy -v cutoff="$cutoff" > "$work/copy-late" << SQL
$CHECK_SETTINGS
SELECT t.$key || '|' || $row FROM $table t WHERE t.$stamp >= :'cutoff'::timestamptz ORDER BY t.$key;
SQL
  late="$(lines "$work/copy-late")"
  : > "$work/source-late"
  if ((late > 0)); then
    keys="$(cut -d'|' -f1 "$work/copy-late" | paste -sd, -)"
    [[ $keys =~ ^[0-9a-f-]+(,[0-9a-f-]+)*$ ]] || die "unexpected key in $table"
    psql_source -v keys="{$keys}" > "$work/source-late" << SQL
$CHECK_SETTINGS
SELECT t.$key || '|' || $row FROM $table t WHERE t.$key = ANY(:'keys'::uuid[]) ORDER BY t.$key;
SQL
  fi

  after="$(psql_copy -v target="$target" <<< "SELECT count(*) FROM $table t WHERE t.$stamp > :'target'::timestamptz;")"
  newest="$(psql_copy <<< "SET TIME ZONE 'UTC'; SELECT coalesce(to_char(max(t.$stamp), 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), 'none') FROM $table t;")"
  # For the report: rows the source got after the target, and rows stamped
  # before it that the copy lacks because their transaction committed later.
  IFS='|' read -r source_after in_flight < <(psql_source -v cutoff="$cutoff" -v target="$target" << SQL
SELECT count(*) FILTER (WHERE t.$stamp > :'target'::timestamptz) || '|' ||
       count(*) FILTER (WHERE t.$stamp >= :'cutoff'::timestamptz AND t.$stamp <= :'target'::timestamptz)
FROM $table t;
SQL
  )
  in_flight=$((in_flight - late))

  problems=()
  [[ $source_before == "$copy_before" ]] ||
    problems+=("rows before the cutoff differ (copy ${copy_before%%|*}, source ${source_before%%|*})")
  cmp -s "$work/copy-late" "$work/source-late" ||
    problems+=("$(comm -23 "$work/copy-late" "$work/source-late" | wc -l | tr -d ' ') of $late newer rows of the copy are not in the source as they are")
  ((after == 0)) || problems+=("$after rows are stamped after the target")
  if ((${#problems[@]} > 0)); then
    failed=1
    joined="$(printf '%s; ' "${problems[@]}")"
    echo "  $label WRONG: ${joined%; }"
  else
    note="the source has $source_after more after the target"
    ((in_flight > 0)) && note="$note and $in_flight that committed after it"
    echo "  $label ${copy_before%%|*} rows before the cutoff equal, $late newer equal in the source; $note; newest $newest"
  fi
done

# ── Guards ──────────────────────────────────────────────────────────────

check_guards psql_copy_writable "$work/guard-error" || failed=1

if ((failed)); then
  echo "Point-in-time restore check FAILED."
  exit 1
fi
echo "Point-in-time restore check passed."
