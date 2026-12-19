
-- CreateEnum
CREATE TYPE "bell_kind" AS ENUM ('forum_reply', 'forum_mention', 'new_post', 'broadcast', 'inbox_answer');

-- CreateTable
CREATE TABLE "bell_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "kind" "bell_kind" NOT NULL,
    "key" TEXT NOT NULL,
    "topic_id" UUID,
    "mention_id" UUID,
    "post_id" UUID,
    "broadcast_id" UUID,
    "conversation_id" UUID,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bell_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bell_items_user_id_at_idx" ON "bell_items"("user_id", "at");

-- CreateIndex
CREATE INDEX "bell_items_creator_id_user_id_idx" ON "bell_items"("creator_id", "user_id");

-- CreateIndex
CREATE INDEX "bell_items_topic_id_creator_id_idx" ON "bell_items"("topic_id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_mention_id_creator_id_idx" ON "bell_items"("mention_id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_post_id_creator_id_idx" ON "bell_items"("post_id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_broadcast_id_creator_id_idx" ON "bell_items"("broadcast_id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_conversation_id_creator_id_idx" ON "bell_items"("conversation_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "bell_items_user_id_key_key" ON "bell_items"("user_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "forum_mentions_id_creator_id_key" ON "forum_mentions"("id", "creator_id");

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_mention_id_creator_id_fkey" FOREIGN KEY ("mention_id", "creator_id") REFERENCES "forum_mentions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_broadcast_id_creator_id_fkey" FOREIGN KEY ("broadcast_id", "creator_id") REFERENCES "broadcasts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_conversation_id_creator_id_fkey" FOREIGN KEY ("conversation_id", "creator_id") REFERENCES "conversations"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Rules ───────────────────────────────────────────────────────────────

-- Each kind points to its one thing, and its key names that thing: a second
-- row about the same thing for the same person cannot arise.
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_target_valid" CHECK (
  CASE "kind"
    WHEN 'forum_reply' THEN
      "topic_id" IS NOT NULL
      AND num_nonnulls("mention_id", "post_id", "broadcast_id", "conversation_id") = 0
      AND "key" = 'forum_reply:' || "topic_id"
    WHEN 'forum_mention' THEN
      "topic_id" IS NOT NULL AND "mention_id" IS NOT NULL
      AND num_nonnulls("post_id", "broadcast_id", "conversation_id") = 0
      AND "key" = 'forum_mention:' || "mention_id"
    WHEN 'new_post' THEN
      "post_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "broadcast_id", "conversation_id") = 0
      AND "key" = 'new_post:' || "post_id"
    WHEN 'broadcast' THEN
      "broadcast_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "post_id", "conversation_id") = 0
      AND "key" = 'broadcast:' || "broadcast_id"
    WHEN 'inbox_answer' THEN
      "conversation_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "post_id", "broadcast_id") = 0
      AND "key" = 'inbox_answer:' || "conversation_id"
    ELSE false
  END
);

-- What happened is never before the row, nor read before it.
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_times_valid"
  CHECK ("at" >= "created_at" AND ("read_at" IS NULL OR "read_at" >= "created_at"));
