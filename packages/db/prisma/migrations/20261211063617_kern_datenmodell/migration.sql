-- CreateEnum
CREATE TYPE "creator_role" AS ENUM ('owner');

-- CreateEnum
CREATE TYPE "resource_type" AS ENUM ('tier', 'post', 'product', 'course', 'live_event', 'pass');

-- CreateEnum
CREATE TYPE "entitlement_source" AS ENUM ('subscription', 'order', 'gift', 'loyalty', 'manual');

-- CreateEnum
CREATE TYPE "ledger_kind" AS ENUM ('payment', 'refund', 'dispute', 'transfer', 'payout', 'reversal');

-- CreateEnum
CREATE TYPE "ledger_account" AS ENUM ('processor_balance', 'payment_fee', 'platform_fee', 'tax_payable', 'creator_payable');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creators" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "creators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creator_members" (
    "creator_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "creator_role" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "creator_members_pkey" PRIMARY KEY ("creator_id","user_id")
);

-- CreateTable
CREATE TABLE "entitlements" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "resource_type" "resource_type" NOT NULL,
    "resource_id" UUID NOT NULL,
    "source_type" "entitlement_source" NOT NULL,
    "source_id" UUID,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "kind" "ledger_kind" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "reverses_id" UUID,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_xact" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "line" SMALLINT NOT NULL,
    "account" "ledger_account" NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_user_id" UUID,
    "actor_service" TEXT,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT,
    "creator_id" UUID,
    "reason" TEXT NOT NULL,
    "request_id" TEXT,
    "metadata" JSONB,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_user_id" UUID,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "creators_slug_key" ON "creators"("slug");

-- CreateIndex
CREATE INDEX "creator_members_user_id_idx" ON "creator_members"("user_id");

-- CreateIndex
CREATE INDEX "entitlements_creator_id_user_id_idx" ON "entitlements"("creator_id", "user_id");

-- CreateIndex
CREATE INDEX "entitlements_creator_id_resource_type_resource_id_idx" ON "entitlements"("creator_id", "resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "entitlements_user_id_idx" ON "entitlements"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key_key" ON "ledger_transactions"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_reverses_id_key" ON "ledger_transactions"("reverses_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_creator_id_occurred_at_idx" ON "ledger_transactions"("creator_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_id_creator_id_key" ON "ledger_transactions"("id", "creator_id");

-- CreateIndex
CREATE INDEX "ledger_entries_creator_id_account_currency_idx" ON "ledger_entries"("creator_id", "account", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_transaction_id_line_key" ON "ledger_entries"("transaction_id", "line");

-- CreateIndex
CREATE INDEX "audit_log_occurred_at_idx" ON "audit_log"("occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_creator_id_occurred_at_idx" ON "audit_log"("creator_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_actor_user_id_occurred_at_idx" ON "audit_log"("actor_user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_action_occurred_at_idx" ON "audit_log"("action", "occurred_at");

-- AddForeignKey
ALTER TABLE "creator_members" ADD CONSTRAINT "creator_members_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "creator_members" ADD CONSTRAINT "creator_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_creator_id_fkey" FOREIGN KEY ("transaction_id", "creator_id") REFERENCES "ledger_transactions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ════════════════════════════════════════════════════════════════════════
-- Rules Prisma cannot express. Hand-written; keep them in this migration
-- and list every change in packages/db/README.md.
--
-- Error codes raised here (SQLSTATE, class "AE" = Aera):
--   AE001  append-only table: UPDATE, DELETE and TRUNCATE are refused
--   AE002  booking does not balance or has fewer than two entries
--   AE003  reversal does not mirror its original booking
--   AE004  entries added outside the database transaction of their booking
--   AE005  entitlement: identity changed, revocation undone, or deleted
-- ════════════════════════════════════════════════════════════════════════

-- ── Check constraints ───────────────────────────────────────────────────

ALTER TABLE "users"
  ADD CONSTRAINT "users_email_format" CHECK ("email" = lower("email") AND "email" LIKE '%_@_%');

ALTER TABLE "creators"
  ADD CONSTRAINT "creators_slug_format" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$');

-- A creator has exactly one owner.
CREATE UNIQUE INDEX "creator_members_one_owner" ON "creator_members" ("creator_id") WHERE "role" = 'owner';

ALTER TABLE "entitlements"
  ADD CONSTRAINT "entitlements_period" CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at"),
  ADD CONSTRAINT "entitlements_source_required" CHECK ("source_type" = 'manual' OR "source_id" IS NOT NULL);

ALTER TABLE "ledger_transactions"
  ADD CONSTRAINT "ledger_transactions_reversal_link" CHECK (("kind" = 'reversal') = ("reverses_id" IS NOT NULL)),
  ADD CONSTRAINT "ledger_transactions_key_format"
    CHECK (char_length("idempotency_key") BETWEEN 1 AND 200 AND btrim("idempotency_key") <> ''),
  ADD CONSTRAINT "ledger_transactions_not_self" CHECK ("reverses_id" IS DISTINCT FROM "id");

ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_amount_not_zero" CHECK ("amount" <> 0),
  ADD CONSTRAINT "ledger_entries_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "ledger_entries_line_positive" CHECK ("line" >= 1);

ALTER TABLE "audit_log"
  ADD CONSTRAINT "audit_log_one_actor" CHECK (("actor_user_id" IS NULL) <> ("actor_service" IS NULL)),
  ADD CONSTRAINT "audit_log_service_format" CHECK ("actor_service" IS NULL OR "actor_service" ~ '^[a-z][a-z0-9_.-]*$'),
  ADD CONSTRAINT "audit_log_action_format" CHECK ("action" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  ADD CONSTRAINT "audit_log_target_type_format" CHECK ("target_type" ~ '^[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT "audit_log_reason_present" CHECK (btrim("reason") <> '');

ALTER TABLE "feature_flags"
  ADD CONSTRAINT "feature_flags_key_format" CHECK ("key" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'),
  ADD CONSTRAINT "feature_flags_description_present" CHECK (btrim("description") <> '');

-- ── Append only: ledger and audit log ───────────────────────────────────

CREATE FUNCTION "aera_reject_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the table is append only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'AE001';
END;
$$;

CREATE TRIGGER "ledger_transactions_append_only" BEFORE UPDATE OR DELETE ON "ledger_transactions"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "ledger_transactions_no_truncate" BEFORE TRUNCATE ON "ledger_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "ledger_entries_append_only" BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "ledger_entries_no_truncate" BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "audit_log_append_only" BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- The database, not the caller, sets the time of an audit entry.
CREATE FUNCTION "aera_audit_log_stamp"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."occurred_at" := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "audit_log_stamp" BEFORE INSERT ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION "aera_audit_log_stamp"();

-- ── Bookings: one transaction, balanced per currency ────────────────────

-- The database transaction that inserts a booking is recorded on it, so its
-- entries cannot be extended later.
CREATE FUNCTION "aera_ledger_transaction_stamp"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."created_xact" := pg_current_xact_id();
  NEW."created_at" := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ledger_transactions_stamp" BEFORE INSERT ON "ledger_transactions"
  FOR EACH ROW EXECUTE FUNCTION "aera_ledger_transaction_stamp"();

CREATE FUNCTION "aera_ledger_entry_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  booking_xact xid8;
BEGIN
  SELECT "created_xact" INTO booking_xact FROM "ledger_transactions" WHERE "id" = NEW."transaction_id";
  IF booking_xact IS DISTINCT FROM pg_current_xact_id() THEN
    RAISE EXCEPTION 'Entries of booking % can only be added in the transaction that created it',
      NEW."transaction_id" USING ERRCODE = 'AE004';
  END IF;
  NEW."created_at" := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ledger_entries_guard" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "aera_ledger_entry_guard"();

-- Runs at COMMIT, when all entries of the booking are in place.
CREATE FUNCTION "aera_ledger_transaction_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_count integer;
  unbalanced record;
BEGIN
  SELECT count(*) INTO entry_count FROM "ledger_entries" WHERE "transaction_id" = NEW."id";
  IF entry_count < 2 THEN
    RAISE EXCEPTION 'Booking % has % entries; at least two are required', NEW."id", entry_count
      USING ERRCODE = 'AE002';
  END IF;

  SELECT "currency", sum("amount") AS total INTO unbalanced
    FROM "ledger_entries" WHERE "transaction_id" = NEW."id"
    GROUP BY "currency" HAVING sum("amount") <> 0 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Booking % does not balance: entries in % add up to %',
      NEW."id", unbalanced."currency", unbalanced.total USING ERRCODE = 'AE002';
  END IF;

  IF NEW."reverses_id" IS NOT NULL THEN
    PERFORM 1 FROM "ledger_transactions" original
      WHERE original."id" = NEW."reverses_id"
        AND original."creator_id" = NEW."creator_id"
        AND original."reverses_id" IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Reversal % must cancel a booking of the same creator that is not itself a reversal',
        NEW."id" USING ERRCODE = 'AE003';
    END IF;

    IF EXISTS (
      (SELECT "line", "account", -"amount", "currency" FROM "ledger_entries" WHERE "transaction_id" = NEW."reverses_id"
       EXCEPT ALL
       SELECT "line", "account", "amount", "currency" FROM "ledger_entries" WHERE "transaction_id" = NEW."id")
      UNION ALL
      (SELECT "line", "account", "amount", "currency" FROM "ledger_entries" WHERE "transaction_id" = NEW."id"
       EXCEPT ALL
       SELECT "line", "account", -"amount", "currency" FROM "ledger_entries" WHERE "transaction_id" = NEW."reverses_id")
    ) THEN
      RAISE EXCEPTION 'Reversal % does not mirror booking % line by line', NEW."id", NEW."reverses_id"
        USING ERRCODE = 'AE003';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ledger_transactions_balanced" AFTER INSERT ON "ledger_transactions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "aera_ledger_transaction_check"();

-- ── Entitlements: only the end can move; revoked stays revoked ──────────

CREATE FUNCTION "aera_entitlement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Entitlement % cannot be deleted; revoke it instead', OLD."id"
      USING ERRCODE = 'AE005';
  END IF;
  IF OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Entitlement % is revoked and cannot change', OLD."id" USING ERRCODE = 'AE005';
  END IF;
  IF NEW."id" <> OLD."id"
     OR NEW."user_id" <> OLD."user_id"
     OR NEW."creator_id" <> OLD."creator_id"
     OR NEW."resource_type" <> OLD."resource_type"
     OR NEW."resource_id" <> OLD."resource_id"
     OR NEW."source_type" <> OLD."source_type"
     OR NEW."source_id" IS DISTINCT FROM OLD."source_id"
     OR NEW."starts_at" <> OLD."starts_at"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'Only ends_at and revoked_at of entitlement % may change', OLD."id"
      USING ERRCODE = 'AE005';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "entitlements_guard" BEFORE UPDATE OR DELETE ON "entitlements"
  FOR EACH ROW EXECUTE FUNCTION "aera_entitlement_guard"();
CREATE TRIGGER "entitlements_no_truncate" BEFORE TRUNCATE ON "entitlements"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
