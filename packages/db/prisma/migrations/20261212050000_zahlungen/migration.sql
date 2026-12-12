-- Payment layer (PRD ON-10, A-1, ST-5; sections 9 and 11; F-09): payout
-- accounts at the payment provider, its events, transfers of creator shares,
-- payouts to the bank and the daily reconciliation.

-- CreateEnum
CREATE TYPE "payout_holder" AS ENUM ('creator', 'guardian');

-- CreateEnum
CREATE TYPE "capability_status" AS ENUM ('active', 'pending', 'restricted', 'rejected', 'unsupported');

-- CreateEnum
CREATE TYPE "payout_interval" AS ENUM ('daily', 'weekly', 'monthly');

-- CreateEnum
CREATE TYPE "provider_event_status" AS ENUM ('received', 'processed', 'ignored', 'failed');

-- CreateEnum
CREATE TYPE "transfer_status" AS ENUM ('scheduled', 'sent', 'failed');

-- CreateEnum
CREATE TYPE "payout_status" AS ENUM ('pending', 'in_transit', 'paid', 'failed', 'canceled');

-- AlterTable
ALTER TABLE "creators" ADD COLUMN     "payout_interval" "payout_interval" NOT NULL DEFAULT 'weekly';

-- CreateTable
CREATE TABLE "payout_accounts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "holder" "payout_holder" NOT NULL,
    "guardian_consent_id" UUID,
    "country" CHAR(2) NOT NULL,
    "transfers_status" "capability_status",
    "payouts_status" "capability_status",
    "action_needed" BOOLEAN NOT NULL DEFAULT false,
    "action_deadline" TIMESTAMPTZ(3),
    "status_reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "applied_interval" "payout_interval",
    "synced_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "replaced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payout_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stripe_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "account_id" TEXT,
    "related_object_id" TEXT,
    "related_object_type" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "provider_event_status" NOT NULL DEFAULT 'received',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMPTZ(3),
    "note" TEXT,

    CONSTRAINT "stripe_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "source_charge_id" TEXT,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "transfer_status" NOT NULL DEFAULT 'scheduled',
    "payout_account_id" UUID,
    "provider_transfer_id" TEXT,
    "booking_id" UUID,
    "sent_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "payout_account_id" UUID NOT NULL,
    "provider_payout_id" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "payout_status" NOT NULL,
    "arrival_at" TIMESTAMPTZ(3) NOT NULL,
    "failure_code" TEXT,
    "initiated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliations" (
    "id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "checked" JSONB NOT NULL DEFAULT '{}',
    "findings" JSONB NOT NULL DEFAULT '[]',
    "clean" BOOLEAN,

    CONSTRAINT "reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payout_accounts_provider_account_id_key" ON "payout_accounts"("provider_account_id");

-- CreateIndex
CREATE INDEX "payout_accounts_creator_id_idx" ON "payout_accounts"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_accounts_id_creator_id_key" ON "payout_accounts"("id", "creator_id");

-- CreateIndex
CREATE INDEX "stripe_events_status_received_at_idx" ON "stripe_events"("status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "transfers_provider_transfer_id_key" ON "transfers"("provider_transfer_id");

-- CreateIndex
CREATE INDEX "transfers_creator_id_created_at_idx" ON "transfers"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "transfers_status_due_at_idx" ON "transfers"("status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "transfers_payment_id_creator_id_key" ON "transfers"("payment_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "transfers_booking_id_creator_id_key" ON "transfers"("booking_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_provider_payout_id_key" ON "payouts"("provider_payout_id");

-- CreateIndex
CREATE INDEX "payouts_creator_id_arrival_at_idx" ON "payouts"("creator_id", "arrival_at" DESC);

-- CreateIndex
CREATE INDEX "reconciliations_started_at_idx" ON "reconciliations"("started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "guardian_consents_id_creator_id_key" ON "guardian_consents"("id", "creator_id");

-- AddForeignKey
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_guardian_consent_id_creator_id_fkey" FOREIGN KEY ("guardian_consent_id", "creator_id") REFERENCES "guardian_consents"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_payment_id_creator_id_fkey" FOREIGN KEY ("payment_id", "creator_id") REFERENCES "ledger_transactions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_booking_id_creator_id_fkey" FOREIGN KEY ("booking_id", "creator_id") REFERENCES "ledger_transactions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_payout_account_id_creator_id_fkey" FOREIGN KEY ("payout_account_id", "creator_id") REFERENCES "payout_accounts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_payout_account_id_creator_id_fkey" FOREIGN KEY ("payout_account_id", "creator_id") REFERENCES "payout_accounts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- Payout accounts: a guardian's account names the consent of that person
-- (F-09); one account at a time is current per creator.
ALTER TABLE "payout_accounts"
  ALTER COLUMN "status_reasons" SET NOT NULL,
  ADD CONSTRAINT "payout_accounts_guardian"
    CHECK (("holder" = 'guardian') = ("guardian_consent_id" IS NOT NULL)),
  ADD CONSTRAINT "payout_accounts_country" CHECK ("country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "payout_accounts_provider_id" CHECK (length("provider_account_id") > 0),
  ADD CONSTRAINT "payout_accounts_replaced"
    CHECK ("replaced_at" IS NULL OR "replaced_at" >= "created_at");

CREATE UNIQUE INDEX "payout_accounts_one_current" ON "payout_accounts" ("creator_id")
  WHERE "replaced_at" IS NULL;

-- Provider events: processed and ignored ones say when.
ALTER TABLE "stripe_events"
  ADD CONSTRAINT "stripe_events_attempts" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "stripe_events_processed"
    CHECK (("status" IN ('processed', 'ignored')) = ("processed_at" IS NOT NULL));

-- Transfers: a positive amount; a sent transfer names the account, the
-- provider's transfer and its booking in the ledger.
ALTER TABLE "transfers"
  ADD CONSTRAINT "transfers_amount" CHECK ("amount" > 0),
  ADD CONSTRAINT "transfers_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "transfers_attempts" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "transfers_sent"
    CHECK (("status" = 'sent') = ("sent_at" IS NOT NULL)
      AND ("status" = 'sent') = ("provider_transfer_id" IS NOT NULL)
      AND ("status" = 'sent') = ("booking_id" IS NOT NULL)
      AND ("status" = 'sent') = ("payout_account_id" IS NOT NULL));

-- A transfer moves the share of a payment and is booked as a transfer.
CREATE FUNCTION "transfers_check_bookings"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "kind" FROM "ledger_transactions" WHERE "id" = NEW."payment_id") <> 'payment' THEN
    RAISE EXCEPTION 'transfers.payment_id must name a payment booking'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."booking_id" IS NOT NULL
     AND (SELECT "kind" FROM "ledger_transactions" WHERE "id" = NEW."booking_id") <> 'transfer' THEN
    RAISE EXCEPTION 'transfers.booking_id must name a transfer booking'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "transfers_check_bookings"
  BEFORE INSERT OR UPDATE OF "payment_id", "booking_id" ON "transfers"
  FOR EACH ROW EXECUTE FUNCTION "transfers_check_bookings"();

-- Payouts: a bank debit for a negative balance comes as a negative payout,
-- so only zero is out.
ALTER TABLE "payouts"
  ADD CONSTRAINT "payouts_amount" CHECK ("amount" <> 0),
  ADD CONSTRAINT "payouts_currency" CHECK ("currency" ~ '^[A-Z]{3}$');

-- Reconciliation: done once it says whether it was clean.
ALTER TABLE "reconciliations"
  ADD CONSTRAINT "reconciliations_finished"
    CHECK (("finished_at" IS NULL) = ("clean" IS NULL));
