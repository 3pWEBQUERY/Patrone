-- CreateTable
CREATE TABLE "forum_mentions" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "reply_id" UUID,
    "user_id" UUID,
    "author_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_mentions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "forum_mentions_topic_id_creator_id_idx" ON "forum_mentions"("topic_id", "creator_id");

-- CreateIndex
CREATE INDEX "forum_mentions_reply_id_topic_id_creator_id_idx" ON "forum_mentions"("reply_id", "topic_id", "creator_id");

-- CreateIndex
CREATE INDEX "forum_mentions_creator_id_user_id_created_at_idx" ON "forum_mentions"("creator_id", "user_id", "created_at");

-- CreateIndex
CREATE INDEX "forum_mentions_user_id_idx" ON "forum_mentions"("user_id");

-- CreateIndex
CREATE INDEX "forum_mentions_author_id_idx" ON "forum_mentions"("author_id");

-- AddForeignKey
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_reply_id_topic_id_creator_id_fkey" FOREIGN KEY ("reply_id", "topic_id", "creator_id") REFERENCES "forum_replies"("id", "topic_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules ───────────────────────────────────────────────────────────────

-- The name as the text holds it after «@»: one line, 1 to 60 characters.
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_label_valid"
  CHECK ("aera_clean_text"("label", 60, true));

-- Nobody mentions themselves.
ALTER TABLE "forum_mentions" ADD CONSTRAINT "forum_mentions_not_self"
  CHECK ("user_id" IS NULL OR "user_id" <> "author_id");

-- A mention is written with what it is in and never changed.
CREATE FUNCTION "aera_forum_mention_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A mention is not changed' USING ERRCODE = 'AE039';
END;
$$;

CREATE TRIGGER "forum_mentions_fixed" BEFORE UPDATE ON "forum_mentions"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_mention_fixed"();
