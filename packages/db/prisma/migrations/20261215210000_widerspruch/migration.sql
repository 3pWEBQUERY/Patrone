-- F-49: reports name a reason (point 1), and the person concerned can
-- appeal a lock with a link of their e-mail, decided by another person of
-- the moderation (point 5).

-- CreateEnum
CREATE TYPE "report_reason" AS ENUM ('illegal', 'harassment', 'sexual', 'fraud', 'other');

-- CreateEnum
CREATE TYPE "appeal_outcome" AS ENUM ('granted', 'rejected');

-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "reason" "report_reason";

-- CreateTable
CREATE TABLE "moderation_appeals" (
    "id" UUID NOT NULL,
    "action_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "text" TEXT,
    "filed_at" TIMESTAMPTZ(3),
    "outcome" "appeal_outcome",
    "decided_at" TIMESTAMPTZ(3),
    "decided_by" UUID,
    "decision_reason" TEXT,

    CONSTRAINT "moderation_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "moderation_appeals_action_id_key" ON "moderation_appeals"("action_id");

-- CreateIndex
CREATE UNIQUE INDEX "moderation_appeals_token_hash_key" ON "moderation_appeals"("token_hash");

-- CreateIndex
CREATE INDEX "moderation_appeals_decided_by_idx" ON "moderation_appeals"("decided_by");

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "moderation_actions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- Reports sent before reasons existed count as «Etwas anderes».
UPDATE "reports" SET "reason" = 'other' WHERE "kind" = 'report';

-- A report of a person names a reason; a notice of copyright and a spot
-- check do not.
ALTER TABLE "reports" ADD CONSTRAINT "reports_reason_for_report"
  CHECK (("kind" = 'report') = ("reason" IS NOT NULL));

-- A report keeps what was reported, its reason too; only its closing can be
-- added, once.
CREATE OR REPLACE FUNCTION "aera_report_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Report % cannot be deleted', OLD."id" USING ERRCODE = 'AE018';
  END IF;
  -- A purge of the upload may take the media away (ON DELETE SET NULL).
  IF NEW."media_id" IS NULL AND OLD."media_id" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "media" WHERE "creator_id" = OLD."creator_id" AND "id" = OLD."media_id") THEN
    NEW."media_id" := NULL;
  ELSIF NEW."media_id" IS DISTINCT FROM OLD."media_id" THEN
    RAISE EXCEPTION 'Report % cannot change what it reports', OLD."id" USING ERRCODE = 'AE018';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."creator_id" <> OLD."creator_id"
     OR NEW."target_type" <> OLD."target_type" OR NEW."target_id" <> OLD."target_id"
     OR NEW."kind" <> OLD."kind"
     OR NEW."reporter_user_id" IS DISTINCT FROM OLD."reporter_user_id"
     OR NEW."description" IS DISTINCT FROM OLD."description"
     OR NEW."reason" IS DISTINCT FROM OLD."reason"
     OR NEW."rights_holder" IS DISTINCT FROM OLD."rights_holder"
     OR NEW."work" IS DISTINCT FROM OLD."work"
     OR NEW."due_at" <> OLD."due_at" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'Report % cannot change what it reports', OLD."id" USING ERRCODE = 'AE018';
  END IF;
  IF OLD."status" <> 'open' AND (NEW."status" <> OLD."status"
     OR NEW."closed_at" IS DISTINCT FROM OLD."closed_at"
     OR NEW."closed_by_user_id" IS DISTINCT FROM OLD."closed_by_user_id"
     OR NEW."closed_by_action_id" IS DISTINCT FROM OLD."closed_by_action_id") THEN
    RAISE EXCEPTION 'Report % is closed', OLD."id" USING ERRCODE = 'AE018';
  END IF;
  RETURN NEW;
END;
$$;

-- An appeal runs out after it was made. Its text comes with its filing,
-- and its decision, whole, only after it was filed.
ALTER TABLE "moderation_appeals"
  ADD CONSTRAINT "moderation_appeals_expiry" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "moderation_appeals_filed"
    CHECK (("text" IS NULL) = ("filed_at" IS NULL)
           AND ("text" IS NULL OR "aera_clean_text"("text", 2000, false))),
  ADD CONSTRAINT "moderation_appeals_decided"
    CHECK (("outcome" IS NULL) = ("decided_at" IS NULL)
           AND ("outcome" IS NULL) = ("decided_by" IS NULL)
           AND ("outcome" IS NULL) = ("decision_reason" IS NULL)
           AND ("decision_reason" IS NULL OR "aera_clean_text"("decision_reason", 2000, false))
           AND ("outcome" IS NULL OR "filed_at" IS NOT NULL)
           AND ("decided_at" IS NULL OR "decided_at" >= "filed_at"));

-- The moderation's queue of appeals: filed and not decided, oldest first.
CREATE INDEX "moderation_appeals_open" ON "moderation_appeals" ("filed_at")
  WHERE "filed_at" IS NOT NULL AND "decided_at" IS NULL;

-- An appeal answers a lock. Its key and lock never change; it is filed
-- once and decided once, and never deleted. Who locked does not reject the
-- appeal against their own lock (an unlock by anyone grants it).
CREATE FUNCTION "aera_appeal_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked_by uuid;
  action_kind "moderation_action_kind";
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Appeal % cannot be deleted', OLD."id" USING ERRCODE = 'AE035';
  END IF;
  SELECT "kind", "actor_user_id" INTO action_kind, locked_by
    FROM "moderation_actions" WHERE "id" = NEW."action_id";
  IF TG_OP = 'INSERT' THEN
    IF action_kind IS DISTINCT FROM 'lock' THEN
      RAISE EXCEPTION 'An appeal answers a lock' USING ERRCODE = 'AE035';
    END IF;
    IF NEW."filed_at" IS NOT NULL THEN
      RAISE EXCEPTION 'An appeal starts unfiled' USING ERRCODE = 'AE035';
    END IF;
  ELSE
    IF NEW."id" <> OLD."id" OR NEW."action_id" <> OLD."action_id"
       OR NEW."token_hash" <> OLD."token_hash"
       OR NEW."created_at" <> OLD."created_at" OR NEW."expires_at" <> OLD."expires_at" THEN
      RAISE EXCEPTION 'Appeal % cannot change its lock', OLD."id" USING ERRCODE = 'AE035';
    END IF;
    IF OLD."filed_at" IS NOT NULL AND (NEW."text" IS DISTINCT FROM OLD."text"
       OR NEW."filed_at" IS DISTINCT FROM OLD."filed_at") THEN
      RAISE EXCEPTION 'Appeal % is filed', OLD."id" USING ERRCODE = 'AE035';
    END IF;
    IF OLD."decided_at" IS NOT NULL AND (NEW."outcome" IS DISTINCT FROM OLD."outcome"
       OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at"
       OR NEW."decided_by" IS DISTINCT FROM OLD."decided_by"
       OR NEW."decision_reason" IS DISTINCT FROM OLD."decision_reason") THEN
      RAISE EXCEPTION 'Appeal % is decided', OLD."id" USING ERRCODE = 'AE035';
    END IF;
  END IF;
  IF NEW."outcome" = 'rejected' AND NEW."decided_by" = locked_by THEN
    RAISE EXCEPTION 'Another person decides the appeal against a lock' USING ERRCODE = 'AE035';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "moderation_appeals_guard" BEFORE INSERT OR UPDATE OR DELETE ON "moderation_appeals"
  FOR EACH ROW EXECUTE FUNCTION "aera_appeal_guard"();
CREATE TRIGGER "moderation_appeals_no_truncate" BEFORE TRUNCATE ON "moderation_appeals"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
