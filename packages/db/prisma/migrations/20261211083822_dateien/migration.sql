-- CreateEnum
CREATE TYPE "media_purpose" AS ENUM ('avatar', 'cover', 'image', 'file');

-- CreateEnum
CREATE TYPE "media_status" AS ENUM ('awaiting_upload', 'processing', 'ready', 'rejected');

-- CreateEnum
CREATE TYPE "media_rejection" AS ENUM ('upload_missing', 'too_large', 'wrong_type', 'unreadable', 'infected', 'processing_failed');

-- CreateTable
CREATE TABLE "media" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "purpose" "media_purpose" NOT NULL,
    "status" "media_status" NOT NULL DEFAULT 'awaiting_upload',
    "rejection" "media_rejection",
    "file_name" TEXT NOT NULL,
    "declared_type" TEXT NOT NULL,
    "byte_size" BIGINT NOT NULL,
    "content_type" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "variants" JSONB NOT NULL DEFAULT '[]',
    "upload_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_creator_id_created_at_idx" ON "media"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "media_uploaded_by_idx" ON "media"("uploaded_by");

-- CreateIndex
CREATE UNIQUE INDEX "media_creator_id_id_key" ON "media"("creator_id", "id");

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Hand-written rules (see packages/db/README.md) ──────────────────────
--
-- Error code:
--   AE007  a file changed against its rules: who uploaded it, for what, its
--          name or announced size changed; its status went backwards; or a
--          ready or rejected file was described anew.

ALTER TABLE "media"
  ADD CONSTRAINT "media_byte_size_positive" CHECK ("byte_size" > 0),
  ADD CONSTRAINT "media_file_name_present"
    CHECK (btrim("file_name") <> '' AND char_length("file_name") <= 255),
  ADD CONSTRAINT "media_declared_type_length"
    CHECK (char_length("declared_type") BETWEEN 1 AND 255),
  ADD CONSTRAINT "media_rejection_matches_status"
    CHECK (("status" = 'rejected') = ("rejection" IS NOT NULL)),
  ADD CONSTRAINT "media_variants_array" CHECK (jsonb_typeof("variants") = 'array'),
  ADD CONSTRAINT "media_finished_when_processed"
    CHECK (("status" IN ('ready', 'rejected')) = ("processed_at" IS NOT NULL)),
  ADD CONSTRAINT "media_ready_is_described"
    CHECK ("status" <> 'ready' OR ("content_type" IS NOT NULL AND jsonb_array_length("variants") >= 1)),
  ADD CONSTRAINT "media_dimensions_positive"
    CHECK (("width" IS NULL OR "width" > 0) AND ("height" IS NULL OR "height" > 0)),
  ADD CONSTRAINT "media_upload_expiry_after_start" CHECK ("upload_expires_at" > "created_at");

-- Uploads that never finished or were refused, for the cron clean-up.
CREATE INDEX "media_unfinished_idx" ON "media" ("created_at")
  WHERE "status" IN ('awaiting_upload', 'rejected');

-- The trash, for the cron purge and the trash view.
CREATE INDEX "media_deleted_at_idx" ON "media" ("deleted_at") WHERE "deleted_at" IS NOT NULL;

-- ── A file only moves forward ───────────────────────────────────────────

CREATE FUNCTION "aera_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."creator_id", NEW."uploaded_by", NEW."purpose", NEW."file_name",
      NEW."declared_type", NEW."byte_size", NEW."upload_expires_at", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."uploaded_by", OLD."purpose", OLD."file_name",
      OLD."declared_type", OLD."byte_size", OLD."upload_expires_at", OLD."created_at") THEN
    RAISE EXCEPTION 'File % cannot change who uploaded it, for what, or what was announced', OLD."id"
      USING ERRCODE = 'AE007';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'awaiting_upload' AND NEW."status" IN ('processing', 'rejected'))
    OR (OLD."status" = 'processing' AND NEW."status" IN ('ready', 'rejected'))) THEN
    RAISE EXCEPTION 'File % cannot go from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'AE007';
  END IF;
  IF OLD."status" IN ('ready', 'rejected')
     AND (NEW."status", NEW."rejection", NEW."content_type", NEW."width", NEW."height",
          NEW."variants", NEW."processed_at")
     IS DISTINCT FROM
         (OLD."status", OLD."rejection", OLD."content_type", OLD."width", OLD."height",
          OLD."variants", OLD."processed_at") THEN
    RAISE EXCEPTION 'File % is % for good', OLD."id", OLD."status" USING ERRCODE = 'AE007';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "media_guard" BEFORE UPDATE ON "media"
  FOR EACH ROW EXECUTE FUNCTION "aera_media_guard"();
