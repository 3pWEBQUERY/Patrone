#!/usr/bin/env bash
# Off-site back-up of the database (PRD section 14, risk "dependence on
# Railway"; F-78).
#
#   DATABASE_URL=postgresql://… BACKUP_AGE_RECIPIENT=age1… \
#     BACKUP_S3_ENDPOINT=https://… BACKUP_S3_REGION=… BACKUP_S3_BUCKET=… \
#     BACKUP_S3_ACCESS_KEY_ID=… BACKUP_S3_SECRET_ACCESS_KEY=… \
#     [BACKUP_S3_PREFIX=staging/] tools/backup/offsite-backup.sh
#
# Dumps the database with pg_dump (custom format), encrypts the dump for one
# age recipient and streams it into an S3 bucket at another provider. The
# private key is kept offline: whoever can read the bucket cannot read the
# dump. Nothing unencrypted is written to a disk.
#
# Objects, by the time of the run in UTC:
#   <prefix>daily/aera-<database>-<time>.dump.age    every day but the 1st
#   <prefix>monthly/aera-<database>-<time>.dump.age  on the 1st of the month
#   <the same name>.sha256                          written last
# A dump counts only once its .sha256 file is there. That file holds the
# checksum of the encrypted dump in the format of `sha256sum -c` and is
# uploaded only after pg_dump, age and the upload all succeeded; a failed run
# leaves at most a dump without it. The bucket's lifecycle rules delete
# daily/ after 30 days and monthly/ after 365 (F-78); this job never deletes
# and needs a key that may only upload.
#
# DATABASE_URL names a role that may read every table, the migrations
# included (the owner of the schema). The job needs bash 4 or newer, pg_dump
# of the server's major version, age, s3cmd and sha256sum. It prints the
# object name, size, checksum and duration, never a key or a connection
# string. Exit codes: 0 done, 1 the back-up failed, 2 wrong configuration.
set -euo pipefail

die() {
  echo "offsite backup: $*" >&2
  exit 2
}

((BASH_VERSINFO[0] >= 4)) || die "needs bash 4 or newer"
for name in DATABASE_URL BACKUP_AGE_RECIPIENT BACKUP_S3_ENDPOINT BACKUP_S3_REGION BACKUP_S3_BUCKET \
  BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY; do
  [[ -n ${!name:-} ]] || die "$name is not set"
done
for tool in pg_dump age s3cmd sha256sum; do
  command -v "$tool" > /dev/null || die "$tool is not installed"
done

[[ $BACKUP_AGE_RECIPIENT =~ ^age1[0-9a-z]{58}$ ]] ||
  die "BACKUP_AGE_RECIPIENT is not an age public key (age1…, from age-keygen)"
# Only https leaves the machine; plain http is for a store on this machine (tests).
[[ $BACKUP_S3_ENDPOINT =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ||
  $BACKUP_S3_ENDPOINT =~ ^http://(127\.0\.0\.1|localhost)(:[0-9]+)?/?$ ]] ||
  die "BACKUP_S3_ENDPOINT must be an https address"
[[ $BACKUP_S3_REGION =~ ^[A-Za-z0-9-]{1,64}$ ]] || die "BACKUP_S3_REGION is not a region name"
[[ $BACKUP_S3_BUCKET =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || die "BACKUP_S3_BUCKET is not a bucket name"
prefix="${BACKUP_S3_PREFIX:-}"
[[ -z $prefix || $prefix =~ ^([a-z0-9][a-z0-9_-]*/)+$ ]] ||
  die "BACKUP_S3_PREFIX must be lower-case path parts, each ending in / (e.g. staging/)"

base="${DATABASE_URL%%\?*}"
database="${base##*/}"
[[ $database =~ ^[A-Za-z0-9_]+$ ]] || die "the database name in DATABASE_URL is not a plain name"

started_at="$(date -u +%Y-%m-%dT%H%M%SZ)"
kind=daily
[[ $(date -u +%d) == 01 ]] && kind=monthly
object="${prefix}${kind}/aera-${database}-${started_at}.dump.age"

work="$(mktemp -d)"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

# s3cmd reads the store from a config file in the private folder, so the
# key never shows in a process list.
host="${BACKUP_S3_ENDPOINT#*://}"
host="${host%/}"
https=True
[[ $BACKUP_S3_ENDPOINT == http://* ]] && https=False
umask 077
cat > "$work/s3cfg" << CFG
[default]
access_key = $BACKUP_S3_ACCESS_KEY_ID
secret_key = $BACKUP_S3_SECRET_ACCESS_KEY
host_base = $host
host_bucket = $host
bucket_location = $BACKUP_S3_REGION
use_https = $https
check_ssl_certificate = True
signature_v2 = False
CFG
# Each part is held in memory: 64 MiB parts, up to 10'000 of them, so dumps
# of up to 625 GiB. s3cmd only uploads (no bucket check, no read afterwards),
# which an upload-only key allows. Python warnings of the packaged s3cmd are
# noise, not errors.
upload() {
  PYTHONWARNINGS=ignore s3cmd --config="$work/s3cfg" --no-progress --quiet \
    --multipart-chunk-size-mb=64 put - "s3://$BACKUP_S3_BUCKET/$1"
}

echo "offsite backup: dumping database $database to $object"
start_ms="$(date +%s%3N)"

# The encrypted stream goes to the store and, through two pipes, to the
# checksum and the byte count.
mkfifo "$work/sum" "$work/count"
sha256sum < "$work/sum" > "$work/sum.out" &
sum_pid=$!
wc -c < "$work/count" > "$work/count.out" &
count_pid=$!

status=0
pg_dump "$DATABASE_URL" --format=custom --lock-wait-timeout=60s |
  age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" |
  tee "$work/sum" "$work/count" |
  upload "$object" || status=$?
wait "$sum_pid" || status=1
wait "$count_pid" || status=1
if ((status != 0)); then
  echo "offsite backup: FAILED (exit $status); $object has no .sha256 and does not count" >&2
  exit 1
fi

sum="$(cut -d' ' -f1 "$work/sum.out")"
bytes="$(tr -d ' ' < "$work/count.out")"
[[ $sum =~ ^[0-9a-f]{64}$ && $bytes =~ ^[0-9]+$ ]] || {
  echo "offsite backup: FAILED: no checksum for $object" >&2
  exit 1
}
printf '%s  %s\n' "$sum" "${object##*/}" | upload "$object.sha256" || {
  echo "offsite backup: FAILED: $object.sha256 was not written; the dump does not count" >&2
  exit 1
}

seconds="$(awk -v start="$start_ms" -v end="$(date +%s%3N)" 'BEGIN { printf "%.1f", (end - start) / 1000 }')"
echo "offsite backup: done: $object, $bytes bytes encrypted, sha256 $sum, $seconds s"
