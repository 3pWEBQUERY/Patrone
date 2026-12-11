-- Fan area (PRD F-4, F-7; section 12 «Datenschutz»; F-50): where a fan
-- stopped in an audio or video, and exports of a person's own data.
-- CreateEnum
CREATE TYPE "data_export_status" AS ENUM ('queued', 'running', 'ready', 'failed', 'expired');

-- CreateTable
CREATE TABLE "playback_positions" (
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "position_ms" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "playback_positions_pkey" PRIMARY KEY ("user_id","media_id")
);

-- CreateTable
CREATE TABLE "data_exports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "data_export_status" NOT NULL DEFAULT 'queued',
    "locale" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "byte_size" INTEGER,

    CONSTRAINT "data_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "playback_positions_user_id_updated_at_idx" ON "playback_positions"("user_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "playback_positions_creator_id_idx" ON "playback_positions"("creator_id");

-- CreateIndex
CREATE INDEX "playback_positions_post_id_media_id_creator_id_idx" ON "playback_positions"("post_id", "media_id", "creator_id");

-- CreateIndex
CREATE INDEX "data_exports_user_id_requested_at_idx" ON "data_exports"("user_id", "requested_at" DESC);

-- CreateIndex
CREATE INDEX "data_exports_status_expires_at_idx" ON "data_exports"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "post_media_post_id_media_id_creator_id_key" ON "post_media"("post_id", "media_id", "creator_id");

-- AddForeignKey
ALTER TABLE "playback_positions" ADD CONSTRAINT "playback_positions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "playback_positions" ADD CONSTRAINT "playback_positions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "playback_positions" ADD CONSTRAINT "playback_positions_post_id_media_id_creator_id_fkey" FOREIGN KEY ("post_id", "media_id", "creator_id") REFERENCES "post_media"("post_id", "media_id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- A spot is whole milliseconds from the start, at most a day (F-50).
ALTER TABLE "playback_positions"
  ADD CONSTRAINT "playback_positions_position_range"
    CHECK ("position_ms" BETWEEN 0 AND 86400000);

-- Exports: the language of the archive, and which times belong to which
-- status (packages/domain/src/library/library.ts).
ALTER TABLE "data_exports"
  ADD CONSTRAINT "data_exports_locale" CHECK ("locale" IN ('de-CH', 'en')),
  ADD CONSTRAINT "data_exports_started"
    CHECK (("status" = 'queued') = ("started_at" IS NULL)),
  ADD CONSTRAINT "data_exports_finished"
    CHECK (("status" IN ('ready', 'failed', 'expired')) = ("finished_at" IS NOT NULL)),
  ADD CONSTRAINT "data_exports_archive"
    CHECK (("status" IN ('ready', 'expired')) = ("expires_at" IS NOT NULL)
      AND ("status" IN ('ready', 'expired')) = ("byte_size" IS NOT NULL)),
  ADD CONSTRAINT "data_exports_size" CHECK ("byte_size" IS NULL OR "byte_size" > 0),
  ADD CONSTRAINT "data_exports_order"
    CHECK (("started_at" IS NULL OR "started_at" >= "requested_at")
      AND ("finished_at" IS NULL OR "finished_at" >= "started_at")
      AND ("expires_at" IS NULL OR "expires_at" > "finished_at"));

-- One export at a time per person (F-50).
CREATE UNIQUE INDEX "data_exports_one_pending" ON "data_exports" ("user_id")
  WHERE "status" IN ('queued', 'running');
