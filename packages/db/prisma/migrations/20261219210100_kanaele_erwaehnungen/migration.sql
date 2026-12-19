-- Mentions with «@» in channels, and the bell for channels (F-98, part 7b).

-- AlterTable
ALTER TABLE "bell_items" ADD COLUMN     "channel_id" UUID,
ADD COLUMN     "channel_mention_id" UUID,
ADD COLUMN     "channel_message_id" UUID;

-- CreateTable
CREATE TABLE "channel_mentions" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "user_id" UUID,
    "author_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "channel_mentions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "channel_mentions_message_id_channel_id_creator_id_idx" ON "channel_mentions"("message_id", "channel_id", "creator_id");

-- CreateIndex
CREATE INDEX "channel_mentions_user_id_idx" ON "channel_mentions"("user_id");

-- CreateIndex
CREATE INDEX "channel_mentions_author_id_idx" ON "channel_mentions"("author_id");

-- CreateIndex
CREATE INDEX "channel_mentions_creator_id_idx" ON "channel_mentions"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_mentions_id_creator_id_key" ON "channel_mentions"("id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_channel_id_creator_id_idx" ON "bell_items"("channel_id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_channel_message_id_channel_id_creator_id_idx" ON "bell_items"("channel_message_id", "channel_id", "creator_id");

-- CreateIndex
CREATE INDEX "bell_items_channel_mention_id_creator_id_idx" ON "bell_items"("channel_mention_id", "creator_id");

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_channel_id_creator_id_fkey" FOREIGN KEY ("channel_id", "creator_id") REFERENCES "channels"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_channel_message_id_channel_id_creator_id_fkey" FOREIGN KEY ("channel_message_id", "channel_id", "creator_id") REFERENCES "channel_messages"("id", "channel_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_channel_mention_id_creator_id_fkey" FOREIGN KEY ("channel_mention_id", "creator_id") REFERENCES "channel_mentions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_mentions" ADD CONSTRAINT "channel_mentions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_mentions" ADD CONSTRAINT "channel_mentions_message_id_channel_id_creator_id_fkey" FOREIGN KEY ("message_id", "channel_id", "creator_id") REFERENCES "channel_messages"("id", "channel_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_mentions" ADD CONSTRAINT "channel_mentions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_mentions" ADD CONSTRAINT "channel_mentions_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules ───────────────────────────────────────────────────────────────

-- The name as the text holds it after «@»: one line, 1 to 60 characters.
ALTER TABLE "channel_mentions" ADD CONSTRAINT "channel_mentions_label_valid"
  CHECK ("aera_clean_text"("label", 60, true));

-- Nobody mentions themselves.
ALTER TABLE "channel_mentions" ADD CONSTRAINT "channel_mentions_not_self"
  CHECK ("user_id" IS NULL OR "user_id" <> "author_id");

-- A mention is written by whoever wrote the message, while it stands, and
-- never changed afterwards (AE040, as the channels' other rules).
CREATE FUNCTION "aera_channel_mention_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A mention is not changed' USING ERRCODE = 'AE040';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "channel_messages"
        WHERE "id" = NEW."message_id" AND "channel_id" = NEW."channel_id"
          AND "creator_id" = NEW."creator_id" AND "author_id" = NEW."author_id"
          AND "removed_at" IS NULL
        FOR SHARE) THEN
    RAISE EXCEPTION 'Mention % is not in a standing message of its author', NEW."id"
      USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_mentions_guard" BEFORE INSERT OR UPDATE ON "channel_mentions"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_mention_guard"();

-- Each kind of the bell points to its one thing, and its key names that
-- thing; the two kinds of channels join the five there were.
ALTER TABLE "bell_items" DROP CONSTRAINT "bell_items_target_valid";
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_target_valid" CHECK (
  CASE "kind"
    WHEN 'forum_reply' THEN
      "topic_id" IS NOT NULL
      AND num_nonnulls("mention_id", "post_id", "broadcast_id", "conversation_id",
                       "channel_id", "channel_message_id", "channel_mention_id") = 0
      AND "key" = 'forum_reply:' || "topic_id"
    WHEN 'forum_mention' THEN
      "topic_id" IS NOT NULL AND "mention_id" IS NOT NULL
      AND num_nonnulls("post_id", "broadcast_id", "conversation_id",
                       "channel_id", "channel_message_id", "channel_mention_id") = 0
      AND "key" = 'forum_mention:' || "mention_id"
    WHEN 'new_post' THEN
      "post_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "broadcast_id", "conversation_id",
                       "channel_id", "channel_message_id", "channel_mention_id") = 0
      AND "key" = 'new_post:' || "post_id"
    WHEN 'broadcast' THEN
      "broadcast_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "post_id", "conversation_id",
                       "channel_id", "channel_message_id", "channel_mention_id") = 0
      AND "key" = 'broadcast:' || "broadcast_id"
    WHEN 'inbox_answer' THEN
      "conversation_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "post_id", "broadcast_id",
                       "channel_id", "channel_message_id", "channel_mention_id") = 0
      AND "key" = 'inbox_answer:' || "conversation_id"
    WHEN 'channel_mention' THEN
      "channel_id" IS NOT NULL AND "channel_message_id" IS NOT NULL
      AND "channel_mention_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "post_id", "broadcast_id",
                       "conversation_id") = 0
      AND "key" = 'channel_mention:' || "channel_mention_id"
    WHEN 'channel_reply' THEN
      "channel_id" IS NOT NULL AND "channel_message_id" IS NOT NULL
      AND num_nonnulls("topic_id", "mention_id", "post_id", "broadcast_id",
                       "conversation_id", "channel_mention_id") = 0
      AND "key" = 'channel_reply:' || "channel_message_id"
    ELSE false
  END
);
