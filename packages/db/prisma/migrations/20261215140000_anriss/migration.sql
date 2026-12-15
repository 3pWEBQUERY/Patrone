-- CreateEnum
CREATE TYPE "teaser_length" AS ENUM ('none', 'short', 'long');

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "glass_teaser" "teaser_length" NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "glass_teaser" "teaser_length";


-- ── Length of the teaser (F-44) ───────────────────────────────────────

-- A post with its own glass keeps showing no teaser, as before.
UPDATE "posts" SET "glass_teaser" = 'none' WHERE "glass_strength" IS NOT NULL;

-- A post's own glass is whole or absent, the teaser with it.
ALTER TABLE "posts" DROP CONSTRAINT "posts_glass_whole";
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_glass_whole"
    CHECK (num_nulls("glass_strength", "glass_show_title", "glass_show_date",
                     "glass_show_media_count", "glass_show_duration",
                     "glass_show_file_details", "glass_text", "glass_teaser") IN (0, 8));
