-- CreateEnum
CREATE TYPE "collection_kind" AS ENUM ('collection', 'series');

-- AlterTable
ALTER TABLE "collections" ADD COLUMN     "kind" "collection_kind" NOT NULL DEFAULT 'collection';

-- AlterTable
ALTER TABLE "collection_posts" ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "collection_posts_collection_id_position_idx" ON "collection_posts"("collection_id", "position");


-- ── Series (I-5, F-47) ────────────────────────────────────────────────

-- The posts already in a collection keep the order they were added in.
UPDATE "collection_posts" AS cp
SET "position" = ranked.position
FROM (
  SELECT "collection_id", "post_id",
         (row_number() OVER (PARTITION BY "collection_id" ORDER BY "created_at", "post_id") - 1)::int AS position
  FROM "collection_posts"
) AS ranked
WHERE cp."collection_id" = ranked."collection_id" AND cp."post_id" = ranked."post_id";

ALTER TABLE "collection_posts"
  ADD CONSTRAINT "collection_posts_position_valid" CHECK ("position" >= 0);
