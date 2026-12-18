-- Section 31 part 6b-2b, F-95 points 2 and 3: topics and answers that wait
-- for the team, held back by the word filter or as a person's first post.

-- CreateEnum
CREATE TYPE "forum_hold_reason" AS ENUM ('filter', 'first_post');

-- AlterTable
ALTER TABLE "forum_replies" ADD COLUMN     "held_at" TIMESTAMPTZ(3),
ADD COLUMN     "held_reason" "forum_hold_reason";

-- AlterTable
ALTER TABLE "forum_settings" ADD COLUMN     "filter_on" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "filter_words" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "first_post_review" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "forum_topics" ADD COLUMN     "held_at" TIMESTAMPTZ(3),
ADD COLUMN     "held_reason" "forum_hold_reason";


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The word list: up to 100 entries, each one line of 1 to 50 characters as
-- typed. A standard SQL body binds its names when created.
CREATE FUNCTION "aera_forum_filter_words_valid"(words text[]) RETURNS boolean LANGUAGE sql IMMUTABLE
  RETURN words IS NOT NULL
     AND coalesce(array_ndims(words), 1) = 1
     AND coalesce(cardinality(words), 0) <= 100
     AND array_position(words, NULL) IS NULL
     AND NOT EXISTS (SELECT 1 FROM unnest(words) AS w(word)
                      WHERE NOT "aera_clean_text"(w.word, 50, true));

ALTER TABLE "forum_settings"
  ADD CONSTRAINT "forum_settings_filter_words_valid"
  CHECK ("aera_forum_filter_words_valid"("filter_words"));

-- What waits has its reason; what the team writes never waits.
ALTER TABLE "forum_topics"
  ADD CONSTRAINT "forum_topics_held_valid"
  CHECK (("held_at" IS NULL) = ("held_reason" IS NULL)
         AND NOT ("as_creator" AND "held_at" IS NOT NULL));
ALTER TABLE "forum_replies"
  ADD CONSTRAINT "forum_replies_held_valid"
  CHECK (("held_at" IS NULL) = ("held_reason" IS NULL)
         AND NOT ("as_creator" AND "held_at" IS NOT NULL));

-- The team's list of what waits, oldest first.
CREATE INDEX "forum_topics_held_idx" ON "forum_topics" ("creator_id", "held_at")
  WHERE "held_at" IS NOT NULL AND "removed_at" IS NULL;
CREATE INDEX "forum_replies_held_idx" ON "forum_replies" ("creator_id", "held_at")
  WHERE "held_at" IS NOT NULL AND "removed_at" IS NULL;

-- What waits is held when written. Only the team's release clears it, once,
-- while it is neither deleted nor locked; declined, it stays held and is
-- deleted.
--   AE039  a topic, answer, vote or report against these rules
CREATE FUNCTION "aera_forum_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."held_at", NEW."held_reason") IS NOT DISTINCT FROM (OLD."held_at", OLD."held_reason") THEN
    RETURN NEW;
  END IF;
  IF OLD."held_at" IS NULL OR NEW."held_at" IS NOT NULL
     OR OLD."removed_at" IS NOT NULL OR NEW."removed_at" IS NOT NULL
     OR OLD."locked_at" IS NOT NULL OR NEW."locked_at" IS NOT NULL THEN
    RAISE EXCEPTION '% is released once, while it is shown to its author', OLD."id"
      USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_topics_hold_guard" BEFORE UPDATE OF "held_at", "held_reason" ON "forum_topics"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_guard"();
CREATE TRIGGER "forum_replies_hold_guard" BEFORE UPDATE OF "held_at", "held_reason" ON "forum_replies"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_guard"();

-- A topic that waits is neither pinned, closed nor answered, and an answer
-- that waits is no topic's answer.
CREATE FUNCTION "aera_forum_topic_hold_marks"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."held_at" IS NOT NULL
     AND ((NEW."pinned_at" IS NOT NULL AND OLD."pinned_at" IS NULL)
          OR (NEW."closed_at" IS NOT NULL AND OLD."closed_at" IS NULL)
          OR NEW."answer_reply_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'Topic % waits for the team', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF NEW."answer_reply_id" IS NOT NULL
     AND NEW."answer_reply_id" IS DISTINCT FROM OLD."answer_reply_id"
     AND EXISTS (SELECT 1 FROM "forum_replies"
                  WHERE "id" = NEW."answer_reply_id" AND "creator_id" = NEW."creator_id"
                    AND "held_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'Answer % waits for the team', NEW."answer_reply_id" USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_topics_hold_marks"
  BEFORE UPDATE OF "pinned_at", "closed_at", "answer_reply_id" ON "forum_topics"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_topic_hold_marks"();

-- Nobody answers, votes on or reports what waits for the team: it is shown
-- to its author and the team only.
CREATE FUNCTION "aera_forum_hold_shown"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  topic uuid;
  reply uuid;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'forum_replies' THEN topic := NEW."topic_id"; reply := NEW."parent_id";
    WHEN 'forum_reply_votes' THEN reply := NEW."reply_id";
    WHEN 'forum_reports' THEN topic := NEW."topic_id"; reply := NEW."reply_id";
    ELSE topic := NEW."topic_id";
  END CASE;
  IF EXISTS (SELECT 1 FROM "forum_topics"
              WHERE "id" = topic AND "creator_id" = NEW."creator_id" AND "held_at" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM "forum_replies"
                 WHERE "id" = reply AND "creator_id" = NEW."creator_id" AND "held_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'It waits for the team' USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_replies_hold_shown" BEFORE INSERT ON "forum_replies"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_shown"();
CREATE TRIGGER "forum_topic_votes_hold_shown" BEFORE INSERT OR UPDATE ON "forum_topic_votes"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_shown"();
CREATE TRIGGER "forum_reply_votes_hold_shown" BEFORE INSERT OR UPDATE ON "forum_reply_votes"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_shown"();
CREATE TRIGGER "forum_poll_votes_hold_shown" BEFORE INSERT OR UPDATE ON "forum_poll_votes"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_shown"();
CREATE TRIGGER "forum_reports_hold_shown" BEFORE INSERT ON "forum_reports"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_hold_shown"();

-- The counts of parts 6a and 6b: an answer counts for its topic and the
-- answer above it only while shown, so from its release on.
CREATE OR REPLACE FUNCTION "aera_forum_reply_count"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."held_at" IS NOT NULL THEN
      RETURN NULL;
    END IF;
    delta := 1;
  ELSIF OLD."held_at" IS NOT NULL AND NEW."held_at" IS NULL THEN
    delta := 1;
  ELSIF OLD."removed_at" IS NULL AND NEW."removed_at" IS NOT NULL AND OLD."held_at" IS NULL THEN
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

DROP TRIGGER "forum_replies_count" ON "forum_replies";
CREATE TRIGGER "forum_replies_count" AFTER INSERT OR UPDATE OF "removed_at", "held_at" ON "forum_replies"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_reply_count"();
