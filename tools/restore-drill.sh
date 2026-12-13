#!/usr/bin/env bash
# Restore drill (PRD section 12: back-ups are restored as a test once a quarter).
#
#   DATABASE_URL=postgresql://… tools/restore-drill.sh
#
# Dumps the database in DATABASE_URL with pg_dump, restores the dump into a new
# database next to it and checks that the copy holds the same data:
#   - every table has the same rows (count and checksum), compared with the
#     source as the dump saw it: the source is read in the dump's snapshot, so
#     the drill also works while the source is in use;
#   - the same triggers, constraints, indexes and functions;
#   - the same migrations, all finished;
#   - a ledger in which every booking has at least two entries and adds up to
#     zero per currency, and whose entries the copy still refuses to change.
# Then it drops the copy and deletes the dump, also when a check fails.
#
# It only reads from the source. It needs bash 4 or newer, psql, pg_dump and
# pg_restore of the server's major version, and a role that may create
# databases. It prints names and numbers only: no connection string, no row
# of data.
set -euo pipefail

die() {
  echo "restore drill: $*" >&2
  exit 1
}

((BASH_VERSINFO[0] >= 4)) || die "needs bash 4 or newer (macOS ships 3.2; install a newer one)"

: "${DATABASE_URL:?DATABASE_URL is not set}"
for tool in psql pg_dump pg_restore; do
  command -v "$tool" > /dev/null || die "$tool is not installed"
done

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
migrations_dir="$repo_root/packages/db/prisma/migrations"
# shellcheck source=tools/db-checks.sh
. "$repo_root/tools/db-checks.sh"

# The copy sits next to the source: same server, same parameters.
base="${DATABASE_URL%%\?*}"
query="${DATABASE_URL:${#base}}"
source_db="${base##*/}"
[[ $source_db =~ ^[A-Za-z0-9_]+$ ]] || die "the database name in DATABASE_URL is not a plain name"
copy_db="${source_db}_restore_$(date -u +%Y%m%d%H%M%S)"
copy_url="${base%/*}/${copy_db}${query}"

work="$(mktemp -d)"
chmod 700 "$work"
dump="$work/dump.pgc"
copy_created=0

psql_source() { psql "$DATABASE_URL" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }
psql_copy() { psql "$copy_url" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }

cleanup() {
  local status=$?
  if [[ ${SNAPSHOT_PID:-} ]]; then
    if [[ ${SNAPSHOT[1]:-} ]]; then
      { printf '\\q\n' >&"${SNAPSHOT[1]}"; } 2> /dev/null || true
    fi
    wait "$SNAPSHOT_PID" 2> /dev/null || true
  fi
  if ((copy_created)); then
    psql_source -c "DROP DATABASE IF EXISTS \"$copy_db\" WITH (FORCE)" ||
      echo "restore drill: could not drop $copy_db; drop it by hand" >&2
  fi
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

now_ms() {
  local ms
  ms="$(date +%s%3N)"
  [[ $ms =~ ^[0-9]+$ ]] || ms="$(date +%s)000"
  echo "$ms"
}
lines() { echo $(($(wc -l < "$1"))); }
seconds_since() { awk -v start="$1" -v end="$(now_ms)" 'BEGIN { printf "%.1f", (end - start) / 1000 }'; }

# The source is read in one repeatable-read transaction whose snapshot the dump
# imports: the counts below and the dump see exactly the same rows.
coproc SNAPSHOT { psql "$DATABASE_URL" -X -A -t -q -v ON_ERROR_STOP=1; }

# Sends SQL to the snapshot session and prints its rows until the end mark.
snapshot_query() {
  printf '%s\n\\echo __drill_end__\n' "$1" >&"${SNAPSHOT[1]:-}"
  local line
  while IFS= read -r line <&"${SNAPSHOT[0]:-}"; do
    [[ $line == __drill_end__ ]] && return 0
    printf '%s\n' "$line"
  done
  die "the session on the source ended early"
}

snapshot_query "$CHECK_SETTINGS BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;" > /dev/null
snapshot_query "SELECT pg_export_snapshot();" > "$work/snapshot"
snapshot_id="$(< "$work/snapshot")"
[[ $snapshot_id =~ ^[0-9A-F-]+$ ]] || die "the source returned no snapshot"

echo "Restore drill for database $source_db"

started="$(now_ms)"
pg_dump "$DATABASE_URL" --format=custom --snapshot="$snapshot_id" --file="$dump"
dump_seconds="$(seconds_since "$started")"
dump_size="$(du -h "$dump" | cut -f1)"
echo "  dump:       $dump_size in $dump_seconds s (pg_dump, custom format)"

snapshot_query "$CHECK_TABLES_SQL" > "$work/source-tables"
snapshot_query "$CHECK_SCHEMA_SQL" > "$work/source-schema"
# A database set up without prisma migrate (a test or load database) has no
# migration table; one deployed with it always has.
source_has_migrations="$(snapshot_query "SELECT to_regclass('_prisma_migrations') IS NOT NULL;")"
if [[ $source_has_migrations == t ]]; then
  snapshot_query "$CHECK_MIGRATIONS_SQL" > "$work/source-migrations"
fi
snapshot_query "ROLLBACK;" > /dev/null

# The copy gets the source's encoding and locale.
psql_source -F '|' -c "SELECT pg_encoding_to_char(d.encoding), d.datcollate, d.datctype, d.datlocprovider,
  coalesce(to_jsonb(d) ->> 'datlocale', to_jsonb(d) ->> 'daticulocale', '')
  FROM pg_database d WHERE d.datname = current_database()" > "$work/locale"
IFS='|' read -r encoding collate ctype provider locale < "$work/locale"
case "$provider" in
  c) provider_clause="" ;;
  i) provider_clause="LOCALE_PROVIDER icu ICU_LOCALE :'locale'" ;;
  b) provider_clause="LOCALE_PROVIDER builtin BUILTIN_LOCALE :'locale'" ;;
  *) die "unknown locale provider $provider" ;;
esac

started="$(now_ms)"
copy_created=1
psql_source -v copy="$copy_db" -v encoding="$encoding" -v collate="$collate" -v ctype="$ctype" \
  -v locale="$locale" << SQL
CREATE DATABASE :"copy" TEMPLATE template0 ENCODING :'encoding' LC_COLLATE :'collate' LC_CTYPE :'ctype' $provider_clause;
SQL
pg_restore --dbname="$copy_url" --no-owner --single-transaction --exit-on-error "$dump"
echo "  restore:    into $copy_db in $(seconds_since "$started") s (pg_restore, one transaction)"

failed=0

{
  echo "$CHECK_SETTINGS"
  echo "$CHECK_TABLES_SQL"
} | psql_copy > "$work/copy-tables"
table_count="$(lines "$work/source-tables")"
row_count="$(awk -F'|' '{ sum += $2 } END { print sum + 0 }' "$work/source-tables")"
if cmp -s "$work/source-tables" "$work/copy-tables"; then
  echo "  tables:     $table_count tables, $row_count rows; every table equal (rows and checksum)"
else
  failed=1
  echo "  tables:     DIFFERENT (table, rows and checksum: < source, > copy)"
  diff "$work/source-tables" "$work/copy-tables" | grep '^[<>]' | sed 's/^/                /' || true
fi

psql_copy -c "$CHECK_SETTINGS" -c "$CHECK_SCHEMA_SQL" > "$work/copy-schema"
schema_count="$(lines "$work/source-schema")"
cut -d'|' -f1-3 "$work/source-schema" > "$work/source-schema-rules"
cut -d'|' -f1-3 "$work/copy-schema" > "$work/copy-schema-rules"
if cmp -s "$work/source-schema-rules" "$work/copy-schema-rules"; then
  (diff "$work/source-schema" "$work/copy-schema" || true) | grep '^>' | cut -c3- | cut -d'|' -f1-2 |
    tr '|' ' ' > "$work/reparsed"
  reparsed="$(lines "$work/reparsed")"
  echo "  schema:     $schema_count triggers, constraints, indexes and functions; all equal"
  if ((reparsed > 0)); then
    echo "              ($reparsed of them written with other parentheses: pg_restore parses expressions anew)"
    sed 's/^/                /' "$work/reparsed"
  fi
else
  failed=1
  echo "  schema:     DIFFERENT (kind and name: < source, > copy)"
  diff "$work/source-schema-rules" "$work/copy-schema-rules" | grep '^[<>]' | cut -d'|' -f1-2 |
    sed 's/^/                /' || true
fi

copy_has_migrations="$(psql_copy -c "SELECT to_regclass('_prisma_migrations') IS NOT NULL")"
if [[ $source_has_migrations != t ]]; then
  if [[ $copy_has_migrations == t ]]; then
    failed=1
    echo "  migrations: DIFFERENT (the copy has a migration table, the source has none)"
  else
    echo "  migrations: none recorded (no table _prisma_migrations: the source was not set up with prisma migrate)"
  fi
else
  psql_copy -c "$CHECK_MIGRATIONS_SQL" > "$work/copy-migrations"
  psql_copy -c "$CHECK_MIGRATION_STATE_SQL" > "$work/copy-migration-state"
  IFS='|' read -r applied unfinished latest < "$work/copy-migration-state"
  for dir in "$migrations_dir"/*/; do
    [[ -d $dir ]] && basename "$dir"
  done | sort > "$work/repo-migrations"
  cut -d'|' -f1 "$work/copy-migrations" > "$work/copy-migration-names"
  if ! cmp -s "$work/source-migrations" "$work/copy-migrations" || ((unfinished > 0)); then
    failed=1
    echo "  migrations: DIFFERENT or unfinished ($applied in the copy, $unfinished unfinished or rolled back)"
  elif cmp -s "$work/repo-migrations" "$work/copy-migration-names"; then
    echo "  migrations: $applied applied and finished, latest $latest; the same as in the repository"
  else
    echo "  migrations: $applied applied and finished, latest $latest; the same as the source"
    echo "              (the repository has $(lines "$work/repo-migrations"): the source is not at the code's state)"
  fi
fi

check_ledger psql_copy || failed=1
check_guards psql_copy "$work/guard-error" || failed=1

if ((failed)); then
  echo "Restore drill FAILED. The copy and the dump are removed."
  exit 1
fi
echo "Restore drill passed. The copy and the dump are removed."
