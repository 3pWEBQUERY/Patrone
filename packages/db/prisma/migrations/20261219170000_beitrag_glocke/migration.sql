-- The bell's news of a post (F-97): due at publication, then at the end of early access.
-- CreateTable
CREATE TABLE "post_notices" (
    "post_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "next_at" TIMESTAMPTZ(3),
    "done_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "post_notices_pkey" PRIMARY KEY ("post_id")
);
-- CreateIndex
CREATE INDEX "post_notices_creator_id_idx" ON "post_notices"("creator_id");
-- CreateIndex
CREATE INDEX "post_notices_next_at_idx" ON "post_notices"("next_at");
-- CreateIndex
CREATE UNIQUE INDEX "post_notices_post_id_creator_id_key" ON "post_notices"("post_id", "creator_id");
-- AddForeignKey
ALTER TABLE "post_notices" ADD CONSTRAINT "post_notices_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- AddForeignKey
ALTER TABLE "post_notices" ADD CONSTRAINT "post_notices_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Waiting for its next round, or done: never both, never neither.
ALTER TABLE "post_notices" ADD CONSTRAINT "post_notices_state_valid"
  CHECK (num_nonnulls("next_at", "done_at") = 1);

-- Posts that went out before the bell are told already: saving one again
-- must not tell anyone of it as new. A post still scheduled for later is
-- told when it goes live (the worker's sweep finds it); a draft that never
-- went live has no row until it does.
INSERT INTO "post_notices" ("post_id", "creator_id", "next_at", "done_at")
SELECT "id", "creator_id",
       CASE WHEN "status" = 'scheduled' AND "publish_at" > now() THEN "publish_at" END,
       CASE WHEN "status" = 'scheduled' AND "publish_at" > now() THEN NULL ELSE now() END
  FROM "posts"
 WHERE "status" <> 'draft' OR "published_at" <= now();
