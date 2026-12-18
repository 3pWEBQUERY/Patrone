-- Forum, part 6b-2a (§31, F-95 point 1): reports to the page's team.
-- A topic or an answer that breaks the rules of the page is reported to
-- the team; the team removes it with a reason or dismisses the report.

-- CreateEnum
CREATE TYPE "forum_report_status" AS ENUM ('open', 'removed', 'dismissed');

-- CreateTable
CREATE TABLE "forum_reports" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "reply_id" UUID,
    "reporter_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "status" "forum_report_status" NOT NULL DEFAULT 'open',
    "decision" TEXT,
    "closed_by" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forum_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "forum_reports_creator_id_status_created_at_idx" ON "forum_reports"("creator_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "forum_reports_topic_id_creator_id_idx" ON "forum_reports"("topic_id", "creator_id");

-- CreateIndex
CREATE INDEX "forum_reports_reply_id_topic_id_creator_id_idx" ON "forum_reports"("reply_id", "topic_id", "creator_id");

-- CreateIndex
CREATE INDEX "forum_reports_reporter_id_idx" ON "forum_reports"("reporter_id");

-- CreateIndex
CREATE INDEX "forum_reports_closed_by_idx" ON "forum_reports"("closed_by");

-- CreateIndex
CREATE UNIQUE INDEX "forum_reports_creator_id_id_key" ON "forum_reports"("creator_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "forum_replies_id_topic_id_creator_id_key" ON "forum_replies"("id", "topic_id", "creator_id");

-- AddForeignKey
ALTER TABLE "forum_reports" ADD CONSTRAINT "forum_reports_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reports" ADD CONSTRAINT "forum_reports_topic_id_creator_id_fkey" FOREIGN KEY ("topic_id", "creator_id") REFERENCES "forum_topics"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reports" ADD CONSTRAINT "forum_reports_reply_id_topic_id_creator_id_fkey" FOREIGN KEY ("reply_id", "topic_id", "creator_id") REFERENCES "forum_replies"("id", "topic_id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reports" ADD CONSTRAINT "forum_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_reports" ADD CONSTRAINT "forum_reports_closed_by_fkey" FOREIGN KEY ("closed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The person's words, as typed; the team's reason exactly for a removal;
-- closed exactly when no longer open.
ALTER TABLE "forum_reports"
  ADD CONSTRAINT "forum_reports_description_valid"
    CHECK ("aera_clean_text"("description", 2000, false)),
  ADD CONSTRAINT "forum_reports_decision_valid"
    CHECK (("status" = 'removed') = ("decision" IS NOT NULL)
           AND ("decision" IS NULL OR "aera_clean_text"("decision", 2000, false))),
  ADD CONSTRAINT "forum_reports_closed_valid"
    CHECK (("status" = 'open') = ("closed_at" IS NULL)
           AND ("closed_at" IS NULL) = ("closed_by" IS NULL));

-- One open report per person and topic or answer.
CREATE UNIQUE INDEX "forum_reports_open_topic" ON "forum_reports" ("reporter_id", "topic_id")
  WHERE "reply_id" IS NULL AND "status" = 'open';
CREATE UNIQUE INDEX "forum_reports_open_reply" ON "forum_reports" ("reporter_id", "reply_id")
  WHERE "reply_id" IS NOT NULL AND "status" = 'open';

-- A report is made open on what is not deleted, and closed once, for good;
-- nothing else of it changes.
--   AE039  a report against these rules
CREATE FUNCTION "aera_forum_report_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'open' THEN
      RAISE EXCEPTION 'A new report is open' USING ERRCODE = 'AE039';
    END IF;
    IF NEW."reply_id" IS NULL THEN
      PERFORM 1 FROM "forum_topics"
        WHERE "id" = NEW."topic_id" AND "creator_id" = NEW."creator_id" AND "removed_at" IS NULL;
    ELSE
      PERFORM 1 FROM "forum_replies"
        WHERE "id" = NEW."reply_id" AND "creator_id" = NEW."creator_id" AND "removed_at" IS NULL;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Report % names nothing that is shown', NEW."id" USING ERRCODE = 'AE039';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'open' THEN
    RAISE EXCEPTION 'Report % is closed', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."topic_id", NEW."reply_id", NEW."reporter_id",
      NEW."description", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."topic_id", OLD."reply_id", OLD."reporter_id",
      OLD."description", OLD."created_at") THEN
    RAISE EXCEPTION 'Report % keeps what it names', OLD."id" USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_reports_guard" BEFORE INSERT OR UPDATE ON "forum_reports"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_report_guard"();
