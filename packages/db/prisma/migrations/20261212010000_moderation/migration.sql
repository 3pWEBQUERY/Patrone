-- Moderation (PRD A-2 to A-5, A-7, A-9, A-10; F-49): reports with deadlines,
-- locks with their reasons, system messages and the platform switches.
-- CreateEnum
CREATE TYPE "moderation_target" AS ENUM ('page', 'post', 'product', 'user');

-- CreateEnum
CREATE TYPE "report_kind" AS ENUM ('report', 'copyright', 'spot_check');

-- CreateEnum
CREATE TYPE "report_status" AS ENUM ('open', 'locked', 'dismissed');

-- CreateEnum
CREATE TYPE "moderation_action_kind" AS ENUM ('lock', 'unlock', 'dismiss');

-- AlterEnum
ALTER TYPE "platform_role" ADD VALUE 'moderator';

-- AlterTable
ALTER TABLE "creators" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "target_type" "moderation_target" NOT NULL,
    "target_id" UUID NOT NULL,
    "kind" "report_kind" NOT NULL,
    "reporter_user_id" UUID,
    "media_id" UUID,
    "description" TEXT,
    "rights_holder" TEXT,
    "work" TEXT,
    "status" "report_status" NOT NULL DEFAULT 'open',
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_user_id" UUID,
    "closed_by_action_id" UUID,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_actions" (
    "id" UUID NOT NULL,
    "kind" "moderation_action_kind" NOT NULL,
    "target_type" "moderation_target" NOT NULL,
    "target_id" UUID NOT NULL,
    "creator_id" UUID,
    "reason" TEXT NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "report_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_xact" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_messages" (
    "id" UUID NOT NULL,
    "text_de" TEXT NOT NULL,
    "text_en" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_user_id" UUID NOT NULL,

    CONSTRAINT "system_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reports_status_due_at_idx" ON "reports"("status", "due_at");

-- CreateIndex
CREATE INDEX "reports_creator_id_target_type_target_id_idx" ON "reports"("creator_id", "target_type", "target_id");

-- CreateIndex
CREATE INDEX "reports_reporter_user_id_created_at_idx" ON "reports"("reporter_user_id", "created_at");

-- CreateIndex
CREATE INDEX "reports_media_id_idx" ON "reports"("media_id");

-- CreateIndex
CREATE INDEX "reports_closed_by_action_id_idx" ON "reports"("closed_by_action_id");

-- CreateIndex
CREATE INDEX "moderation_actions_target_type_target_id_created_at_idx" ON "moderation_actions"("target_type", "target_id", "created_at");

-- CreateIndex
CREATE INDEX "moderation_actions_creator_id_created_at_idx" ON "moderation_actions"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "moderation_actions_actor_user_id_created_at_idx" ON "moderation_actions"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "moderation_actions_report_id_idx" ON "moderation_actions"("report_id");

-- CreateIndex
CREATE INDEX "system_messages_starts_at_idx" ON "system_messages"("starts_at");

-- CreateIndex
CREATE INDEX "system_messages_created_by_user_id_idx" ON "system_messages"("created_by_user_id");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_user_id_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_closed_by_user_id_fkey" FOREIGN KEY ("closed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_closed_by_action_id_fkey" FOREIGN KEY ("closed_by_action_id") REFERENCES "moderation_actions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_creator_id_media_id_fkey" FOREIGN KEY ("creator_id", "media_id") REFERENCES "media"("creator_id", "id") ON DELETE SET NULL ("media_id") ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "system_messages" ADD CONSTRAINT "system_messages_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- Text as typed: trimmed, and lines end in LF only.
CREATE FUNCTION "aera_clean_text"(value text, max_length integer, one_line boolean)
  RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT char_length(value) BETWEEN 1 AND max_length
     AND value !~ '^\s' AND value !~ '\s$'
     AND position(E'\r' IN value) = 0
     AND (NOT one_line OR position(E'\n' IN value) = 0)
$$;

-- A report names content, never an account. A spot check has no reporter
-- and no text but an upload (which a purge may take away later); copyright
-- has the rights holder and the work. Closed exactly when no longer open,
-- always by an action.
ALTER TABLE "reports"
  ADD CONSTRAINT "reports_target_is_content" CHECK ("target_type" <> 'user'),
  ADD CONSTRAINT "reports_reporter_unless_spot_check"
    CHECK (("kind" = 'spot_check') = ("reporter_user_id" IS NULL)),
  ADD CONSTRAINT "reports_media_only_for_spot_check"
    CHECK ("kind" = 'spot_check' OR "media_id" IS NULL),
  ADD CONSTRAINT "reports_description_valid"
    CHECK (("kind" = 'spot_check') = ("description" IS NULL)
           AND ("description" IS NULL OR "aera_clean_text"("description", 2000, false))),
  ADD CONSTRAINT "reports_copyright_fields"
    CHECK (("kind" = 'copyright') = ("rights_holder" IS NOT NULL)
           AND ("kind" = 'copyright') = ("work" IS NOT NULL)
           AND ("rights_holder" IS NULL OR "aera_clean_text"("rights_holder", 200, true))
           AND ("work" IS NULL OR "aera_clean_text"("work", 500, false))),
  ADD CONSTRAINT "reports_closed_when_not_open"
    CHECK (("status" = 'open') = ("closed_at" IS NULL)
           AND ("status" = 'open') = ("closed_by_user_id" IS NULL)
           AND ("status" = 'open') = ("closed_by_action_id" IS NULL)),
  ADD CONSTRAINT "reports_due_after_created" CHECK ("due_at" > "created_at");

-- One open report per person and target: a second one adds nothing.
CREATE UNIQUE INDEX "reports_one_open_per_reporter" ON "reports"
  ("reporter_user_id", "target_type", "target_id") WHERE "status" = 'open';
-- An upload is drawn for a spot check at most once.
CREATE UNIQUE INDEX "reports_one_spot_check_per_upload" ON "reports" ("media_id")
  WHERE "kind" = 'spot_check';

-- A report keeps what was reported; only its closing can be added, once.
CREATE FUNCTION "aera_report_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE TRIGGER "reports_guard" BEFORE UPDATE OR DELETE ON "reports"
  FOR EACH ROW EXECUTE FUNCTION "aera_report_guard"();
CREATE TRIGGER "reports_no_truncate" BEFORE TRUNCATE ON "reports"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- An action on an account has no creator; one on content has. A dismissal
-- answers a report. The reason is text as typed.
ALTER TABLE "moderation_actions"
  ADD CONSTRAINT "moderation_actions_creator_unless_account"
    CHECK (("target_type" = 'user') = ("creator_id" IS NULL)),
  ADD CONSTRAINT "moderation_actions_dismiss_has_report"
    CHECK ("kind" <> 'dismiss' OR ("report_id" IS NOT NULL AND "target_type" <> 'user')),
  ADD CONSTRAINT "moderation_actions_reason_valid"
    CHECK ("aera_clean_text"("reason", 2000, false));

-- Append only (A-10); the database sets the time and the transaction.
CREATE FUNCTION "aera_moderation_action_stamp"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."created_at" := now();
  NEW."created_xact" := pg_current_xact_id();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "moderation_actions_stamp" BEFORE INSERT ON "moderation_actions"
  FOR EACH ROW EXECUTE FUNCTION "aera_moderation_action_stamp"();
CREATE TRIGGER "moderation_actions_append_only" BEFORE UPDATE OR DELETE ON "moderation_actions"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "moderation_actions_no_truncate" BEFORE TRUNCATE ON "moderation_actions"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A lock column changes only in the transaction that records the lock or
-- the unlock of that very target (A-4): no other code path can lock or
-- unlock content or an account by accident.
CREATE FUNCTION "aera_lock_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target moderation_target := TG_ARGV[0]::moderation_target;
  wanted moderation_action_kind;
BEGIN
  -- Nothing is born locked.
  IF TG_OP = 'INSERT' THEN
    IF NEW."locked_at" IS NOT NULL THEN
      RAISE EXCEPTION 'A new % cannot be locked', target USING ERRCODE = 'AE019';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."locked_at" IS NOT DISTINCT FROM OLD."locked_at" THEN
    RETURN NEW;
  END IF;
  IF OLD."locked_at" IS NOT NULL AND NEW."locked_at" IS NOT NULL THEN
    RAISE EXCEPTION '% % is locked already', target, OLD."id" USING ERRCODE = 'AE019';
  END IF;
  wanted := CASE WHEN NEW."locked_at" IS NULL THEN 'unlock' ELSE 'lock' END;
  IF NOT EXISTS (
    SELECT 1 FROM "moderation_actions"
     WHERE "target_type" = target AND "target_id" = NEW."id" AND "kind" = wanted
       AND "created_xact" = pg_current_xact_id()
  ) THEN
    RAISE EXCEPTION '% of % % needs its moderation action in the same transaction',
      wanted, target, NEW."id" USING ERRCODE = 'AE019';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "users_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "users"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('user');
CREATE TRIGGER "creators_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "creators"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('page');
CREATE TRIGGER "posts_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "posts"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('post');
CREATE TRIGGER "products_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "products"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('product');

-- One line in each language, an end after the start.
ALTER TABLE "system_messages"
  ADD CONSTRAINT "system_messages_texts_valid"
    CHECK ("aera_clean_text"("text_de", 300, true) AND "aera_clean_text"("text_en", 300, true)),
  ADD CONSTRAINT "system_messages_end_after_start"
    CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at");

-- The platform switches (A-9, F-49 proposal 7), all on.
INSERT INTO "feature_flags" ("key", "enabled", "description", "updated_at") VALUES
  ('creator_signup', true, 'Neue Creator-Seiten anlegen (Onboarding)', now()),
  ('uploads', true, 'Uploads von Dateien', now()),
  ('post_mailings', true, 'Beitrags-E-Mails versenden', now())
ON CONFLICT ("key") DO NOTHING;
