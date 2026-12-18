-- Forum, part 6b-1 (§31, F-94 point 3, F-95): labels, «Ankündigung»,
-- pinning, closing, «Beantwortet» and the rules of the forum.

-- AlterTable
ALTER TABLE "forum_topics" ADD COLUMN     "announcement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "answer_reply_id" UUID,
ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "label_id" UUID,
ADD COLUMN     "pinned_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "forum_settings" (
    "creator_id" UUID NOT NULL,
    "rules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_settings_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "forum_labels" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forum_labels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "forum_labels_creator_id_position_idx" ON "forum_labels"("creator_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "forum_labels_creator_id_id_key" ON "forum_labels"("creator_id", "id");

-- CreateIndex
CREATE INDEX "forum_topics_label_id_creator_id_idx" ON "forum_topics"("label_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "forum_topics_answer_reply_id_creator_id_key" ON "forum_topics"("answer_reply_id", "creator_id");

-- AddForeignKey
ALTER TABLE "forum_topics" ADD CONSTRAINT "forum_topics_label_id_creator_id_fkey" FOREIGN KEY ("label_id", "creator_id") REFERENCES "forum_labels"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_topics" ADD CONSTRAINT "forum_topics_answer_reply_id_creator_id_fkey" FOREIGN KEY ("answer_reply_id", "creator_id") REFERENCES "forum_replies"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_settings" ADD CONSTRAINT "forum_settings_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_labels" ADD CONSTRAINT "forum_labels_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The rules: up to 10, each one line of 1 to 200 characters as typed.
-- A standard SQL body binds its names when created, so a restore finds them.
CREATE FUNCTION "aera_forum_rules_valid"(rules text[]) RETURNS boolean LANGUAGE sql IMMUTABLE
  RETURN rules IS NOT NULL
     AND coalesce(array_ndims(rules), 1) = 1
     AND coalesce(cardinality(rules), 0) <= 10
     AND array_position(rules, NULL) IS NULL
     AND NOT EXISTS (SELECT 1 FROM unnest(rules) AS r(rule)
                      WHERE NOT "aera_clean_text"(r.rule, 200, true));

ALTER TABLE "forum_settings"
  ADD CONSTRAINT "forum_settings_rules_valid" CHECK ("aera_forum_rules_valid"("rules"));

-- A label: one line of 1 to 30 characters, once per page whatever the case.
ALTER TABLE "forum_labels"
  ADD CONSTRAINT "forum_labels_name_valid" CHECK ("aera_clean_text"("name", 30, true)),
  ADD CONSTRAINT "forum_labels_position_valid" CHECK ("position" >= 0);
CREATE UNIQUE INDEX "forum_labels_name_once" ON "forum_labels" ("creator_id", lower("name"));

-- The pinned topics of an area, first in its list.
CREATE INDEX "forum_topics_pinned_idx" ON "forum_topics" ("forum_id", "pinned_at")
  WHERE "pinned_at" IS NOT NULL AND "removed_at" IS NULL;

-- The topic guard of part 6a, with the marks of part 6b: a new topic is
-- neither pinned, closed nor answered; only a topic of the team is an
-- announcement; an area has at most 3 pinned topics; the answer is an
-- answer of the topic that is not deleted.
CREATE OR REPLACE FUNCTION "aera_forum_topic_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Topic % is never removed; delete its words instead', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  IF NEW."announcement" AND NOT NEW."as_creator" THEN
    RAISE EXCEPTION 'Only a topic of the team is an announcement' USING ERRCODE = 'AE039';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."removed_at" IS NOT NULL OR NEW."reply_count" <> 0 OR NEW."last_reply_at" IS NOT NULL
       OR NEW."votes_up" <> 0 OR NEW."votes_down" <> 0 THEN
      RAISE EXCEPTION 'A new topic is neither deleted nor answered nor voted on'
        USING ERRCODE = 'AE039';
    END IF;
    IF NEW."pinned_at" IS NOT NULL OR NEW."closed_at" IS NOT NULL
       OR NEW."answer_reply_id" IS NOT NULL THEN
      RAISE EXCEPTION 'A new topic is neither pinned nor closed nor answered'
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
  -- A deleted topic takes no new marks.
  IF NEW."removed_at" IS NOT NULL
     AND ((NEW."pinned_at" IS NOT NULL AND OLD."pinned_at" IS NULL)
          OR (NEW."closed_at" IS NOT NULL AND OLD."closed_at" IS NULL)
          OR NEW."answer_reply_id" IS DISTINCT FROM OLD."answer_reply_id"
             AND NEW."answer_reply_id" IS NOT NULL
          OR NEW."announcement" AND NOT OLD."announcement"
          OR NEW."label_id" IS DISTINCT FROM OLD."label_id" AND NEW."label_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'Topic % is deleted', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF NEW."pinned_at" IS NOT NULL AND OLD."pinned_at" IS NULL THEN
    -- One pin at a time per area, so that two cannot pass the count together.
    PERFORM 1 FROM "forums" WHERE "id" = NEW."forum_id" AND "creator_id" = NEW."creator_id"
      FOR UPDATE;
    IF (SELECT count(*) FROM "forum_topics"
         WHERE "forum_id" = NEW."forum_id" AND "creator_id" = NEW."creator_id"
           AND "id" <> NEW."id" AND "pinned_at" IS NOT NULL AND "removed_at" IS NULL) >= 3 THEN
      RAISE EXCEPTION 'An area has at most 3 pinned topics' USING ERRCODE = 'AE039';
    END IF;
  END IF;
  IF NEW."answer_reply_id" IS NOT NULL
     AND NEW."answer_reply_id" IS DISTINCT FROM OLD."answer_reply_id"
     AND NOT EXISTS (SELECT 1 FROM "forum_replies"
                      WHERE "id" = NEW."answer_reply_id" AND "creator_id" = NEW."creator_id"
                        AND "topic_id" = NEW."id" AND "removed_at" IS NULL FOR SHARE) THEN
    RAISE EXCEPTION 'Topic % takes one of its own answers as its answer', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

-- The answer guard of part 6a: a closed topic takes no new answers.
CREATE OR REPLACE FUNCTION "aera_forum_reply_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_depth smallint;
  topic_closed timestamptz;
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
    SELECT "closed_at" INTO topic_closed FROM "forum_topics"
     WHERE "id" = NEW."topic_id" AND "creator_id" = NEW."creator_id"
       AND "removed_at" IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Topic % is deleted', NEW."topic_id" USING ERRCODE = 'AE039';
    END IF;
    IF topic_closed IS NOT NULL THEN
      RAISE EXCEPTION 'Topic % is closed', NEW."topic_id" USING ERRCODE = 'AE039';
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

-- The counts of part 6a; a deleted answer is no longer the topic's answer.
CREATE OR REPLACE FUNCTION "aera_forum_reply_count"() RETURNS trigger LANGUAGE plpgsql AS $$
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
                                ELSE "last_reply_at" END,
         "answer_reply_id" = CASE WHEN delta < 0 AND "answer_reply_id" = NEW."id"
                                  THEN NULL ELSE "answer_reply_id" END
   WHERE "id" = NEW."topic_id" AND "creator_id" = NEW."creator_id";
  IF NEW."parent_id" IS NOT NULL THEN
    UPDATE "forum_replies" SET "reply_count" = "reply_count" + delta
     WHERE "id" = NEW."parent_id" AND "creator_id" = NEW."creator_id";
  END IF;
  RETURN NULL;
END;
$$;
