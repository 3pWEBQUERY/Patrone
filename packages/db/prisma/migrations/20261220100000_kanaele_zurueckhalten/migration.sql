-- Channels, part 7c-2 (§31, F-98 point 4): the page's word filter, shared
-- with the forum, holds back a message with a listed word until the team
-- releases it. What waits is shown to its author and the team only.

-- AlterTable
ALTER TABLE "channel_messages" ADD COLUMN     "held_at" TIMESTAMPTZ(3);


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- What the team writes never waits.
ALTER TABLE "channel_messages"
  ADD CONSTRAINT "channel_messages_held_valid"
  CHECK (NOT ("as_creator" AND "held_at" IS NOT NULL));

-- The team's list of what waits, oldest first.
CREATE INDEX "channel_messages_held_idx" ON "channel_messages" ("creator_id", "held_at")
  WHERE "held_at" IS NOT NULL AND "removed_at" IS NULL;

-- What waits is held when written. Only the team's release clears it, once,
-- while it is neither deleted nor locked; declined, it stays held and is
-- deleted. While it waits its words stay as the team reads them: it is
-- deleted, never edited.
--   AE040  a channel message against these rules
CREATE FUNCTION "aera_channel_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."held_at" IS DISTINCT FROM OLD."held_at"
     AND (OLD."held_at" IS NULL OR NEW."held_at" IS NOT NULL
          OR OLD."removed_at" IS NOT NULL OR NEW."removed_at" IS NOT NULL
          OR OLD."locked_at" IS NOT NULL OR NEW."locked_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'Message % is released once, while it is shown to its author', OLD."id"
      USING ERRCODE = 'AE040';
  END IF;
  IF OLD."held_at" IS NOT NULL AND NEW."held_at" IS NOT NULL AND NEW."removed_at" IS NULL
     AND (NEW."body", NEW."edited_at") IS DISTINCT FROM (OLD."body", OLD."edited_at") THEN
    RAISE EXCEPTION 'Message % waits for the team and is not edited', OLD."id"
      USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_messages_hold_guard"
  BEFORE UPDATE OF "held_at", "body", "edited_at" ON "channel_messages"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_hold_guard"();

-- Nobody answers, reacts to or reports what waits for the team: it is
-- shown to its author and the team only.
CREATE FUNCTION "aera_channel_hold_shown"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid;
BEGIN
  IF TG_TABLE_NAME = 'channel_messages' THEN
    target := NEW."parent_id";
  ELSE
    target := NEW."message_id";
  END IF;
  IF target IS NOT NULL AND EXISTS (
       SELECT 1 FROM "channel_messages"
        WHERE "id" = target AND "creator_id" = NEW."creator_id" AND "held_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'Message % waits for the team', target USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_messages_hold_shown" BEFORE INSERT ON "channel_messages"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_hold_shown"();
CREATE TRIGGER "channel_reactions_hold_shown" BEFORE INSERT ON "channel_reactions"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_hold_shown"();
CREATE TRIGGER "channel_reports_hold_shown" BEFORE INSERT ON "channel_reports"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_hold_shown"();

-- The counts of part 7a: a message is the channel's newest, and counts for
-- its thread, only while shown, so from its release on. It keeps the time
-- it was written.
CREATE OR REPLACE FUNCTION "aera_channel_message_count"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF delta > 0 THEN
    UPDATE "channels"
       SET "last_message_at" = greatest(coalesce("last_message_at", NEW."created_at"),
                                        NEW."created_at")
     WHERE "id" = NEW."channel_id" AND "creator_id" = NEW."creator_id";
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

DROP TRIGGER "channel_messages_count" ON "channel_messages";
CREATE TRIGGER "channel_messages_count" AFTER INSERT OR UPDATE OF "removed_at", "held_at" ON "channel_messages"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_message_count"();
