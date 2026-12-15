-- F-38: font, light or dark, and a logo for the page (PRD S-4).

-- AlterEnum
ALTER TYPE "media_purpose" ADD VALUE 'logo';

-- CreateEnum
CREATE TYPE "page_font" AS ENUM ('clear', 'elegant');

-- CreateEnum
CREATE TYPE "page_mode" AS ENUM ('light', 'dark', 'system');

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "logo_id" UUID;

-- AlterTable
ALTER TABLE "themes" ADD COLUMN     "font" "page_font" NOT NULL DEFAULT 'clear',
ADD COLUMN     "mode" "page_mode" NOT NULL DEFAULT 'light';

-- CreateIndex
CREATE INDEX "pages_logo_id_idx" ON "pages"("logo_id");

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_logo_id_fkey" FOREIGN KEY ("logo_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE RESTRICT;



-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The profile and cover picture and the logo of a page are pictures of the
-- same creator, made for that purpose.
CREATE OR REPLACE FUNCTION "aera_page_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."avatar_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "media"
    WHERE "id" = NEW."avatar_id" AND "creator_id" = NEW."creator_id" AND "purpose" = 'avatar'
  ) THEN
    RAISE EXCEPTION 'Page % can only show a profile picture of its own creator', NEW."creator_id"
      USING ERRCODE = 'AE008';
  END IF;
  IF NEW."cover_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "media"
    WHERE "id" = NEW."cover_id" AND "creator_id" = NEW."creator_id" AND "purpose" = 'cover'
  ) THEN
    RAISE EXCEPTION 'Page % can only show a cover picture of its own creator', NEW."creator_id"
      USING ERRCODE = 'AE008';
  END IF;
  IF NEW."logo_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "media"
    WHERE "id" = NEW."logo_id" AND "creator_id" = NEW."creator_id" AND "purpose"::text = 'logo'
  ) THEN
    RAISE EXCEPTION 'Page % can only show a logo of its own creator', NEW."creator_id"
      USING ERRCODE = 'AE008';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER "pages_media_guard" ON "pages";
CREATE TRIGGER "pages_media_guard"
  BEFORE INSERT OR UPDATE OF "avatar_id", "cover_id", "logo_id", "creator_id" ON "pages"
  FOR EACH ROW EXECUTE FUNCTION "aera_page_media_guard"();
