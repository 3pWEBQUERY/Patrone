-- Section 31 part 6b-2a, F-95 point 1: the moderation of Aera locks topics
-- and answers of a forum (A-4).

-- AlterTable
ALTER TABLE "forum_replies" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "forum_topics" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- A lock changes only with its moderation action (A-4).
CREATE TRIGGER "forum_topics_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "forum_topics"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('forum_topic');
CREATE TRIGGER "forum_replies_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "forum_replies"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('forum_reply');
