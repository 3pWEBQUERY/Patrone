-- AlterTable: whether the page is live (MB-8), and what search engines show
-- of it (S-6). A page is a draft its team sees until it is published.
ALTER TABLE "pages"
  ADD COLUMN "published_at" TIMESTAMPTZ(3),
  ADD COLUMN "seo_title" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "seo_description" TEXT NOT NULL DEFAULT '';

-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- One line each, trimmed; empty means the name and the description of the
-- page are used.
ALTER TABLE "pages"
  ADD CONSTRAINT "pages_seo_title_valid"
    CHECK (btrim("seo_title") = "seo_title" AND char_length("seo_title") <= 70
           AND position(E'\n' IN "seo_title") = 0 AND position(E'\r' IN "seo_title") = 0),
  ADD CONSTRAINT "pages_seo_description_valid"
    CHECK (btrim("seo_description") = "seo_description" AND char_length("seo_description") <= 160
           AND position(E'\n' IN "seo_description") = 0
           AND position(E'\r' IN "seo_description") = 0);
