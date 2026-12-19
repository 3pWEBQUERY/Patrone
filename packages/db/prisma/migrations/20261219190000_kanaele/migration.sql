-- BAUPLAN §31 part 7a, PRD C-1 and C-2, F-98: the chat channels of a page,
-- with messages, threads one level deep and what each person last read.

-- AlterEnum
ALTER TYPE "area" ADD VALUE 'channels';

-- AlterEnum
ALTER TYPE "page_section_kind" ADD VALUE 'channels';

-- AlterEnum
ALTER TYPE "resource_type" ADD VALUE 'channel';

-- CreateTable
CREATE TABLE "channels" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,
    "read_audience" "forum_audience" NOT NULL,
    "read_tier_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "write_audience" "forum_audience" NOT NULL,
    "write_tier_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "last_message_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_messages" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "parent_id" UUID,
    "author_id" UUID NOT NULL,
    "as_creator" BOOLEAN NOT NULL,
    "body" TEXT,
    "reply_count" INTEGER NOT NULL DEFAULT 0,
    "last_reply_at" TIMESTAMPTZ(3),
    "edited_at" TIMESTAMPTZ(3),
    "removed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_reads" (
    "channel_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "channel_reads_pkey" PRIMARY KEY ("channel_id","user_id")
);

-- CreateIndex
CREATE INDEX "channels_creator_id_position_idx" ON "channels"("creator_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "channels_creator_id_id_key" ON "channels"("creator_id", "id");

-- CreateIndex
CREATE INDEX "channel_messages_channel_id_parent_id_created_at_idx" ON "channel_messages"("channel_id", "parent_id", "created_at");

-- CreateIndex
CREATE INDEX "channel_messages_parent_id_created_at_idx" ON "channel_messages"("parent_id", "created_at");

-- CreateIndex
CREATE INDEX "channel_messages_author_id_idx" ON "channel_messages"("author_id");

-- CreateIndex
CREATE INDEX "channel_messages_creator_id_idx" ON "channel_messages"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_messages_creator_id_id_key" ON "channel_messages"("creator_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_messages_id_channel_id_creator_id_key" ON "channel_messages"("id", "channel_id", "creator_id");

-- CreateIndex
CREATE INDEX "channel_reads_user_id_idx" ON "channel_reads"("user_id");

-- CreateIndex
CREATE INDEX "channel_reads_creator_id_idx" ON "channel_reads"("creator_id");

-- AddForeignKey
ALTER TABLE "channels" ADD CONSTRAINT "channels_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_messages" ADD CONSTRAINT "channel_messages_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_messages" ADD CONSTRAINT "channel_messages_channel_id_creator_id_fkey" FOREIGN KEY ("channel_id", "creator_id") REFERENCES "channels"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_messages" ADD CONSTRAINT "channel_messages_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_messages" ADD CONSTRAINT "channel_messages_parent_id_channel_id_creator_id_fkey" FOREIGN KEY ("parent_id", "channel_id", "creator_id") REFERENCES "channel_messages"("id", "channel_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_channel_id_creator_id_fkey" FOREIGN KEY ("channel_id", "creator_id") REFERENCES "channels"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- A channel: its name and description as typed; tiers exactly for the
-- audience «Einzelne Stufen».
ALTER TABLE "channels"
  ADD CONSTRAINT "channels_name_valid" CHECK ("aera_clean_text"("name", 60, true)),
  ADD CONSTRAINT "channels_description_valid"
    CHECK ("description" = '' OR "aera_clean_text"("description", 300, true)),
  ADD CONSTRAINT "channels_position_valid" CHECK ("position" >= 0),
  ADD CONSTRAINT "channels_tiers_valid" CHECK (
    "read_tier_ids" IS NOT NULL AND "write_tier_ids" IS NOT NULL
    AND (("read_audience" = 'tiers') = (cardinality("read_tier_ids") > 0))
    AND (("write_audience" = 'tiers') = (cardinality("write_tier_ids") > 0))
    AND cardinality("read_tier_ids") <= 50
    AND cardinality("write_tier_ids") <= 50
    AND array_position("read_tier_ids", NULL) IS NULL
    AND array_position("write_tier_ids", NULL) IS NULL);

-- A message: its text as typed until deleted, edited after it was written,
-- its answers never below zero.
ALTER TABLE "channel_messages"
  ADD CONSTRAINT "channel_messages_body_valid" CHECK (
    ("body" IS NULL) = ("removed_at" IS NOT NULL)
    AND ("body" IS NULL OR "aera_clean_text"("body", 2000, false))),
  ADD CONSTRAINT "channel_messages_times_valid" CHECK (
    ("edited_at" IS NULL OR "edited_at" >= "created_at")
    AND ("removed_at" IS NULL OR "removed_at" >= "created_at")),
  ADD CONSTRAINT "channel_messages_counts_valid" CHECK (
    "reply_count" >= 0
    AND ("reply_count" = 0 OR "last_reply_at" IS NOT NULL)
    AND ("parent_id" IS NULL OR ("reply_count" = 0 AND "last_reply_at" IS NULL)));

-- A message stands in its channel or answers a message of the same channel
-- that stands there and is not deleted: threads are one level deep. It
-- starts neither edited, deleted nor answered. Its place and author stay;
-- its text changes only with a new time of editing, or once, when it is
-- deleted; its counts change only with its answers. It is never removed.
--   AE040  a channel message against these rules
CREATE FUNCTION "aera_channel_message_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Message % is never removed; delete its text instead', OLD."id"
      USING ERRCODE = 'AE040';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."removed_at" IS NOT NULL OR NEW."edited_at" IS NOT NULL
       OR NEW."reply_count" <> 0 OR NEW."last_reply_at" IS NOT NULL THEN
      RAISE EXCEPTION 'A new message is neither edited nor deleted nor answered'
        USING ERRCODE = 'AE040';
    END IF;
    IF NEW."parent_id" IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM "channel_messages"
          WHERE "id" = NEW."parent_id" AND "channel_id" = NEW."channel_id"
            AND "creator_id" = NEW."creator_id" AND "parent_id" IS NULL
            AND "removed_at" IS NULL
          FOR SHARE) THEN
      RAISE EXCEPTION 'Message % answers no message that stands in its channel', NEW."id"
        USING ERRCODE = 'AE040';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."channel_id", NEW."parent_id", NEW."author_id",
      NEW."as_creator", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."channel_id", OLD."parent_id", OLD."author_id",
      OLD."as_creator", OLD."created_at") THEN
    RAISE EXCEPTION 'Message % keeps its place and author', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  IF OLD."removed_at" IS NOT NULL
     AND (NEW."removed_at", NEW."edited_at") IS DISTINCT FROM (OLD."removed_at", OLD."edited_at") THEN
    RAISE EXCEPTION 'Message % stays deleted', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  IF NEW."removed_at" IS NULL THEN
    IF NEW."edited_at" IS DISTINCT FROM OLD."edited_at"
       AND (NEW."edited_at" IS NULL
            OR NEW."edited_at" <= coalesce(OLD."edited_at", OLD."created_at")) THEN
      RAISE EXCEPTION 'Message % is edited later than before', OLD."id" USING ERRCODE = 'AE040';
    END IF;
    IF NEW."body" IS DISTINCT FROM OLD."body" AND NEW."edited_at" IS NOT DISTINCT FROM OLD."edited_at" THEN
      RAISE EXCEPTION 'Message % changes its text only when edited', OLD."id"
        USING ERRCODE = 'AE040';
    END IF;
  ELSIF NEW."edited_at" IS DISTINCT FROM OLD."edited_at" THEN
    RAISE EXCEPTION 'Message % is deleted, not edited', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  IF pg_trigger_depth() < 2
     AND (NEW."reply_count", NEW."last_reply_at") IS DISTINCT FROM
         (OLD."reply_count", OLD."last_reply_at") THEN
    RAISE EXCEPTION 'Message % counts its answers itself', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_messages_guard" BEFORE INSERT OR UPDATE OR DELETE ON "channel_messages"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_message_guard"();
CREATE TRIGGER "channel_messages_no_truncate" BEFORE TRUNCATE ON "channel_messages"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A message counts for its thread while it is not deleted, and every new
-- one is the channel's newest.
CREATE FUNCTION "aera_channel_message_count"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    delta := 1;
    UPDATE "channels"
       SET "last_message_at" = greatest(coalesce("last_message_at", NEW."created_at"),
                                        NEW."created_at")
     WHERE "id" = NEW."channel_id" AND "creator_id" = NEW."creator_id";
  ELSIF OLD."removed_at" IS NULL AND NEW."removed_at" IS NOT NULL THEN
    delta := -1;
  ELSE
    RETURN NULL;
  END IF;
  IF NEW."parent_id" IS NOT NULL THEN
    UPDATE "channel_messages"
       SET "reply_count" = "reply_count" + delta,
           "last_reply_at" = CASE WHEN delta > 0
                                  THEN greatest(coalesce("last_reply_at", NEW."created_at"),
                                                NEW."created_at")
                                  ELSE "last_reply_at" END
     WHERE "id" = NEW."parent_id" AND "creator_id" = NEW."creator_id";
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "channel_messages_count" AFTER INSERT OR UPDATE OF "removed_at" ON "channel_messages"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_message_count"();

-- What a person read never goes back: a late request keeps the later time.
CREATE FUNCTION "aera_channel_read_forward"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."channel_id", NEW."user_id", NEW."creator_id")
     IS DISTINCT FROM (OLD."channel_id", OLD."user_id", OLD."creator_id") THEN
    RAISE EXCEPTION 'A reading keeps its channel and person' USING ERRCODE = 'AE040';
  END IF;
  NEW."read_at" := greatest(OLD."read_at", NEW."read_at");
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_reads_forward" BEFORE UPDATE ON "channel_reads"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_read_forward"();

-- A channel's messages, newest first, and the answers of a thread.
CREATE INDEX "channel_messages_channel_newest_idx"
  ON "channel_messages"("channel_id", "created_at" DESC, "id" DESC) WHERE "parent_id" IS NULL;

-- The platform switch of the channels (A-9), on.
INSERT INTO "feature_flags" ("key", "enabled", "description", "updated_at") VALUES
  ('channels', true, 'In Kanälen schreiben', now())
ON CONFLICT ("key") DO NOTHING;
