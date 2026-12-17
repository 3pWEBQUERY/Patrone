-- ── Hidden sections of a page (BAUPLAN §32 part 1, F-91 point 4) ─────

-- AlterTable
ALTER TABLE "page_sections" ADD COLUMN "hidden" BOOLEAN NOT NULL DEFAULT false;
