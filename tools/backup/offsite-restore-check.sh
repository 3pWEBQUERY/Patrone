#!/usr/bin/env bash
# Restore check for an off-site back-up (PRD section 12: a restore is tried
# once a quarter, in turn from Railway's back-ups and from the off-site ones).
#
#   DATABASE_URL=postgresql://… tools/backup/offsite-restore-check.sh \
#     aera-…dump.age path/to/age-identity.txt
#
# Takes a dump written by offsite-backup.sh (download it together with its
# .sha256 file into one folder) and the age identity that holds the private
# key, then:
#   - checks the dump against its .sha256 file: a dump without one does not
#     count;
#   - decrypts it into a private temporary folder;
#   - restores it with pg_restore, in one transaction, into a new database on
#     the server in DATABASE_URL (its role must be allowed to create
#     databases);
#   - checks the copy: the migrations, all finished, against this
#     repository; the ledger (every booking has two entries or more and adds
#     up to zero per currency); the copy still refuses to change the ledger
#     (AE001);
#   - drops the copy and deletes the decrypted dump, also when a check fails.
#
# The decrypted dump holds personal data: it exists only in the temporary
# folder while the check runs. The script prints names and numbers only. It
# needs bash 4 or newer, age, sha256sum, psql and pg_restore of the dump's
# major version or newer.
set -euo pipefail

die() {
  echo "offsite restore check: $*" >&2
  exit 2
}

((BASH_VERSINFO[0] >= 4)) || die "needs bash 4 or newer"
: "${DATABASE_URL:?DATABASE_URL is not set}"
(($# == 2)) || die "usage: offsite-restore-check.sh <dump.age> <age identity file>"
dump_file="$1"
identity="$2"
[[ -f $dump_file ]] || die "no dump at $dump_file"
[[ -f "$dump_file.sha256" ]] || die "$dump_file has no .sha256 file next to it: the back-up did not finish and does not count"
[[ -f $identity ]] || die "no age identity at $identity"
for tool in age sha256sum psql pg_restore; do
  command -v "$tool" > /dev/null || die "$tool is not installed"
done

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
migrations_dir="$repo_root/packages/db/prisma/migrations"
# shellcheck source=tools/db-checks.sh
. "$repo_root/tools/db-checks.sh"

base="${DATABASE_URL%%\?*}"
query="${DATABASE_URL:${#base}}"
server_db="${base##*/}"
[[ $server_db =~ ^[A-Za-z0-9_]+$ ]] || die "the database name in DATABASE_URL is not a plain name"
copy_db="aera_offsite_check_$(date -u +%Y%m%d%H%M%S)"
copy_url="${base%/*}/${copy_db}${query}"

work="$(mktemp -d)"
chmod 700 "$work"
copy_created=0
psql_server() { psql "$DATABASE_URL" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }
psql_copy() { psql "$copy_url" -X -A -t -q -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  local status=$?
  if ((copy_created)); then
    psql_server -c "DROP DATABASE IF EXISTS \"$copy_db\" WITH (FORCE)" ||
      echo "offsite restore check: could not drop $copy_db; drop it by hand" >&2
  fi
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT
lines() { echo $(($(wc -l < "$1"))); }

name="${dump_file##*/}"
echo "Offsite restore check for $name"

# The .sha256 file names the dump without a folder; check it where it lies.
(cd "$(dirname "$dump_file")" && sha256sum --quiet --strict -c "$name.sha256") > "$work/sum" 2>&1 || {
  sed 's/^/  /' "$work/sum" >&2
  echo "  checksum:   WRONG: the dump is not the one the back-up wrote"
  echo "Offsite restore check FAILED."
  exit 1
}
echo "  checksum:   $(du -h "$dump_file" | cut -f1) encrypted, as in its .sha256 file"

age --decrypt --identity "$identity" --output "$work/dump.pgc" "$dump_file" ||
  die "the dump could not be decrypted with this identity"

copy_created=1
psql_server -v copy="$copy_db" <<< "CREATE DATABASE :\"copy\" TEMPLATE template0 ENCODING 'UTF8';"
started="$(date +%s%3N)"
pg_restore --dbname="$copy_url" --no-owner --no-privileges --single-transaction --exit-on-error "$work/dump.pgc"
seconds="$(awk -v start="$started" -v end="$(date +%s%3N)" 'BEGIN { printf "%.1f", (end - start) / 1000 }')"
rm -f "$work/dump.pgc"
echo "  restore:    into $copy_db in $seconds s (pg_restore, one transaction); decrypted dump deleted"

failed=0

table_count="$(psql_copy -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND n.nspname = 'public'")"
echo "  tables:     $table_count"

psql_copy -c "$CHECK_MIGRATIONS_SQL" | cut -d'|' -f1 > "$work/copy-migrations"
IFS='|' read -r applied unfinished latest < <(psql_copy -c "$CHECK_MIGRATION_STATE_SQL")
for dir in "$migrations_dir"/*/; do
  [[ -d $dir ]] && basename "$dir"
done | sort > "$work/repo-migrations"
if ((unfinished > 0)); then
  failed=1
  echo "  migrations: WRONG: $unfinished of $applied are unfinished or rolled back"
elif cmp -s "$work/repo-migrations" "$work/copy-migrations"; then
  echo "  migrations: $applied applied and finished, latest $latest; the same as in the repository"
elif head -n "$(lines "$work/copy-migrations")" "$work/repo-migrations" | cmp -s - "$work/copy-migrations"; then
  echo "  migrations: $applied applied and finished, latest $latest; the repository has $(($(lines "$work/repo-migrations") - applied)) newer"
else
  failed=1
  echo "  migrations: WRONG: the dump's migrations are not those of this repository"
fi

check_ledger psql_copy || failed=1
check_guards psql_copy "$work/guard-error" || failed=1

if ((failed)); then
  echo "Offsite restore check FAILED. The copy and the decrypted dump are removed."
  exit 1
fi
echo "Offsite restore check passed. The copy and the decrypted dump are removed."
