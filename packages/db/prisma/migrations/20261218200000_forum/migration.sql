-- BAUPLAN §31 part 6a, PRD FO-1 to FO-6, M-13, F-94: the forum of a page,
-- with areas, topics, nested answers and votes.

-- CreateEnum
CREATE TYPE "forum_audience" AS ENUM ('public', 'followers', 'members', 'tiers');

-- CreateEnum
CREATE TYPE "forum_topic_kind" AS ENUM ('text', 'image', 'link', 'poll');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "media_purpose" ADD VALUE 'forum_image';
ALTER TYPE "resource_type" ADD VALUE 'forum';
ALTER TYPE "resource_type" ADD VALUE 'forum_topic';

-- CreateTable
CREATE TABLE "forums" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,
    "read_audience" "forum_audience" NOT NULL,
    "read_tier_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "start_audience" "forum_audience" NOT NULL,
    "start_tier_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "reply_audience" "forum_audience" NOT NULL,
    "reply_tier_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forums_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forum_topics" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "forum_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "as_creator" BOOLEAN NOT NULL,
    "kind" "forum_topic_kind" NOT NULL,
    "title" TEXT,
    "body" TEXT,
    "link_url" TEXT,
    "reply_count" INTEGER NOT NULL DEFAULT 0,
    "last_reply_at" TIMESTAMPTZ(3),
    "votes_up" INTEGER NOT NULL DEFAULT 0,
    "votes_down" INTEGER NOT NULL DEFAULT 0,
    "score" INTEGER NOT NULL DEFAULT 0,
    "popular_rank" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "controversy" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "removed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forum_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forum_topic_media" (
    "topic_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forum_topic_media_pkey" PRIMARY KEY ("topic_id","media_id")
);

-- CreateTable
CREATE TABLE "forum_poll_options" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forum_poll_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forum_poll_votes" (
    "topic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "option_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_poll_votes_pkey" PRIMARY KEY ("topic_id","user_id")
);

-- CreateTable
CREATE TABLE "forum_replies" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "parent_id" UUID,
    "depth" SMALLINT NOT NULL,
    "author_id" UUID NOT NULL,
    "as_creator" BOOLEAN NOT NULL,
    "body" TEXT,
    "reply_count" INTEGER NOT NULL DEFAULT 0,
    "votes_up" INTEGER NOT NULL DEFAULT 0,
    "votes_down" INTEGER NOT NULL DEFAULT 0,
    "score" INTEGER NOT NULL DEFAULT 0,
    "removed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forum_replies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forum_topic_votes" (
    "topic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "value" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_topic_votes_pkey" PRIMARY KEY ("topic_id","user_id")
);

-- CreateTable
CREATE TABLE "forum_reply_votes" (
    "reply_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "value" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_reply_votes_pkey" PRIMARY KEY ("reply_id","user_id")
);

-- CreateIndex
CREATE INDEX "forums_creator_id_position_idx" ON "forums"("creator_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "forums_creator_id_id_key" ON "forums"("creator_id", "id");

-- CreateIndex
CREATE INDEX "forum_topics_forum_id_created_at_idx" ON "forum_topics"("forum_id", "created_at");

-- CreateIndex
CREATE INDEX "forum_topics_creator_id_created_at_idx" ON "forum_topics"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "forum_topics_author_id_idx" ON "forum_topics"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "forum_topics_creator_id_id_key" ON "forum_topics"("creator_id", "id");

-- CreateIndex
CREATE INDEX "forum_topic_media_creator_id_idx" ON "forum_topic_media"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "forum_topic_media_topic_id_position_key" ON "forum_topic_media"("topic_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "forum_topic_media_media_id_key" ON "forum_topic_media"("media_id");

-- CreateIndex
CREATE INDEX "forum_poll_options_creator_id_idx" ON "forum_poll_options"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "forum_poll_options_topic_id_position_key" ON "forum_poll_options"("topic_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "forum_poll_options_id_topic_id_creator_id_key" ON "forum_poll_options"("id", "topic_id", "creator_id");

-- CreateIndex
CREATE INDEX "forum_poll_votes_option_id_idx" ON "forum_poll_votes"("option_id");

-- CreateIndex
CREATE INDEX "forum_poll_votes_user_id_idx" ON "forum_poll_votes"("user_id");

-- CreateIndex
CREATE INDEX "forum_poll_votes_creator_id_idx" ON "forum_poll_votes"("creator_id");

-- CreateIndex
CREATE INDEX "forum_replies_topic_id_parent_id_created_at_idx" ON "forum_replies"("topic_id", "parent_id", "created_at");

-- CreateIndex
CREATE INDEX "forum_replies_parent_id_creator_id_idx" ON "forum_replies"("parent_id", "creator_id");

-- CreateIndex
CREATE INDEX "forum_replies_author_id_idx" ON "forum_replies"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "forum_replies_creator_id_id_key" ON "forum_replies"("creator_id", "id");

-- CreateIndex
CREATE INDEX "forum_topic_votes_user_id_idx" ON "forum_topic_votes"("user_id");

-- CreateIndex
CREATE INDEX "forum_topic_votes_creator_id_idx" ON "forum_topic_votes"("creator_id");

-- CreateIndex
CREATE INDEX "forum_reply_votes_user_id_idx" ON "forum_reply_votes"("user_id");

-- CreateIndex
CREATE INDEX "forum_reply_votes_creator_id_idx" ON "forum_reply_votes"("creator_id");

-- AddForeignKey
ALTER TABLE "forums" ADD CONSTRAINT "forums_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topics" ADD CONSTRAINT "forum_topics_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topics" ADD CONSTRAINT "forum_topics_forum_id_creator_id_fkey" FOREIGN KEY ("forum_id", "creator_id") REFERENCES "forums"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topics" ADD CONSTRAINT "forum_topics_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_media" ADD CONSTRAINT "forum_topic_media_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_media" ADD CONSTRAINT "forum_topic_media_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_media" ADD CONSTRAINT "forum_topic_media_media_id_creator_id_fkey" FOREIGN KEY ("media_id", "creator_id") REFERENCES "media"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_poll_options" ADD CONSTRAINT "forum_poll_options_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_poll_options" ADD CONSTRAINT "forum_poll_options_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_poll_votes" ADD CONSTRAINT "forum_poll_votes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_poll_votes" ADD CONSTRAINT "forum_poll_votes_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_poll_votes" ADD CONSTRAINT "forum_poll_votes_option_id_topic_id_creator_id_fkey" FOREIGN KEY ("option_id", "topic_id", "creator_id") REFERENCES "forum_poll_options"("id", "topic_id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_poll_votes" ADD CONSTRAINT "forum_poll_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_replies" ADD CONSTRAINT "forum_replies_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_replies" ADD CONSTRAINT "forum_replies_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_replies" ADD CONSTRAINT "forum_replies_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_replies" ADD CONSTRAINT "forum_replies_parent_id_creator_id_fkey" FOREIGN KEY ("parent_id", "creator_id") REFERENCES "forum_replies"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_votes" ADD CONSTRAINT "forum_topic_votes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_votes" ADD CONSTRAINT "forum_topic_votes_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topic_votes" ADD CONSTRAINT "forum_topic_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reply_votes" ADD CONSTRAINT "forum_reply_votes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reply_votes" ADD CONSTRAINT "forum_reply_votes_reply_id_creator_id_fkey" FOREIGN KEY ("reply_id", "creator_id") REFERENCES "forum_replies"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reply_votes" ADD CONSTRAINT "forum_reply_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- An area: its name and description as typed; tiers exactly for the
-- audience «Einzelne Stufen».
ALTER TABLE "forums"
  ADD CONSTRAINT "forums_name_valid" CHECK ("aera_clean_text"("name", 60, true)),
  ADD CONSTRAINT "forums_description_valid"
    CHECK ("description" = '' OR "aera_clean_text"("description", 300, true)),
  ADD CONSTRAINT "forums_position_valid" CHECK ("position" >= 0),
  ADD CONSTRAINT "forums_tiers_valid" CHECK (
    "read_tier_ids" IS NOT NULL AND "start_tier_ids" IS NOT NULL AND "reply_tier_ids" IS NOT NULL
    AND (("read_audience" = 'tiers') = (cardinality("read_tier_ids") > 0))
    AND (("start_audience" = 'tiers') = (cardinality("start_tier_ids") > 0))
    AND (("reply_audience" = 'tiers') = (cardinality("reply_tier_ids") > 0))
    AND cardinality("read_tier_ids") <= 50
    AND cardinality("start_tier_ids") <= 50
    AND cardinality("reply_tier_ids") <= 50
    AND array_position("read_tier_ids", NULL) IS NULL
    AND array_position("start_tier_ids", NULL) IS NULL
    AND array_position("reply_tier_ids", NULL) IS NULL);

-- The rank of «Beliebt» (packages/domain, popularRank): the score by its
-- order of magnitude plus the age in units of 12.5 hours.
CREATE FUNCTION "aera_forum_popular_rank"(score integer, created_at timestamptz)
  RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT sign(score)::double precision * log(greatest(abs(score), 1)::double precision)
       + extract(epoch FROM created_at)::double precision / 45000
$$;

-- The rank of «Umstritten» (packages/domain, controversy): many votes, split evenly.
CREATE FUNCTION "aera_forum_controversy"(up integer, down integer)
  RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN up <= 0 OR down <= 0 THEN 0::double precision
              ELSE power((up + down)::double precision,
                         CASE WHEN up > down THEN down::double precision / up
                              ELSE up::double precision / down END)
         END
$$;

-- A topic: its words as typed until deleted, a link only on a link topic,
-- a text on a text topic. Counts never below zero, the score their difference.
ALTER TABLE "forum_topics"
  ADD CONSTRAINT "forum_topics_words_valid" CHECK (
    ("title" IS NULL) = ("removed_at" IS NOT NULL)
    AND ("body" IS NULL) = ("removed_at" IS NOT NULL)
    AND ("title" IS NULL OR "aera_clean_text"("title", 120, true))
    AND ("body" IS NULL OR "body" = '' OR "aera_clean_text"("body", 8000, false))
    AND ("kind" <> 'text' OR "body" IS NULL OR "body" <> '')),
  ADD CONSTRAINT "forum_topics_link_valid" CHECK (
    ("kind" = 'link' AND "removed_at" IS NULL) = ("link_url" IS NOT NULL)
    AND ("link_url" IS NULL
         OR (char_length("link_url") <= 2048 AND "link_url" ~ '^https?://[^[:space:]]+$'))),
  ADD CONSTRAINT "forum_topics_counts_valid" CHECK (
    "reply_count" >= 0 AND "votes_up" >= 0 AND "votes_down" >= 0
    AND "score" = "votes_up" - "votes_down"
    AND ("reply_count" = 0 OR "last_reply_at" IS NOT NULL));

-- An answer: its text as typed until deleted, at most 20 levels deep.
ALTER TABLE "forum_replies"
  ADD CONSTRAINT "forum_replies_body_valid" CHECK (
    ("body" IS NULL) = ("removed_at" IS NOT NULL)
    AND ("body" IS NULL OR "aera_clean_text"("body", 2000, false))),
  ADD CONSTRAINT "forum_replies_depth_valid" CHECK (
    "depth" BETWEEN 0 AND 20 AND ("depth" = 0) = ("parent_id" IS NULL)),
  ADD CONSTRAINT "forum_replies_counts_valid" CHECK (
    "reply_count" >= 0 AND "votes_up" >= 0 AND "votes_down" >= 0
    AND "score" = "votes_up" - "votes_down");

ALTER TABLE "forum_topic_votes"
  ADD CONSTRAINT "forum_topic_votes_value_valid" CHECK ("value" IN (-1, 1));
ALTER TABLE "forum_reply_votes"
  ADD CONSTRAINT "forum_reply_votes_value_valid" CHECK ("value" IN (-1, 1));

ALTER TABLE "forum_topic_media"
  ADD CONSTRAINT "forum_topic_media_position_valid" CHECK ("position" BETWEEN 0 AND 9);

ALTER TABLE "forum_poll_options"
  ADD CONSTRAINT "forum_poll_options_label_valid" CHECK ("aera_clean_text"("label", 100, true)),
  ADD CONSTRAINT "forum_poll_options_position_valid" CHECK ("position" BETWEEN 0 AND 9);

-- A topic starts without answers or votes, ranked by its age. What was
-- written stays: only its deletion changes it, once, and its counts and
-- ranks change only with its answers and votes. It is never removed.
--   AE039  a topic, answer or vote against these rules
CREATE FUNCTION "aera_forum_topic_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Depth 1: a DELETE on this table; deeper: the cascade of a test's cleanup is none.
    RAISE EXCEPTION 'Topic % is never removed; delete its words instead', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."removed_at" IS NOT NULL OR NEW."reply_count" <> 0 OR NEW."last_reply_at" IS NOT NULL
       OR NEW."votes_up" <> 0 OR NEW."votes_down" <> 0 THEN
      RAISE EXCEPTION 'A new topic is neither deleted nor answered nor voted on'
        USING ERRCODE = 'AE039';
    END IF;
    NEW."popular_rank" := "aera_forum_popular_rank"(0, NEW."created_at");
    NEW."controversy" := 0;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."forum_id", NEW."author_id", NEW."as_creator",
      NEW."kind", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."forum_id", OLD."author_id", OLD."as_creator",
      OLD."kind", OLD."created_at") THEN
    RAISE EXCEPTION 'Topic % keeps its area, author and kind', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF OLD."removed_at" IS NOT NULL AND NEW."removed_at" IS DISTINCT FROM OLD."removed_at" THEN
    RAISE EXCEPTION 'Topic % stays deleted', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF NEW."removed_at" IS NULL
     AND (NEW."title", NEW."body", NEW."link_url") IS DISTINCT FROM
         (OLD."title", OLD."body", OLD."link_url") THEN
    RAISE EXCEPTION 'Topic % keeps its words until deleted', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF pg_trigger_depth() < 2
     AND (NEW."reply_count", NEW."last_reply_at", NEW."votes_up", NEW."votes_down",
          NEW."score", NEW."popular_rank", NEW."controversy")
         IS DISTINCT FROM
         (OLD."reply_count", OLD."last_reply_at", OLD."votes_up", OLD."votes_down",
          OLD."score", OLD."popular_rank", OLD."controversy") THEN
    RAISE EXCEPTION 'Topic % counts its answers and votes itself', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_topics_guard" BEFORE INSERT OR UPDATE OR DELETE ON "forum_topics"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_topic_guard"();
CREATE TRIGGER "forum_topics_no_truncate" BEFORE TRUNCATE ON "forum_topics"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- The pictures of a picture topic: ready forum pictures its author sent to
-- the same page. They stay with the topic.
CREATE FUNCTION "aera_forum_topic_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'The pictures of a topic stay as they are' USING ERRCODE = 'AE039';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "forum_topics" t JOIN "media" m
         ON m."id" = NEW."media_id" AND m."creator_id" = t."creator_id"
        WHERE t."id" = NEW."topic_id" AND t."creator_id" = NEW."creator_id"
          AND t."kind" = 'image' AND t."removed_at" IS NULL
          AND m."purpose" = 'forum_image' AND m."status" = 'ready' AND m."deleted_at" IS NULL
          AND m."uploaded_by" = t."author_id"
        FOR SHARE OF t) THEN
    RAISE EXCEPTION 'Topic % takes ready pictures its author sent', NEW."topic_id"
      USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_topic_media_guard" BEFORE INSERT OR UPDATE ON "forum_topic_media"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_topic_media_guard"();

-- The answers of a poll belong to a poll topic and stay as they are.
CREATE FUNCTION "aera_forum_poll_option_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'The answers of a poll stay as they are' USING ERRCODE = 'AE039';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "forum_topics"
                  WHERE "id" = NEW."topic_id" AND "creator_id" = NEW."creator_id"
                    AND "kind" = 'poll' FOR SHARE) THEN
    RAISE EXCEPTION 'Topic % is not a poll', NEW."topic_id" USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_poll_options_guard" BEFORE INSERT OR UPDATE ON "forum_poll_options"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_poll_option_guard"();

-- An answer answers its topic or an answer of the same topic, one level
-- deeper; it starts without answers or votes. What was written stays: only
-- its deletion changes it, once, and its counts change only with its
-- answers and votes. It is never removed.
CREATE FUNCTION "aera_forum_reply_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_depth smallint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Answer % is never removed; delete its text instead', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."removed_at" IS NOT NULL OR NEW."reply_count" <> 0
       OR NEW."votes_up" <> 0 OR NEW."votes_down" <> 0 THEN
      RAISE EXCEPTION 'A new answer is neither deleted nor answered nor voted on'
        USING ERRCODE = 'AE039';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "forum_topics"
                    WHERE "id" = NEW."topic_id" AND "creator_id" = NEW."creator_id"
                      AND "removed_at" IS NULL FOR SHARE) THEN
      RAISE EXCEPTION 'Topic % is deleted', NEW."topic_id" USING ERRCODE = 'AE039';
    END IF;
    IF NEW."parent_id" IS NULL THEN
      IF NEW."depth" <> 0 THEN
        RAISE EXCEPTION 'An answer to the topic has depth 0' USING ERRCODE = 'AE039';
      END IF;
    ELSE
      SELECT "depth" INTO parent_depth FROM "forum_replies"
       WHERE "id" = NEW."parent_id" AND "creator_id" = NEW."creator_id"
         AND "topic_id" = NEW."topic_id" AND "removed_at" IS NULL
       FOR SHARE;
      IF parent_depth IS NULL OR NEW."depth" <> parent_depth + 1 THEN
        RAISE EXCEPTION 'Answer % answers no answer of its topic one level up', NEW."id"
          USING ERRCODE = 'AE039';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."topic_id", NEW."parent_id", NEW."depth",
      NEW."author_id", NEW."as_creator", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."topic_id", OLD."parent_id", OLD."depth",
      OLD."author_id", OLD."as_creator", OLD."created_at") THEN
    RAISE EXCEPTION 'Answer % keeps its place and author', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF OLD."removed_at" IS NOT NULL AND NEW."removed_at" IS DISTINCT FROM OLD."removed_at" THEN
    RAISE EXCEPTION 'Answer % stays deleted', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF NEW."removed_at" IS NULL AND NEW."body" IS DISTINCT FROM OLD."body" THEN
    RAISE EXCEPTION 'Answer % keeps its text until deleted', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF pg_trigger_depth() < 2
     AND (NEW."reply_count", NEW."votes_up", NEW."votes_down", NEW."score")
         IS DISTINCT FROM
         (OLD."reply_count", OLD."votes_up", OLD."votes_down", OLD."score") THEN
    RAISE EXCEPTION 'Answer % counts its answers and votes itself', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_replies_guard" BEFORE INSERT OR UPDATE OR DELETE ON "forum_replies"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_reply_guard"();
CREATE TRIGGER "forum_replies_no_truncate" BEFORE TRUNCATE ON "forum_replies"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A topic and an answer count the answers to them that are not deleted.
CREATE FUNCTION "aera_forum_reply_count"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    delta := 1;
  ELSIF OLD."removed_at" IS NULL AND NEW."removed_at" IS NOT NULL THEN
    delta := -1;
  ELSE
    RETURN NULL;
  END IF;
  UPDATE "forum_topics"
     SET "reply_count" = "reply_count" + delta,
         "last_reply_at" = CASE WHEN delta > 0
                                THEN greatest(coalesce("last_reply_at", NEW."created_at"),
                                              NEW."created_at")
                                ELSE "last_reply_at" END
   WHERE "id" = NEW."topic_id" AND "creator_id" = NEW."creator_id";
  IF NEW."parent_id" IS NOT NULL THEN
    UPDATE "forum_replies" SET "reply_count" = "reply_count" + delta
     WHERE "id" = NEW."parent_id" AND "creator_id" = NEW."creator_id";
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "forum_replies_count" AFTER INSERT OR UPDATE OF "removed_at" ON "forum_replies"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_reply_count"();

-- A vote counts on a topic or an answer that is not deleted; the topic and
-- the answer keep their counts and ranks with every vote given, changed or
-- taken back.
CREATE FUNCTION "aera_forum_topic_vote_count"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid := coalesce(NEW."topic_id", OLD."topic_id");
  owner uuid := coalesce(NEW."creator_id", OLD."creator_id");
  up_delta integer := (CASE WHEN TG_OP <> 'DELETE' AND NEW."value" = 1 THEN 1 ELSE 0 END)
                    - (CASE WHEN TG_OP <> 'INSERT' AND OLD."value" = 1 THEN 1 ELSE 0 END);
  down_delta integer := (CASE WHEN TG_OP <> 'DELETE' AND NEW."value" = -1 THEN 1 ELSE 0 END)
                      - (CASE WHEN TG_OP <> 'INSERT' AND OLD."value" = -1 THEN 1 ELSE 0 END);
BEGIN
  IF TG_OP <> 'DELETE' AND (
       (TG_OP = 'UPDATE' AND (NEW."topic_id", NEW."user_id", NEW."creator_id")
                            IS DISTINCT FROM (OLD."topic_id", OLD."user_id", OLD."creator_id"))
       OR NOT EXISTS (SELECT 1 FROM "forum_topics"
                       WHERE "id" = target AND "creator_id" = owner AND "removed_at" IS NULL)) THEN
    RAISE EXCEPTION 'A vote counts on a topic that is not deleted' USING ERRCODE = 'AE039';
  END IF;
  UPDATE "forum_topics"
     SET "votes_up" = "votes_up" + up_delta,
         "votes_down" = "votes_down" + down_delta,
         "score" = "score" + up_delta - down_delta,
         "popular_rank" = "aera_forum_popular_rank"("score" + up_delta - down_delta, "created_at"),
         "controversy" = "aera_forum_controversy"("votes_up" + up_delta, "votes_down" + down_delta)
   WHERE "id" = target AND "creator_id" = owner;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "forum_topic_votes_count" AFTER INSERT OR UPDATE OR DELETE ON "forum_topic_votes"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_topic_vote_count"();

CREATE FUNCTION "aera_forum_reply_vote_count"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid := coalesce(NEW."reply_id", OLD."reply_id");
  owner uuid := coalesce(NEW."creator_id", OLD."creator_id");
  up_delta integer := (CASE WHEN TG_OP <> 'DELETE' AND NEW."value" = 1 THEN 1 ELSE 0 END)
                    - (CASE WHEN TG_OP <> 'INSERT' AND OLD."value" = 1 THEN 1 ELSE 0 END);
  down_delta integer := (CASE WHEN TG_OP <> 'DELETE' AND NEW."value" = -1 THEN 1 ELSE 0 END)
                      - (CASE WHEN TG_OP <> 'INSERT' AND OLD."value" = -1 THEN 1 ELSE 0 END);
BEGIN
  IF TG_OP <> 'DELETE' AND (
       (TG_OP = 'UPDATE' AND (NEW."reply_id", NEW."user_id", NEW."creator_id")
                            IS DISTINCT FROM (OLD."reply_id", OLD."user_id", OLD."creator_id"))
       OR NOT EXISTS (SELECT 1 FROM "forum_replies"
                       WHERE "id" = target AND "creator_id" = owner AND "removed_at" IS NULL)) THEN
    RAISE EXCEPTION 'A vote counts on an answer that is not deleted' USING ERRCODE = 'AE039';
  END IF;
  UPDATE "forum_replies"
     SET "votes_up" = "votes_up" + up_delta,
         "votes_down" = "votes_down" + down_delta,
         "score" = "score" + up_delta - down_delta
   WHERE "id" = target AND "creator_id" = owner;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "forum_reply_votes_count" AFTER INSERT OR UPDATE OR DELETE ON "forum_reply_votes"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_reply_vote_count"();

-- The lists: an area's topics by each order, and those without answers.
CREATE INDEX "forum_topics_popular_idx" ON "forum_topics"("forum_id", "popular_rank" DESC)
  WHERE "removed_at" IS NULL;
CREATE INDEX "forum_topics_score_idx" ON "forum_topics"("forum_id", "score" DESC)
  WHERE "removed_at" IS NULL;
CREATE INDEX "forum_topics_creator_popular_idx" ON "forum_topics"("creator_id", "popular_rank" DESC)
  WHERE "removed_at" IS NULL;

-- The platform switch of the forum (A-9), on.
INSERT INTO "feature_flags" ("key", "enabled", "description", "updated_at") VALUES
  ('forum', true, 'Im Forum schreiben', now())
ON CONFLICT ("key") DO NOTHING;
