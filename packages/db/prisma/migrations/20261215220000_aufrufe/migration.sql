-- CreateTable
CREATE TABLE "post_view_days" (
    "post_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL,
    "preview_views" INTEGER NOT NULL,
    CONSTRAINT "post_view_days_pkey" PRIMARY KEY ("post_id","day")
);
-- CreateIndex
CREATE INDEX "post_view_days_creator_id_post_id_idx" ON "post_view_days"("creator_id", "post_id");
-- AddForeignKey
ALTER TABLE "post_view_days" ADD CONSTRAINT "post_view_days_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- AddForeignKey
ALTER TABLE "post_view_days" ADD CONSTRAINT "post_view_days_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Counters only: a day with a row was shown at least once, and the
-- previews are part of the views (F-72).
ALTER TABLE "post_view_days"
  ADD CONSTRAINT "post_view_days_counts"
  CHECK ("views" >= 1 AND "preview_views" >= 0 AND "preview_views" <= "views");
