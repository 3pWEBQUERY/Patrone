-- BAUPLAN §31 part 5b, PRD D-5, F-93: «Rundnachricht», a message of the page
-- to many fans at once, and the post e-mails in waves with early access.


-- CreateEnum
CREATE TYPE "broadcast_state" AS ENUM ('pending', 'sending', 'sent');

-- CreateEnum
CREATE TYPE "broadcast_group" AS ENUM ('members', 'tiers', 'followers');

-- CreateEnum
CREATE TYPE "broadcast_segment" AS ENUM ('new', 'past_due', 'canceling');

-- AlterEnum
ALTER TYPE "notification_kind" ADD VALUE 'broadcast';

-- AlterTable
ALTER TABLE "post_mailing_recipients" ADD COLUMN     "mail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "read_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "post_mailings" ADD COLUMN     "next_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "broadcasts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "audience_group" "broadcast_group" NOT NULL,
    "tier_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "segment" "broadcast_segment",
    "min_months" SMALLINT,
    "bought" BOOLEAN NOT NULL,
    "state" "broadcast_state" NOT NULL DEFAULT 'pending',
    "started_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "recipients" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broadcast_recipients" (
    "broadcast_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "mail" BOOLEAN NOT NULL,
    "queued_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY ("broadcast_id","user_id")
);

-- CreateIndex
CREATE INDEX "broadcasts_creator_id_created_at_idx" ON "broadcasts"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "broadcasts_state_started_at_idx" ON "broadcasts"("state", "started_at");

-- CreateIndex
CREATE INDEX "broadcasts_sender_id_idx" ON "broadcasts"("sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "broadcasts_creator_id_id_key" ON "broadcasts"("creator_id", "id");

-- CreateIndex
CREATE INDEX "broadcast_recipients_user_id_created_at_idx" ON "broadcast_recipients"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "broadcast_recipients_creator_id_idx" ON "broadcast_recipients"("creator_id");

-- AddForeignKey
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_broadcast_id_creator_id_fkey" FOREIGN KEY ("broadcast_id", "creator_id") REFERENCES "broadcasts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Broadcasts ───────────────────────────────────────────────────────────

-- F-93 point 1: a text of 1 to 2000 characters, as a message of the inbox.
ALTER TABLE "broadcasts"
  ADD CONSTRAINT "broadcasts_body" CHECK (
    "aera_clean_text"("body", 2000, false) AND "body" !~ '[\x01-\x08\x0b-\x1f\x7f]'),
  -- F-93 point 2: the tiers name the group `tiers`, the segments and the
  -- time as member describe paying members, not the followers.
  ADD CONSTRAINT "broadcasts_audience" CHECK (
    "tier_ids" IS NOT NULL
    AND (("audience_group" = 'tiers') = (cardinality("tier_ids") > 0))
    AND cardinality("tier_ids") <= 50
    AND array_position("tier_ids", NULL) IS NULL
    AND ("audience_group" <> 'followers' OR ("segment" IS NULL AND "min_months" IS NULL))
    AND ("min_months" IS NULL OR "min_months" IN (1, 3, 6, 12))),
  -- Taken on before it is sent, and sent with its count, as a post e-mail.
  ADD CONSTRAINT "broadcasts_state_valid" CHECK (
    ("state" = 'pending' AND "sent_at" IS NULL AND "recipients" IS NULL)
    OR ("state" = 'sending' AND "started_at" IS NOT NULL AND "sent_at" IS NULL
        AND "recipients" IS NULL)
    OR ("state" = 'sent' AND "started_at" IS NOT NULL AND "sent_at" IS NOT NULL
        AND "recipients" IS NOT NULL AND "recipients" >= 0));

-- A broadcast stays as it was written; only its sending moves on. Nothing
-- is deleted: the fans keep what they were sent.
CREATE FUNCTION "aera_broadcast_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A broadcast is never deleted' USING ERRCODE = 'AE001';
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."sender_id", NEW."body", NEW."audience_group",
      NEW."tier_ids", NEW."segment", NEW."min_months", NEW."bought", NEW."media_id",
      NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."sender_id", OLD."body", OLD."audience_group",
      OLD."tier_ids", OLD."segment", OLD."min_months", OLD."bought", OLD."media_id",
      OLD."created_at") THEN
    RAISE EXCEPTION 'A broadcast keeps its text and recipients' USING ERRCODE = 'AE001';
  END IF;
  IF OLD."state" = 'sent' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'A broadcast that was sent stays as it was' USING ERRCODE = 'AE001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "broadcasts_guard" BEFORE UPDATE OR DELETE ON "broadcasts"
  FOR EACH ROW EXECUTE FUNCTION "aera_broadcast_guard"();
CREATE TRIGGER "broadcasts_no_truncate" BEFORE TRUNCATE ON "broadcasts"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- Only a recipient who gets an e-mail has one queued.
ALTER TABLE "broadcast_recipients"
  ADD CONSTRAINT "broadcast_recipients_mail" CHECK ("mail" OR "queued_at" IS NULL);

-- A copy is written once; its e-mail is queued once and it is read once.
CREATE FUNCTION "aera_broadcast_recipient_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A broadcast''s copy is never deleted' USING ERRCODE = 'AE001';
  END IF;
  IF (NEW."broadcast_id", NEW."user_id", NEW."creator_id", NEW."mail", NEW."created_at")
     IS DISTINCT FROM
     (OLD."broadcast_id", OLD."user_id", OLD."creator_id", OLD."mail", OLD."created_at")
     OR (OLD."queued_at" IS NOT NULL AND NEW."queued_at" IS DISTINCT FROM OLD."queued_at")
     OR (OLD."read_at" IS NOT NULL AND NEW."read_at" IS DISTINCT FROM OLD."read_at") THEN
    RAISE EXCEPTION 'A broadcast''s copy changes only when queued and when read'
      USING ERRCODE = 'AE001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "broadcast_recipients_guard" BEFORE UPDATE OR DELETE ON "broadcast_recipients"
  FOR EACH ROW EXECUTE FUNCTION "aera_broadcast_recipient_guard"();
CREATE TRIGGER "broadcast_recipients_no_truncate" BEFORE TRUNCATE ON "broadcast_recipients"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- The fan's inbox lists the newest first.
CREATE INDEX "post_mailing_recipients_user_id_created_at_idx"
  ON "post_mailing_recipients"("user_id", "created_at");

-- ── Post e-mails in waves (F-93 point 3) ────────────────────────────────

-- Only a mailing that waits has a next wave.
ALTER TABLE "post_mailings"
  ADD CONSTRAINT "post_mailings_next_wave" CHECK ("next_at" IS NULL OR "state" = 'pending');

-- A fan who ended the e-mails of new posts gets none queued.
ALTER TABLE "post_mailing_recipients"
  ADD CONSTRAINT "post_mailing_recipients_mail" CHECK ("mail" OR "queued_at" IS NULL);

-- The platform switch of broadcasts (A-9), on.
INSERT INTO "feature_flags" ("key", "enabled", "description", "updated_at") VALUES
  ('broadcasts', true, 'Rundnachrichten versenden', now())
ON CONFLICT ("key") DO NOTHING;

-- ── The attachment of a broadcast (F-93 point 1) ───────────────────────

-- The access check names a broadcast as a resource; no entitlement is ever
-- granted for one, its recipients see it.
ALTER TYPE "resource_type" ADD VALUE 'broadcast';

ALTER TABLE "broadcasts" ADD COLUMN "media_id" UUID;

-- One broadcast per upload, and an upload of the same creator.
CREATE UNIQUE INDEX "broadcasts_creator_id_media_id_key" ON "broadcasts"("creator_id", "media_id");
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_creator_id_media_id_fkey" FOREIGN KEY ("creator_id", "media_id") REFERENCES "media"("creator_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- «Ein Bild oder eine Datei»: a ready picture or file.
CREATE FUNCTION "aera_broadcast_media_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."media_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "media"
        WHERE "id" = NEW."media_id" AND "creator_id" = NEW."creator_id"
          AND "status" = 'ready' AND "purpose" IN ('image', 'file')) THEN
    RAISE EXCEPTION 'A broadcast carries a ready picture or file of its creator'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "broadcasts_media_check" BEFORE INSERT ON "broadcasts"
  FOR EACH ROW EXECUTE FUNCTION "aera_broadcast_media_check"();
