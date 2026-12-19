-- Up to four pictures per channel message (F-98), checked as in the forum.

-- CreateTable
CREATE TABLE "channel_message_media" (
    "message_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_message_media_pkey" PRIMARY KEY ("message_id","media_id")
);

-- CreateIndex
CREATE INDEX "channel_message_media_creator_id_idx" ON "channel_message_media"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_message_media_message_id_position_key" ON "channel_message_media"("message_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "channel_message_media_media_id_key" ON "channel_message_media"("media_id");

-- AddForeignKey
ALTER TABLE "channel_message_media" ADD CONSTRAINT "channel_message_media_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_message_media" ADD CONSTRAINT "channel_message_media_message_id_channel_id_creator_id_fkey" FOREIGN KEY ("message_id", "channel_id", "creator_id") REFERENCES "channel_messages"("id", "channel_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_message_media" ADD CONSTRAINT "channel_message_media_media_id_creator_id_fkey" FOREIGN KEY ("media_id", "creator_id") REFERENCES "media"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Four places at most.
ALTER TABLE "channel_message_media"
  ADD CONSTRAINT "channel_message_media_position_valid" CHECK ("position" BETWEEN 0 AND 3);

-- A message may now be pictures alone: its text is empty then, never
-- missing (missing still means deleted).
ALTER TABLE "channel_messages" DROP CONSTRAINT "channel_messages_body_valid";
ALTER TABLE "channel_messages"
  ADD CONSTRAINT "channel_messages_body_valid" CHECK (
    ("body" IS NULL) = ("removed_at" IS NOT NULL)
    AND ("body" IS NULL OR "body" = '' OR "aera_clean_text"("body", 2000, false)));

-- The pictures of a message: ready channel pictures its author sent to the
-- same page, put there while the message stands. They stay with it.
--   AE040  a channel message against these rules
CREATE FUNCTION "aera_channel_message_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'The pictures of a message stay as they are' USING ERRCODE = 'AE040';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "channel_messages" c JOIN "media" m
         ON m."id" = NEW."media_id" AND m."creator_id" = c."creator_id"
        WHERE c."id" = NEW."message_id" AND c."channel_id" = NEW."channel_id"
          AND c."creator_id" = NEW."creator_id" AND c."removed_at" IS NULL
          AND m."purpose" = 'channel_image' AND m."status" = 'ready' AND m."deleted_at" IS NULL
          AND m."uploaded_by" = c."author_id"
        FOR SHARE OF c) THEN
    RAISE EXCEPTION 'Message % takes ready pictures its author sent', NEW."message_id"
      USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_message_media_guard" BEFORE INSERT OR UPDATE OR DELETE ON "channel_message_media"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_message_media_guard"();
CREATE TRIGGER "channel_message_media_no_truncate" BEFORE TRUNCATE ON "channel_message_media"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A message without text shows pictures: checked when the transaction
-- ends, since its pictures are written after it.
CREATE FUNCTION "aera_channel_message_says_something"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM "channel_messages" c
        WHERE c."id" = NEW."id" AND c."body" = ''
          AND NOT EXISTS (SELECT 1 FROM "channel_message_media" p WHERE p."message_id" = c."id")) THEN
    RAISE EXCEPTION 'Message % has neither text nor pictures', NEW."id" USING ERRCODE = 'AE040';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "channel_messages_say_something"
  AFTER INSERT OR UPDATE OF "body" ON "channel_messages"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_message_says_something"();
