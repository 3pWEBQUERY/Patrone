-- CreateTable
CREATE TABLE "forum_topic_follows" (
    "creator_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "following" BOOLEAN NOT NULL,
    "seen_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_topic_follows_pkey" PRIMARY KEY ("topic_id","user_id")
);

-- CreateTable
CREATE TABLE "forum_topic_saves" (
    "creator_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_topic_saves_pkey" PRIMARY KEY ("topic_id","user_id")
);

-- CreateIndex
CREATE INDEX "forum_topic_follows_creator_id_user_id_idx" ON "forum_topic_follows"("creator_id", "user_id");

-- CreateIndex
CREATE INDEX "forum_topic_follows_user_id_idx" ON "forum_topic_follows"("user_id");

-- CreateIndex
CREATE INDEX "forum_topic_saves_creator_id_user_id_saved_at_idx" ON "forum_topic_saves"("creator_id", "user_id", "saved_at");

-- CreateIndex
CREATE INDEX "forum_topic_saves_user_id_idx" ON "forum_topic_saves"("user_id");

-- AddForeignKey
ALTER TABLE "forum_topic_follows" ADD CONSTRAINT "forum_topic_follows_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_follows" ADD CONSTRAINT "forum_topic_follows_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_follows" ADD CONSTRAINT "forum_topic_follows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_saves" ADD CONSTRAINT "forum_topic_saves_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_saves" ADD CONSTRAINT "forum_topic_saves_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_saves" ADD CONSTRAINT "forum_topic_saves_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Rules ───────────────────────────────────────────────────────────────

-- Seen no earlier than followed.
ALTER TABLE "forum_topic_follows" ADD CONSTRAINT "forum_topic_follows_seen_valid"
  CHECK ("seen_at" >= "created_at");

-- A follow or a saved topic stays with its page, topic and person.
CREATE FUNCTION "aera_forum_topic_mark_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."creator_id" <> OLD."creator_id" OR NEW."topic_id" <> OLD."topic_id"
     OR NEW."user_id" <> OLD."user_id" THEN
    RAISE EXCEPTION 'A follow stays with its topic and person' USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_topic_follows_fixed" BEFORE UPDATE ON "forum_topic_follows"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_topic_mark_fixed"();

CREATE TRIGGER "forum_topic_saves_fixed" BEFORE UPDATE ON "forum_topic_saves"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_topic_mark_fixed"();
