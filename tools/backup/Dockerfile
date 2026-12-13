# Image for the database back-up jobs: the off-site back-up (offsite-backup.sh,
# F-78), the check of a point-in-time restore on Railway (pitr-check.sh) and
# the restore checks. pg_dump, pg_restore and psql come from the official
# Postgres image of the server's major version; age encrypts, s3cmd uploads.
#
# Build from the repository root (the ignore file next to this one keeps the
# context to the scripts and the migrations):
#   docker build --file tools/backup/Dockerfile --build-arg PG_MAJOR=18 .
ARG PG_MAJOR=18
FROM postgres:${PG_MAJOR}-trixie

RUN apt-get update \
  && apt-get install --yes --no-install-recommends age s3cmd ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/aera
COPY tools/db-checks.sh tools/restore-drill.sh tools/
COPY tools/backup/*.sh tools/backup/
COPY packages/db/prisma/migrations packages/db/prisma/migrations

# Not the database server: run the given script as the unprivileged user.
USER postgres
ENTRYPOINT []
CMD ["tools/backup/offsite-backup.sh"]
