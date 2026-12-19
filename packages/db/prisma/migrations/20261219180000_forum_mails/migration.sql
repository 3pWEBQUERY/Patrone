-- Teil 6c-4b (F-96 point 2): the e-mails of the forum. New answers in a
-- followed topic come bundled, at most one e-mail per topic until the
-- person opens it again; mentions come one by one. Both can be ended per
-- page like the other e-mails of a page (F-6).

ALTER TYPE "notification_kind" ADD VALUE 'forum_reply';
ALTER TYPE "notification_kind" ADD VALUE 'forum_mention';

-- The last e-mail about new answers in this topic to this person.
ALTER TABLE "forum_topic_follows" ADD COLUMN "mailed_at" TIMESTAMPTZ(3);

-- A mention's e-mail went out: one per mention, never twice.
ALTER TABLE "bell_items" ADD COLUMN "mailed_at" TIMESTAMPTZ(3);
ALTER TABLE "bell_items" ADD CONSTRAINT "bell_items_mailed_valid"
  CHECK ("mailed_at" IS NULL OR "kind" = 'forum_mention');
