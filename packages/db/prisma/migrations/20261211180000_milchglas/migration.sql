-- CreateEnum
CREATE TYPE "post_visibility" AS ENUM ('glass', 'title', 'hidden');

-- AlterTable
ALTER TABLE "media" ADD COLUMN     "duration_ms" INTEGER;

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "glass_show_date" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "glass_show_duration" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "glass_show_file_details" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "glass_show_media_count" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "glass_show_title" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "glass_strength" SMALLINT NOT NULL DEFAULT 2,
ADD COLUMN     "glass_text" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "glass_show_date" BOOLEAN,
ADD COLUMN     "glass_show_duration" BOOLEAN,
ADD COLUMN     "glass_show_file_details" BOOLEAN,
ADD COLUMN     "glass_show_media_count" BOOLEAN,
ADD COLUMN     "glass_show_title" BOOLEAN,
ADD COLUMN     "glass_strength" SMALLINT,
ADD COLUMN     "glass_text" TEXT,
ADD COLUMN     "visibility" "post_visibility" NOT NULL DEFAULT 'glass';


-- ── Frosted glass (PRD M-1 to M-9) ───────────────────────────────────────

-- The length of an audio or video, as the worker reads it from the file.
ALTER TABLE "media"
  ADD CONSTRAINT "media_duration_ms_valid"
    CHECK ("duration_ms" IS NULL OR ("duration_ms" > 0 AND "purpose" IN ('audio', 'video')));

-- The page's glass: three strengths, the creator's own line of at most 120
-- characters, trimmed (M-7, M-9).
ALTER TABLE "pages"
  ADD CONSTRAINT "pages_glass_strength_valid" CHECK ("glass_strength" BETWEEN 1 AND 3),
  ADD CONSTRAINT "pages_glass_text_valid"
    CHECK (btrim("glass_text") = "glass_text" AND char_length("glass_text") <= 120
           AND position(E'\n' IN "glass_text") = 0 AND position(E'\r' IN "glass_text") = 0);

-- A post's own glass is whole or absent: then the page's counts.
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_glass_whole"
    CHECK (num_nulls("glass_strength", "glass_show_title", "glass_show_date",
                     "glass_show_media_count", "glass_show_duration",
                     "glass_show_file_details", "glass_text") IN (0, 7)),
  ADD CONSTRAINT "posts_glass_strength_valid"
    CHECK ("glass_strength" IS NULL OR "glass_strength" BETWEEN 1 AND 3),
  ADD CONSTRAINT "posts_glass_text_valid"
    CHECK ("glass_text" IS NULL OR (btrim("glass_text") = "glass_text"
           AND char_length("glass_text") <= 120
           AND position(E'\n' IN "glass_text") = 0 AND position(E'\r' IN "glass_text") = 0));

-- AE007 keeps a finished file as it was checked: its length too.
CREATE OR REPLACE FUNCTION "aera_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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
          NEW."duration_ms", NEW."variants", NEW."processed_at")
     IS DISTINCT FROM
         (OLD."status", OLD."rejection", OLD."content_type", OLD."width", OLD."height",
          OLD."duration_ms", OLD."variants", OLD."processed_at") THEN
    RAISE EXCEPTION 'File % is % for good', OLD."id", OLD."status" USING ERRCODE = 'AE007';
  END IF;
  RETURN NEW;
END;
$$;
