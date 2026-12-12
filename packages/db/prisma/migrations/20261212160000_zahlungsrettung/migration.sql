-- CreateEnum
CREATE TYPE "recovery_status" AS ENUM ('open', 'recovered', 'lost');

-- CreateEnum
CREATE TYPE "recovery_loss_reason" AS ENUM ('deadline', 'canceled', 'provider');

-- CreateTable
CREATE TABLE "payment_recoveries" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "provider_invoice_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "period_start" TIMESTAMPTZ(3) NOT NULL,
    "period_end" TIMESTAMPTZ(3) NOT NULL,
    "continues_paid_time" BOOLEAN NOT NULL,
    "first_failed_at" TIMESTAMPTZ(3) NOT NULL,
    "last_failed_at" TIMESTAMPTZ(3) NOT NULL,
    "attempt_count" SMALLINT NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(3),
    "failure_code" TEXT,
    "deadline" TIMESTAMPTZ(3) NOT NULL,
    "status" "recovery_status" NOT NULL DEFAULT 'open',
    "loss_reason" "recovery_loss_reason",
    "closed_at" TIMESTAMPTZ(3),
    "fail_mailed_at" TIMESTAMPTZ(3),
    "reminded_at" TIMESTAMPTZ(3),
    "end_mailed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_recoveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_recoveries_provider_invoice_id_key" ON "payment_recoveries"("provider_invoice_id");

-- CreateIndex
CREATE INDEX "payment_recoveries_creator_id_status_deadline_idx" ON "payment_recoveries"("creator_id", "status", "deadline");

-- CreateIndex
CREATE INDEX "payment_recoveries_creator_id_status_closed_at_idx" ON "payment_recoveries"("creator_id", "status", "closed_at");

-- CreateIndex
CREATE INDEX "payment_recoveries_status_deadline_idx" ON "payment_recoveries"("status", "deadline");

-- CreateIndex
CREATE INDEX "payment_recoveries_subscription_id_creator_id_idx" ON "payment_recoveries"("subscription_id", "creator_id");

-- AddForeignKey
ALTER TABLE "payment_recoveries" ADD CONSTRAINT "payment_recoveries_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_recoveries" ADD CONSTRAINT "payment_recoveries_subscription_id_creator_id_fkey" FOREIGN KEY ("subscription_id", "creator_id") REFERENCES "subscriptions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Payment recovery (section 21; PRD B-1; F-66) ───────────────────────

ALTER TABLE "payment_recoveries"
  ADD CONSTRAINT "payment_recoveries_amount" CHECK ("amount" > 0),
  ADD CONSTRAINT "payment_recoveries_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payment_recoveries_period" CHECK ("period_end" > "period_start"),
  ADD CONSTRAINT "payment_recoveries_invoice" CHECK (length("provider_invoice_id") > 0),
  ADD CONSTRAINT "payment_recoveries_failure_code" CHECK (
    "failure_code" IS NULL OR "failure_code" ~ '^[a-z][a-z0-9_]{0,63}$'),
  ADD CONSTRAINT "payment_recoveries_attempts" CHECK (
    "attempt_count" >= 1 AND "last_failed_at" >= "first_failed_at"),
  ADD CONSTRAINT "payment_recoveries_deadline" CHECK ("deadline" > "first_failed_at"),
  ADD CONSTRAINT "payment_recoveries_closed" CHECK (
    ("status" = 'open') = ("closed_at" IS NULL)
    AND ("status" = 'lost') = ("loss_reason" IS NOT NULL)),
  ADD CONSTRAINT "payment_recoveries_mails" CHECK (
    ("reminded_at" IS NULL OR "fail_mailed_at" IS NOT NULL)
    AND ("end_mailed_at" IS NULL OR "status" = 'lost'));

-- At most one recovery is open per membership.
CREATE UNIQUE INDEX "payment_recoveries_one_open" ON "payment_recoveries" ("subscription_id")
  WHERE "status" = 'open';

-- A recovery belongs to a membership that was paid once, in its currency.
CREATE FUNCTION "aera_payment_recovery_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  member RECORD;
BEGIN
  SELECT "currency", "started_at" INTO member FROM "subscriptions"
    WHERE "id" = NEW."subscription_id" AND "creator_id" = NEW."creator_id";
  IF NOT FOUND OR member."started_at" IS NULL OR member."currency" <> NEW."currency" THEN
    RAISE EXCEPTION 'A payment recovery belongs to a started membership, in its currency'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'open' THEN
    RAISE EXCEPTION 'A payment recovery opens' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "payment_recoveries_insert_check" BEFORE INSERT ON "payment_recoveries"
  FOR EACH ROW EXECUTE FUNCTION "aera_payment_recovery_check"();

-- What the invoice is and when the grace period ends never change. While
-- open, the provider's facts of the failures move on and the e-mails are
-- noted; a recovery closes once; after that only its e-mail about the end
-- is noted, once.
CREATE FUNCTION "aera_payment_recovery_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fixed CONSTANT text[] := ARRAY['id', 'creator_id', 'subscription_id', 'provider_invoice_id',
    'amount', 'currency', 'period_start', 'period_end', 'continues_paid_time', 'first_failed_at',
    'deadline', 'created_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment recovery % cannot be deleted', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  IF (SELECT jsonb_object_agg("key", "value") FROM jsonb_each(to_jsonb(NEW)) WHERE "key" = ANY (fixed))
     IS DISTINCT FROM
     (SELECT jsonb_object_agg("key", "value") FROM jsonb_each(to_jsonb(OLD)) WHERE "key" = ANY (fixed)) THEN
    RAISE EXCEPTION 'Payment recovery % cannot change what it recovers', OLD."id"
      USING ERRCODE = 'AE022';
  END IF;
  -- An e-mail, once noted, stays noted.
  IF (OLD."fail_mailed_at" IS NOT NULL AND NEW."fail_mailed_at" IS DISTINCT FROM OLD."fail_mailed_at")
     OR (OLD."reminded_at" IS NOT NULL AND NEW."reminded_at" IS DISTINCT FROM OLD."reminded_at")
     OR (OLD."end_mailed_at" IS NOT NULL AND NEW."end_mailed_at" IS DISTINCT FROM OLD."end_mailed_at") THEN
    RAISE EXCEPTION 'Payment recovery % keeps its e-mails', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  -- Closed: only the e-mail about the end may still be noted.
  IF OLD."status" <> 'open'
     AND (to_jsonb(NEW) - 'end_mailed_at' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'end_mailed_at' - 'updated_at') THEN
    RAISE EXCEPTION 'Payment recovery % is closed', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "payment_recoveries_guard" BEFORE UPDATE OR DELETE ON "payment_recoveries"
  FOR EACH ROW EXECUTE FUNCTION "aera_payment_recovery_guard"();
CREATE TRIGGER "payment_recoveries_no_truncate" BEFORE TRUNCATE ON "payment_recoveries"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
