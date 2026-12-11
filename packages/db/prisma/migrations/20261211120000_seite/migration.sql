-- CreateEnum
CREATE TYPE "page_section_kind" AS ENUM ('about', 'membership', 'posts', 'shop', 'tips', 'courses', 'forum');

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "about" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "tagline" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "page_sections" (
    "creator_id" UUID NOT NULL,
    "kind" "page_section_kind" NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_sections_pkey" PRIMARY KEY ("creator_id","kind")
);

-- CreateIndex
CREATE UNIQUE INDEX "page_sections_creator_id_position_key" ON "page_sections"("creator_id", "position");

-- AddForeignKey
ALTER TABLE "page_sections" ADD CONSTRAINT "page_sections_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "pages"("creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The description is one line under the name; «Über mich» is free text.
ALTER TABLE "pages"
  ADD CONSTRAINT "pages_tagline_length"
    CHECK (btrim("tagline") = "tagline" AND char_length("tagline") <= 140
           AND position(E'\n' IN "tagline") = 0 AND position(E'\r' IN "tagline") = 0),
  ADD CONSTRAINT "pages_about_length" CHECK (char_length("about") <= 1200);

ALTER TABLE "page_sections"
  ADD CONSTRAINT "page_sections_position_positive" CHECK ("position" >= 0);
