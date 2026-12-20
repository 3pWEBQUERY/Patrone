-- Channels, part 7c-1 (§31, F-98 point 4): moderation together with the
-- forum. A message that breaks the rules of the page is reported to the
-- team, which removes it with a reason or dismisses the report; an illegal
-- one goes to the moderation of Aera, which locks it (A-4).

-- AlterTable
ALTER TABLE "channel_messages" ADD COLUMN     "locked_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "channel_reports" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "status" "forum_report_status" NOT NULL DEFAULT 'open',
    "decision" TEXT,
    "closed_by" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "channel_reports_creator_id_status_created_at_idx" ON "channel_reports"("creator_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "channel_reports_message_id_channel_id_creator_id_idx" ON "channel_reports"("message_id", "channel_id", "creator_id");

-- CreateIndex
CREATE INDEX "channel_reports_reporter_id_idx" ON "channel_reports"("reporter_id");

-- CreateIndex
CREATE INDEX "channel_reports_closed_by_idx" ON "channel_reports"("closed_by");

-- CreateIndex
CREATE UNIQUE INDEX "channel_reports_creator_id_id_key" ON "channel_reports"("creator_id", "id");

-- AddForeignKey
ALTER TABLE "channel_reports" ADD CONSTRAINT "channel_reports_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reports" ADD CONSTRAINT "channel_reports_message_id_channel_id_creator_id_fkey" FOREIGN KEY ("message_id", "channel_id", "creator_id") REFERENCES "channel_messages"("id", "channel_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reports" ADD CONSTRAINT "channel_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reports" ADD CONSTRAINT "channel_reports_closed_by_fkey" FOREIGN KEY ("closed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- A lock changes only with its moderation action (A-4).
CREATE TRIGGER "channel_messages_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "channel_messages"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('channel_message');

-- The person's words, as typed; the team's reason exactly for a removal;
-- closed exactly when no longer open.
ALTER TABLE "channel_reports"
  ADD CONSTRAINT "channel_reports_description_valid"
    CHECK ("aera_clean_text"("description", 2000, false)),
  ADD CONSTRAINT "channel_reports_decision_valid"
    CHECK (("status" = 'removed') = ("decision" IS NOT NULL)
           AND ("decision" IS NULL OR "aera_clean_text"("decision", 2000, false))),
  ADD CONSTRAINT "channel_reports_closed_valid"
    CHECK (("status" = 'open') = ("closed_at" IS NULL)
           AND ("closed_at" IS NULL) = ("closed_by" IS NULL));

-- One open report per person and message.
CREATE UNIQUE INDEX "channel_reports_open" ON "channel_reports" ("reporter_id", "message_id")
  WHERE "status" = 'open';

-- A report is made open on a message that is shown, and closed once, for
-- good; nothing else of it changes. Reports stay with their messages,
-- which are never removed.
--   AE040  a report against these rules
CREATE FUNCTION "aera_channel_report_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Report % stays', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'open' THEN
      RAISE EXCEPTION 'A new report is open' USING ERRCODE = 'AE040';
    END IF;
    PERFORM 1 FROM "channel_messages"
      WHERE "id" = NEW."message_id" AND "channel_id" = NEW."channel_id"
        AND "creator_id" = NEW."creator_id"
        AND "removed_at" IS NULL AND "locked_at" IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Report % names no message that is shown', NEW."id" USING ERRCODE = 'AE040';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'open' THEN
    RAISE EXCEPTION 'Report % is closed', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."channel_id", NEW."message_id", NEW."reporter_id",
      NEW."description", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."channel_id", OLD."message_id", OLD."reporter_id",
      OLD."description", OLD."created_at") THEN
    RAISE EXCEPTION 'Report % keeps what it names', OLD."id" USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_reports_guard" BEFORE INSERT OR UPDATE OR DELETE ON "channel_reports"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_report_guard"();
CREATE TRIGGER "channel_reports_no_truncate" BEFORE TRUNCATE ON "channel_reports"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
