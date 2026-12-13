#!/usr/bin/env bash
# Tests for tools/backup/offsite-backup.sh and offsite-restore-check.sh.
#
#   DATABASE_URL=postgresql://… S3_ENDPOINT=http://127.0.0.1:8333 S3_REGION=… \
#     S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… tools/backup/test-offsite.sh
#
# DATABASE_URL opens a migrated database on a server where its role may
# create databases; the S3_* variables a local S3-compatible store (the one
# from docker compose). The test creates its own bucket and age key, backs the
# database up into the bucket, restores and checks the back-up, tries the
# ways a back-up or a check must fail, and removes the bucket at the end.
set -euo pipefail

for name in DATABASE_URL S3_ENDPOINT S3_REGION S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY; do
  [[ -n ${!name:-} ]] || {
    echo "$name is not set" >&2
    exit 2
  }
done
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
backup="$here/offsite-backup.sh"
restore_check="$here/offsite-restore-check.sh"

work="$(mktemp -d)"
chmod 700 "$work"
bucket="aera-offsite-test-$(date -u +%H%M%S)-$$"

host="${S3_ENDPOINT#*://}"
host="${host%/}"
https=True
[[ $S3_ENDPOINT == http://* ]] && https=False
cat > "$work/s3cfg" << CFG
[default]
access_key = $S3_ACCESS_KEY_ID
secret_key = $S3_SECRET_ACCESS_KEY
host_base = $host
host_bucket = $host
bucket_location = $S3_REGION
use_https = $https
signature_v2 = False
CFG
store() { PYTHONWARNINGS=ignore s3cmd --config="$work/s3cfg" --no-progress --quiet "$@"; }
# The bucket's objects, one key per line.
objects() {
  PYTHONWARNINGS=ignore s3cmd --config="$work/s3cfg" ls --recursive "s3://$bucket" |
    awk '{ print $4 }' | sed "s|^s3://$bucket/||" | sort
}

cleanup() {
  local status=$?
  store rb --recursive --force "s3://$bucket" > /dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

store mb "s3://$bucket"
age-keygen -o "$work/identity.txt" 2> /dev/null
age-keygen -o "$work/other-identity.txt" 2> /dev/null
recipient="$(age-keygen -y "$work/identity.txt")"

passed=0
failures=0
ok() {
  passed=$((passed + 1))
  echo "ok   $1"
}
fail() {
  failures=$((failures + 1))
  echo "FAIL $1"
  [[ -f $work/out ]] && sed 's/^/       /' "$work/out"
  return 0
}

# expect <name> <exit> <text> <command...>
expect() {
  local name="$1" want="$2" text="$3" status=0
  shift 3
  "$@" > "$work/out" 2>&1 || status=$?
  if [[ $status == "$want" ]] && grep -qF -- "$text" "$work/out"; then ok "$name"; else fail "$name (exit $status)"; fi
}

run_backup() {
  env BACKUP_AGE_RECIPIENT="$recipient" BACKUP_S3_ENDPOINT="$S3_ENDPOINT" BACKUP_S3_REGION="$S3_REGION" \
    BACKUP_S3_BUCKET="$bucket" BACKUP_S3_ACCESS_KEY_ID="$S3_ACCESS_KEY_ID" \
    BACKUP_S3_SECRET_ACCESS_KEY="$S3_SECRET_ACCESS_KEY" BACKUP_S3_PREFIX=test/ "$@" "$backup"
}

# ── A back-up that succeeds ─────────────────────────────────────────────

expect "the back-up runs" 0 "offsite backup: done: test/" run_backup
if grep -qF -e "$S3_SECRET_ACCESS_KEY" -e "$S3_ACCESS_KEY_ID" -e "$DATABASE_URL" "$work/out"; then
  fail "the back-up prints no key and no connection string"
else
  ok "the back-up prints no key and no connection string"
fi
objects > "$work/objects"
dump_object="$(grep '\.dump\.age$' "$work/objects" || true)"
if [[ $(wc -l < "$work/objects") == 2 && $dump_object =~ ^test/(daily|monthly)/aera-[A-Za-z0-9_]+-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z\.dump\.age$ ]] &&
  grep -qxF "$dump_object.sha256" "$work/objects"; then
  ok "it writes the dump and then its .sha256 under test/daily or test/monthly"
else
  fail "it writes the dump and then its .sha256 (objects: $(paste -sd' ' "$work/objects"))"
fi
mkdir "$work/download"
store get --recursive "s3://$bucket/test/" "$work/download/"
dump="$(find "$work/download" -name '*.dump.age' | head -n 1)"

if [[ $(head -c 21 "$dump") == "age-encryption.org/v1" ]] && ! grep -q PGDMP "$dump"; then
  ok "the dump in the bucket is encrypted"
else
  fail "the dump in the bucket is encrypted"
fi
expect "the restore check passes" 0 "Offsite restore check passed." "$restore_check" "$dump" "$work/identity.txt"

# ── Checks that must fail ───────────────────────────────────────────────

expect "another key cannot read the dump" 2 "could not be decrypted" \
  "$restore_check" "$dump" "$work/other-identity.txt"

cp "$dump" "$work/changed.dump.age"
cp "$dump.sha256" "$work/changed.dump.age.sha256"
sed -i "s/  .*$/  changed.dump.age/" "$work/changed.dump.age.sha256"
printf 'x' | dd of="$work/changed.dump.age" bs=1 seek=200 conv=notrunc 2> /dev/null
expect "a changed dump fails its checksum" 1 "checksum:   WRONG" \
  "$restore_check" "$work/changed.dump.age" "$work/identity.txt"

cp "$dump" "$work/lonely.dump.age"
expect "a dump without .sha256 does not count" 2 "does not count" \
  "$restore_check" "$work/lonely.dump.age" "$work/identity.txt"

# ── A key that may only upload ──────────────────────────────────────────
# Run when the store can enforce such a key and the test is given one
# (S3_UPLOAD_ONLY_ACCESS_KEY_ID and S3_UPLOAD_ONLY_SECRET_ACCESS_KEY).

if [[ -n ${S3_UPLOAD_ONLY_ACCESS_KEY_ID:-} && -n ${S3_UPLOAD_ONLY_SECRET_ACCESS_KEY:-} ]]; then
  sums_before="$(objects | grep -c '\.sha256$' || true)"
  expect "a key that may only upload is enough" 0 "offsite backup: done" \
    run_backup BACKUP_S3_ACCESS_KEY_ID="$S3_UPLOAD_ONLY_ACCESS_KEY_ID" \
    BACKUP_S3_SECRET_ACCESS_KEY="$S3_UPLOAD_ONLY_SECRET_ACCESS_KEY"
  sums_after="$(objects | grep -c '\.sha256$' || true)"
  sed -e "s|^access_key = .*|access_key = $S3_UPLOAD_ONLY_ACCESS_KEY_ID|" \
    -e "s|^secret_key = .*|secret_key = $S3_UPLOAD_ONLY_SECRET_ACCESS_KEY|" "$work/s3cfg" > "$work/s3cfg-upload"
  if ((sums_after == sums_before + 1)) &&
    ! PYTHONWARNINGS=ignore s3cmd --config="$work/s3cfg-upload" ls "s3://$bucket" > /dev/null 2>&1; then
    ok "the upload-only key wrote a counted back-up and may not list the bucket"
  else
    fail "the upload-only key wrote a counted back-up and may not list the bucket ($sums_before → $sums_after)"
  fi
else
  echo "skip a key that may only upload (S3_UPLOAD_ONLY_ACCESS_KEY_ID is not set)"
fi

# ── Back-ups that must fail ─────────────────────────────────────────────

base="${DATABASE_URL%%\?*}"
query="${DATABASE_URL:${#base}}"
missing_db_url="${base%/*}/aera_offsite_test_missing${query}"
objects > "$work/objects"
before="$(wc -l < "$work/objects")"
expect "a back-up of a database that cannot be read fails" 1 "FAILED" run_backup DATABASE_URL="$missing_db_url"
objects > "$work/objects-after"
new_objects="$(comm -13 "$work/objects" "$work/objects-after")"
if [[ $(printf '%s\n' "$new_objects" | grep -c .) -le 1 ]] && ! grep -q '\.sha256$' <<< "$new_objects"; then
  ok "a failed back-up leaves no .sha256 (objects before $before, new: ${new_objects:-none})"
else
  fail "a failed back-up leaves no .sha256 (new: $new_objects)"
fi

expect "a wrong recipient is refused" 2 "BACKUP_AGE_RECIPIENT is not an age public key" \
  run_backup BACKUP_AGE_RECIPIENT=age1notakey
expect "plain http to another machine is refused" 2 "BACKUP_S3_ENDPOINT must be an https address" \
  run_backup BACKUP_S3_ENDPOINT=http://example.org
expect "a prefix without a slash is refused" 2 "BACKUP_S3_PREFIX must be" run_backup BACKUP_S3_PREFIX=staging
expect "a missing secret is named" 2 "BACKUP_S3_SECRET_ACCESS_KEY is not set" run_backup BACKUP_S3_SECRET_ACCESS_KEY=

echo "$passed passed, $failures failed"
((failures == 0))
