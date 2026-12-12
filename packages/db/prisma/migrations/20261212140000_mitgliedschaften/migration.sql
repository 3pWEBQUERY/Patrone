-- Memberships (section 20; PRD E-1, B-2, B-3, F-5; F-60 to F-64): a fan's
-- membership in a paid tier, its paid invoices, pauses and cancellations,
-- a creator's discount on cancelling, the provider's prices, and the fans'
-- customers and TWINT mandates at the provider.


-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('incomplete', 'active', 'past_due', 'paused', 'canceled', 'expired');

-- CreateEnum
CREATE TYPE "cancel_reason" AS ENUM ('too_expensive', 'no_time', 'prefer_yearly', 'missing_content', 'other');

-- CreateEnum
CREATE TYPE "retention_offer_kind" AS ENUM ('lower_tier', 'pause', 'yearly', 'discount');

-- CreateEnum
CREATE TYPE "cancellation_outcome" AS ENUM ('canceled', 'offer_accepted');

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "user_id" UUID,
    "guest" BOOLEAN NOT NULL DEFAULT false,
    "guest_email" TEXT,
    "claim_hash" BYTEA,
    "locale" TEXT NOT NULL DEFAULT 'de-CH',
    "tier_id" UUID NOT NULL,
    "price_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "interval" "price_interval" NOT NULL,
    "tier_since" TIMESTAMPTZ(3),
    "status" "subscription_status" NOT NULL DEFAULT 'incomplete',
    "provider_customer_id" TEXT NOT NULL,
    "provider_session_id" TEXT,
    "provider_subscription_id" TEXT,
    "payment_method" TEXT,
    "provider_payment_method_id" TEXT,
    "period_start" TIMESTAMPTZ(3),
    "period_end" TIMESTAMPTZ(3),
    "paid_through" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "cancel_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "pause_at" TIMESTAMPTZ(3),
    "resume_at" TIMESTAMPTZ(3),
    "change_price_id" UUID,
    "change_at" TIMESTAMPTZ(3),
    "pending_price_id" UUID,
    "pending_until" TIMESTAMPTZ(3),
    "discount_percent" SMALLINT,
    "discount_months" SMALLINT,
    "discount_at" TIMESTAMPTZ(3),
    "joined_mailed_at" TIMESTAMPTZ(3),
    "synced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "tier_id" UUID NOT NULL,
    "price_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "period_start" TIMESTAMPTZ(3) NOT NULL,
    "period_end" TIMESTAMPTZ(3) NOT NULL,
    "billing_reason" TEXT NOT NULL,
    "provider_invoice_id" TEXT NOT NULL,
    "provider_payment_id" TEXT NOT NULL,
    "provider_charge_id" TEXT,
    "payment_method" TEXT,
    "payment_id" UUID NOT NULL,
    "receipt_number" TEXT,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_pauses" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "months" SMALLINT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "resumes_at" TIMESTAMPTZ(3) NOT NULL,
    "lifted_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_pauses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_cancellations" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "reason" "cancel_reason",
    "offer" "retention_offer_kind",
    "outcome" "cancellation_outcome" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMPTZ(3),

    CONSTRAINT "subscription_cancellations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membership_settings" (
    "creator_id" UUID NOT NULL,
    "retention_discount_on" BOOLEAN NOT NULL DEFAULT true,
    "retention_percent" SMALLINT NOT NULL DEFAULT 30,
    "retention_months" SMALLINT NOT NULL DEFAULT 2,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "membership_settings_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "provider_prices" (
    "price_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "provider_price_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_prices_pkey" PRIMARY KEY ("price_id")
);

-- CreateTable
CREATE TABLE "payment_customers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "provider_customer_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_mandates" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "provider_mandate_id" TEXT NOT NULL,
    "provider_payment_method_id" TEXT NOT NULL,
    "provider_customer_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "end_reason" TEXT,

    CONSTRAINT "payment_mandates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_session_id_key" ON "subscriptions"("provider_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_subscription_id_key" ON "subscriptions"("provider_subscription_id");

-- CreateIndex
CREATE INDEX "subscriptions_creator_id_status_idx" ON "subscriptions"("creator_id", "status");

-- CreateIndex
CREATE INDEX "subscriptions_tier_id_creator_id_idx" ON "subscriptions"("tier_id", "creator_id");

-- CreateIndex
CREATE INDEX "subscriptions_price_id_creator_id_idx" ON "subscriptions"("price_id", "creator_id");

-- CreateIndex
CREATE INDEX "subscriptions_change_price_id_creator_id_idx" ON "subscriptions"("change_price_id", "creator_id");

-- CreateIndex
CREATE INDEX "subscriptions_pending_price_id_creator_id_idx" ON "subscriptions"("pending_price_id", "creator_id");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_created_at_idx" ON "subscriptions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "subscriptions_status_created_at_idx" ON "subscriptions"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_id_creator_id_key" ON "subscriptions"("id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_provider_invoice_id_key" ON "subscription_payments"("provider_invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_provider_payment_id_key" ON "subscription_payments"("provider_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_payment_id_key" ON "subscription_payments"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_receipt_number_key" ON "subscription_payments"("receipt_number");

-- CreateIndex
CREATE INDEX "subscription_payments_subscription_id_creator_id_paid_at_idx" ON "subscription_payments"("subscription_id", "creator_id", "paid_at");

-- CreateIndex
CREATE INDEX "subscription_payments_user_id_paid_at_idx" ON "subscription_payments"("user_id", "paid_at");

-- CreateIndex
CREATE INDEX "subscription_payments_creator_id_paid_at_idx" ON "subscription_payments"("creator_id", "paid_at");

-- CreateIndex
CREATE INDEX "subscription_payments_tier_id_creator_id_idx" ON "subscription_payments"("tier_id", "creator_id");

-- CreateIndex
CREATE INDEX "subscription_payments_price_id_creator_id_idx" ON "subscription_payments"("price_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_payment_id_creator_id_key" ON "subscription_payments"("payment_id", "creator_id");

-- CreateIndex
CREATE INDEX "subscription_pauses_subscription_id_creator_id_starts_at_idx" ON "subscription_pauses"("subscription_id", "creator_id", "starts_at");

-- CreateIndex
CREATE INDEX "subscription_pauses_creator_id_idx" ON "subscription_pauses"("creator_id");

-- CreateIndex
CREATE INDEX "subscription_cancellations_creator_id_created_at_idx" ON "subscription_cancellations"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_cancellations_subscription_id_creator_id_idx" ON "subscription_cancellations"("subscription_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "provider_prices_provider_price_id_key" ON "provider_prices"("provider_price_id");

-- CreateIndex
CREATE INDEX "provider_prices_creator_id_idx" ON "provider_prices"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "provider_prices_price_id_creator_id_key" ON "provider_prices"("price_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_customers_provider_customer_id_key" ON "payment_customers"("provider_customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_customers_user_id_currency_key" ON "payment_customers"("user_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "payment_mandates_provider_mandate_id_key" ON "payment_mandates"("provider_mandate_id");

-- CreateIndex
CREATE INDEX "payment_mandates_user_id_idx" ON "payment_mandates"("user_id");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_id_creator_id_fkey" FOREIGN KEY ("price_id", "creator_id") REFERENCES "prices"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_change_price_id_creator_id_fkey" FOREIGN KEY ("change_price_id", "creator_id") REFERENCES "prices"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_pending_price_id_creator_id_fkey" FOREIGN KEY ("pending_price_id", "creator_id") REFERENCES "prices"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_subscription_id_creator_id_fkey" FOREIGN KEY ("subscription_id", "creator_id") REFERENCES "subscriptions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_price_id_creator_id_fkey" FOREIGN KEY ("price_id", "creator_id") REFERENCES "prices"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_payment_id_creator_id_fkey" FOREIGN KEY ("payment_id", "creator_id") REFERENCES "ledger_transactions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_pauses" ADD CONSTRAINT "subscription_pauses_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_pauses" ADD CONSTRAINT "subscription_pauses_subscription_id_creator_id_fkey" FOREIGN KEY ("subscription_id", "creator_id") REFERENCES "subscriptions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_cancellations" ADD CONSTRAINT "subscription_cancellations_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_cancellations" ADD CONSTRAINT "subscription_cancellations_subscription_id_creator_id_fkey" FOREIGN KEY ("subscription_id", "creator_id") REFERENCES "subscriptions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membership_settings" ADD CONSTRAINT "membership_settings_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "provider_prices" ADD CONSTRAINT "provider_prices_price_id_creator_id_fkey" FOREIGN KEY ("price_id", "creator_id") REFERENCES "prices"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_customers" ADD CONSTRAINT "payment_customers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_mandates" ADD CONSTRAINT "payment_mandates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;





-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules. New SQLSTATE codes:
--   AE022  membership: a set fact changed, a status that cannot follow, or deleted
--   AE023  membership: the tier has no free seat (E-1)
--   AE024  tier: it has members and cannot go to the trash (F-63)
-- ════════════════════════════════════════════════════════════════════════

-- ── Memberships: what a row may say ─────────────────────────────────────

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_amount" CHECK ("amount" > 0),
  ADD CONSTRAINT "subscriptions_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "subscriptions_locale" CHECK ("locale" IN ('de-CH', 'en')),
  -- A guest (F-64) has a key in the browser and becomes the member with the
  -- first payment; the address they typed stays only until then.
  ADD CONSTRAINT "subscriptions_guest" CHECK (
    "guest" = ("claim_hash" IS NOT NULL)
    AND ("guest" OR "user_id" IS NOT NULL)
    AND ("guest" OR "guest_email" IS NULL)
    AND ("guest_email" IS NULL OR ("status" = 'incomplete' AND "user_id" IS NULL))),
  ADD CONSTRAINT "subscriptions_guest_email" CHECK (
    "guest_email" IS NULL
    OR ("guest_email" = lower(btrim("guest_email"))
      AND char_length("guest_email") BETWEEN 3 AND 254
      AND position('@' IN "guest_email") > 1)),
  ADD CONSTRAINT "subscriptions_claim_hash" CHECK ("claim_hash" IS NULL OR octet_length("claim_hash") = 32),
  -- Started means paid once: the member, the provider's subscription, the
  -- paid period and the tier's start. Before that it is incomplete, or it
  -- expired without a payment.
  ADD CONSTRAINT "subscriptions_started" CHECK (
    ("status" IN ('incomplete', 'expired')) = ("started_at" IS NULL)
    AND ("started_at" IS NULL) = ("paid_through" IS NULL)
    AND ("started_at" IS NULL) = ("tier_since" IS NULL)
    AND ("started_at" IS NULL OR ("user_id" IS NOT NULL AND "provider_subscription_id" IS NOT NULL))),
  ADD CONSTRAINT "subscriptions_ended" CHECK (("status" IN ('canceled', 'expired')) = ("ended_at" IS NOT NULL)),
  ADD CONSTRAINT "subscriptions_period" CHECK (
    ("period_start" IS NULL) = ("period_end" IS NULL)
    AND ("period_end" IS NULL OR "period_end" > "period_start")),
  ADD CONSTRAINT "subscriptions_pause" CHECK (
    ("resume_at" IS NULL OR "pause_at" IS NOT NULL)
    AND ("resume_at" IS NULL OR "resume_at" > "pause_at")),
  ADD CONSTRAINT "subscriptions_change" CHECK (("change_price_id" IS NULL) = ("change_at" IS NULL)),
  ADD CONSTRAINT "subscriptions_pending" CHECK (("pending_price_id" IS NULL) = ("pending_until" IS NULL)),
  -- The discount on cancelling within the bounds of F-62, point 3.
  ADD CONSTRAINT "subscriptions_discount" CHECK (
    ("discount_at" IS NULL) = ("discount_percent" IS NULL)
    AND ("discount_at" IS NULL) = ("discount_months" IS NULL)
    AND ("discount_percent" IS NULL OR "discount_percent" BETWEEN 5 AND 90)
    AND ("discount_months" IS NULL OR "discount_months" BETWEEN 1 AND 12)),
  ADD CONSTRAINT "subscriptions_mailed" CHECK ("joined_mailed_at" IS NULL OR "started_at" IS NOT NULL),
  ADD CONSTRAINT "subscriptions_provider_ids" CHECK (
    length("provider_customer_id") > 0
    AND ("provider_session_id" IS NULL OR length("provider_session_id") > 0)
    AND ("provider_subscription_id" IS NULL OR length("provider_subscription_id") > 0)
    AND ("provider_payment_method_id" IS NULL OR length("provider_payment_method_id") > 0)
    AND ("payment_method" IS NULL OR "payment_method" ~ '^[a-z][a-z0-9_]{0,63}$'));

-- A deletion finds the address a guest typed (F-15).
CREATE INDEX "subscriptions_guest_email" ON "subscriptions" ("guest_email") WHERE "guest_email" IS NOT NULL;

-- The memberships that hold a seat (E-1, F-60): from the checkout on, also
-- while paused.
CREATE INDEX "subscriptions_seat_holders" ON "subscriptions" ("creator_id", "tier_id")
  WHERE "status" IN ('incomplete', 'active', 'past_due', 'paused');

-- ── Memberships: seats (E-1, F-61 point 3) ──────────────────────────────

-- Whether one more membership fits into a tier. The tier row stays locked
-- until the end of the transaction, so two fans never take the last seat.
-- A membership holds a seat in its tier and in the tier it changes to.
CREATE FUNCTION "aera_tier_seat_check"("creator" UUID, "tier" UUID, "member" UUID)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  seats INTEGER;
  taken INTEGER;
BEGIN
  SELECT "seat_limit" INTO seats FROM "tiers"
    WHERE "id" = "tier" AND "creator_id" = "creator" FOR UPDATE;
  IF seats IS NULL THEN
    RETURN;
  END IF;
  SELECT count(*) INTO taken FROM "subscriptions" s
    WHERE s."creator_id" = "creator"
      AND s."id" <> "member"
      AND s."status" IN ('incomplete', 'active', 'past_due', 'paused')
      AND (s."tier_id" = "tier" OR EXISTS (
        SELECT 1 FROM "prices" p
        WHERE p."id" IN (s."change_price_id", s."pending_price_id") AND p."tier_id" = "tier"));
  IF taken >= seats THEN
    RAISE EXCEPTION 'Tier % has no free seat', "tier" USING ERRCODE = 'AE023';
  END IF;
END;
$$;

-- The tier a price belongs to, if it is a tier's price of the creator.
CREATE FUNCTION "aera_price_tier"("creator" UUID, "price" UUID) RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT "tier_id" FROM "prices" WHERE "id" = "price" AND "creator_id" = "creator"
$$;

-- ── Memberships: a new one is incomplete, at a price in force, with a seat ─

CREATE FUNCTION "aera_subscription_insert_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  price RECORD;
BEGIN
  IF NEW."status" <> 'incomplete'
     OR NEW."started_at" IS NOT NULL OR NEW."ended_at" IS NOT NULL
     OR NEW."provider_session_id" IS NOT NULL OR NEW."provider_subscription_id" IS NOT NULL
     OR NEW."cancel_at" IS NOT NULL OR NEW."pause_at" IS NOT NULL
     OR NEW."change_price_id" IS NOT NULL OR NEW."pending_price_id" IS NOT NULL
     OR NEW."discount_at" IS NOT NULL OR NEW."joined_mailed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'A membership starts incomplete, without anything from the provider'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p."tier_id", p."amount", p."currency", p."interval", p."superseded_at", t."kind", t."deleted_at"
    INTO price
    FROM "prices" p JOIN "tiers" t ON t."id" = p."tier_id" AND t."creator_id" = p."creator_id"
    WHERE p."id" = NEW."price_id" AND p."creator_id" = NEW."creator_id";
  IF NOT FOUND
     OR price."tier_id" <> NEW."tier_id"
     OR price."superseded_at" IS NOT NULL
     OR price."kind" <> 'paid'
     OR price."deleted_at" IS NOT NULL THEN
    RAISE EXCEPTION 'A membership joins a paid tier at its price in force'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM "aera_tier_seat_check"(NEW."creator_id", NEW."tier_id", NEW."id");
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscriptions_insert_check" BEFORE INSERT ON "subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_insert_check"();

-- The price paid is one of the tier's, in the membership's currency, with
-- its amount and interval; a planned or pending change names a tier's price
-- in the same currency.
CREATE FUNCTION "aera_subscription_price_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  price RECORD;
BEGIN
  SELECT "tier_id", "amount", "currency", "interval" INTO price FROM "prices"
    WHERE "id" = NEW."price_id" AND "creator_id" = NEW."creator_id";
  IF NOT FOUND
     OR price."tier_id" IS DISTINCT FROM NEW."tier_id"
     OR price."currency" <> NEW."currency"
     OR price."amount" <> NEW."amount"
     OR price."interval" IS DISTINCT FROM NEW."interval" THEN
    RAISE EXCEPTION 'Membership % pays a price of its tier, as the price says', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."change_price_id" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "prices" WHERE "id" = NEW."change_price_id" AND "creator_id" = NEW."creator_id"
          AND "tier_id" IS NOT NULL AND "currency" = NEW."currency"))
     OR (NEW."pending_price_id" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "prices" WHERE "id" = NEW."pending_price_id" AND "creator_id" = NEW."creator_id"
          AND "tier_id" IS NOT NULL AND "currency" = NEW."currency")) THEN
    RAISE EXCEPTION 'Membership % changes to a tier''s price in its currency', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscriptions_price_check"
  BEFORE INSERT OR UPDATE OF "tier_id", "price_id", "amount", "interval", "change_price_id", "pending_price_id"
  ON "subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_price_check"();

-- ── Memberships: what may change, and in which order ────────────────────

-- Who, at which creator, in which currency and with which customer never
-- changes. Facts of the provider and of the payment are set once; the
-- address of a guest can only be removed. The status moves on as below;
-- canceled and expired are final. A change or a pending change that takes
-- a seat in another tier needs a free one.
CREATE FUNCTION "aera_subscription_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  held UUID[];
  target UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Membership % cannot be deleted', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  IF NEW."id" <> OLD."id"
     OR NEW."creator_id" <> OLD."creator_id"
     OR NEW."guest" <> OLD."guest"
     OR NEW."claim_hash" IS DISTINCT FROM OLD."claim_hash"
     OR NEW."locale" <> OLD."locale"
     OR NEW."currency" <> OLD."currency"
     OR NEW."provider_customer_id" <> OLD."provider_customer_id"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'Who membership % belongs to and how it is billed cannot change', OLD."id"
      USING ERRCODE = 'AE022';
  END IF;
  IF (OLD."user_id" IS NOT NULL AND NEW."user_id" IS DISTINCT FROM OLD."user_id")
     OR (OLD."provider_session_id" IS NOT NULL
       AND NEW."provider_session_id" IS DISTINCT FROM OLD."provider_session_id")
     OR (OLD."provider_subscription_id" IS NOT NULL
       AND NEW."provider_subscription_id" IS DISTINCT FROM OLD."provider_subscription_id")
     OR (OLD."started_at" IS NOT NULL AND NEW."started_at" IS DISTINCT FROM OLD."started_at")
     OR (OLD."ended_at" IS NOT NULL AND NEW."ended_at" IS DISTINCT FROM OLD."ended_at")
     OR (OLD."joined_mailed_at" IS NOT NULL
       AND NEW."joined_mailed_at" IS DISTINCT FROM OLD."joined_mailed_at")
     OR (OLD."discount_at" IS NOT NULL
       AND (NEW."discount_at", NEW."discount_percent", NEW."discount_months")
         IS DISTINCT FROM (OLD."discount_at", OLD."discount_percent", OLD."discount_months"))
     OR (OLD."paid_through" IS NOT NULL
       AND (NEW."paid_through" IS NULL OR NEW."paid_through" < OLD."paid_through")) THEN
    RAISE EXCEPTION 'A fact of membership % that is set cannot change', OLD."id"
      USING ERRCODE = 'AE022';
  END IF;
  IF NEW."guest_email" IS NOT NULL AND NEW."guest_email" IS DISTINCT FROM OLD."guest_email" THEN
    RAISE EXCEPTION 'The address of membership % can only be removed', OLD."id"
      USING ERRCODE = 'AE022';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'incomplete' AND NEW."status" IN ('active', 'past_due', 'paused', 'canceled', 'expired'))
       OR (OLD."status" = 'active' AND NEW."status" IN ('past_due', 'paused', 'canceled'))
       OR (OLD."status" = 'past_due' AND NEW."status" IN ('active', 'paused', 'canceled'))
       OR (OLD."status" = 'paused' AND NEW."status" IN ('active', 'past_due', 'canceled'))) THEN
    RAISE EXCEPTION 'Membership % cannot go from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'AE022';
  END IF;
  -- A seat in another tier is taken when a change or a pending change to it
  -- is planned, not when it happens: the provider's change must not fail.
  IF NEW."status" IN ('incomplete', 'active', 'past_due', 'paused') THEN
    held := array_remove(ARRAY[OLD."tier_id",
                  "aera_price_tier"(OLD."creator_id", OLD."change_price_id"),
                  "aera_price_tier"(OLD."creator_id", OLD."pending_price_id")], NULL);
    FOREACH target IN ARRAY ARRAY[
        "aera_price_tier"(NEW."creator_id", NEW."change_price_id"),
        "aera_price_tier"(NEW."creator_id", NEW."pending_price_id")] LOOP
      IF target IS NOT NULL AND NOT (target = ANY (held)) THEN
        PERFORM "aera_tier_seat_check"(NEW."creator_id", target, NEW."id");
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscriptions_guard" BEFORE UPDATE OR DELETE ON "subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_guard"();
CREATE TRIGGER "subscriptions_no_truncate" BEFORE TRUNCATE ON "subscriptions"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- ── Tiers: one with members stays out of the trash (F-63) ───────────────

-- Until F-63 is answered, a tier whose seats are held, or that a member
-- changes to, cannot be deleted.
CREATE FUNCTION "aera_tier_members_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."deleted_at" IS NULL AND NEW."deleted_at" IS NOT NULL AND EXISTS (
       SELECT 1 FROM "subscriptions" s
       WHERE s."creator_id" = NEW."creator_id"
         AND s."status" IN ('incomplete', 'active', 'past_due', 'paused')
         AND (s."tier_id" = NEW."id"
           OR "aera_price_tier"(s."creator_id", s."change_price_id") = NEW."id"
           OR "aera_price_tier"(s."creator_id", s."pending_price_id") = NEW."id")) THEN
    RAISE EXCEPTION 'Tier % has members and cannot be deleted', NEW."id" USING ERRCODE = 'AE024';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tiers_members_check" BEFORE UPDATE OF "deleted_at" ON "tiers"
  FOR EACH ROW EXECUTE FUNCTION "aera_tier_members_check"();

-- ── Paid invoices ───────────────────────────────────────────────────────

ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_amount" CHECK ("amount" > 0),
  ADD CONSTRAINT "subscription_payments_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "subscription_payments_period" CHECK ("period_end" > "period_start"),
  ADD CONSTRAINT "subscription_payments_receipt_number" CHECK ("receipt_number" ~ '^[0-9]{4}-[0-9]{6,}$'),
  ADD CONSTRAINT "subscription_payments_provider_ids" CHECK (
    length("provider_invoice_id") > 0
    AND length("provider_payment_id") > 0
    AND ("provider_charge_id" IS NULL OR length("provider_charge_id") > 0)
    AND "billing_reason" ~ '^[a-z][a-z0-9_]{0,63}$'
    AND ("payment_method" IS NULL OR "payment_method" ~ '^[a-z][a-z0-9_]{0,63}$'));

-- An invoice is paid by the membership's member, in its currency, for a
-- price of the tier it names, with a payment booking of its amount.
CREATE FUNCTION "aera_subscription_payment_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  member RECORD;
BEGIN
  SELECT "user_id", "currency" INTO member FROM "subscriptions"
    WHERE "id" = NEW."subscription_id" AND "creator_id" = NEW."creator_id";
  IF NOT FOUND OR member."user_id" IS DISTINCT FROM NEW."user_id" OR member."currency" <> NEW."currency"
     OR "aera_price_tier"(NEW."creator_id", NEW."price_id") IS DISTINCT FROM NEW."tier_id" THEN
    RAISE EXCEPTION 'An invoice is paid by its member, in its currency, for a price of its tier'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT "kind" FROM "ledger_transactions"
      WHERE "id" = NEW."payment_id" AND "creator_id" = NEW."creator_id") IS DISTINCT FROM 'payment'
     OR NOT EXISTS (
       SELECT 1 FROM "ledger_entries"
       WHERE "transaction_id" = NEW."payment_id"
         AND "account" = 'processor_balance'
         AND "amount" = NEW."amount"
         AND "currency" = NEW."currency") THEN
    RAISE EXCEPTION 'An invoice is paid with a payment booking of its amount'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."receipt_number" IS NOT NULL THEN
    RAISE EXCEPTION 'The receipt number follows the payment' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscription_payments_insert_check" BEFORE INSERT ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_payment_check"();

-- A paid invoice never changes; it only gets its receipt number, once.
CREATE FUNCTION "aera_subscription_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Paid invoice % cannot be deleted', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  IF (to_jsonb(NEW) - 'receipt_number') IS DISTINCT FROM (to_jsonb(OLD) - 'receipt_number')
     OR (OLD."receipt_number" IS NOT NULL
       AND NEW."receipt_number" IS DISTINCT FROM OLD."receipt_number") THEN
    RAISE EXCEPTION 'Paid invoice % cannot change', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscription_payments_guard" BEFORE UPDATE OR DELETE ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_payment_guard"();
CREATE TRIGGER "subscription_payments_no_truncate" BEFORE TRUNCATE ON "subscription_payments"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A membership that runs after a paid invoice has its entitlement to its
-- tier by the end of the transaction (section 20: access from the webhook).
CREATE FUNCTION "aera_subscription_payment_entitlement_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM "subscriptions" s
       WHERE s."id" = NEW."subscription_id" AND s."creator_id" = NEW."creator_id"
         AND s."status" = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM "entitlements" e
           WHERE e."source_type" = 'subscription' AND e."source_id" = s."id"
             AND e."creator_id" = s."creator_id" AND e."resource_id" = s."tier_id"
             AND e."revoked_at" IS NULL)) THEN
    RAISE EXCEPTION 'Membership % is paid and active without its entitlement', NEW."subscription_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "subscription_payments_entitlement" AFTER INSERT ON "subscription_payments"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_payment_entitlement_check"();

-- ── Entitlements from a membership ──────────────────────────────────────

-- One entitlement in force per membership and tier; it follows the
-- membership with its end (src/subscriptions.ts).
CREATE UNIQUE INDEX "entitlements_one_per_subscription_tier" ON "entitlements" ("source_id", "resource_id")
  WHERE "source_type" = 'subscription' AND "revoked_at" IS NULL;

CREATE FUNCTION "aera_entitlement_subscription_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  member RECORD;
BEGIN
  IF NEW."source_type" <> 'subscription' THEN
    RETURN NEW;
  END IF;
  SELECT "user_id", "tier_id", "started_at" INTO member FROM "subscriptions"
    WHERE "id" = NEW."source_id" AND "creator_id" = NEW."creator_id";
  IF NOT FOUND
     OR member."started_at" IS NULL
     OR member."user_id" <> NEW."user_id"
     OR NEW."resource_type" <> 'tier'
     OR NEW."resource_id" <> member."tier_id" THEN
    RAISE EXCEPTION 'An entitlement from a membership is its paid member''s, for its tier'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "entitlements_subscription_check" BEFORE INSERT ON "entitlements"
  FOR EACH ROW EXECUTE FUNCTION "aera_entitlement_subscription_check"();

-- ── Pauses and cancellations ────────────────────────────────────────────

ALTER TABLE "subscription_pauses"
  ADD CONSTRAINT "subscription_pauses_months" CHECK ("months" BETWEEN 1 AND 3),
  ADD CONSTRAINT "subscription_pauses_span" CHECK ("resumes_at" > "starts_at"),
  ADD CONSTRAINT "subscription_pauses_end" CHECK ("lifted_at" IS NULL OR "ended_at" IS NULL);

-- A pause is lifted before it begins, or ended early, once; nothing else changes.
CREATE FUNCTION "aera_subscription_pause_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Pause % cannot be deleted', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  IF (to_jsonb(NEW) - 'lifted_at' - 'ended_at') IS DISTINCT FROM (to_jsonb(OLD) - 'lifted_at' - 'ended_at')
     OR (OLD."lifted_at" IS NOT NULL AND NEW."lifted_at" IS DISTINCT FROM OLD."lifted_at")
     OR (OLD."ended_at" IS NOT NULL AND NEW."ended_at" IS DISTINCT FROM OLD."ended_at") THEN
    RAISE EXCEPTION 'Pause % cannot change', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscription_pauses_guard" BEFORE UPDATE OR DELETE ON "subscription_pauses"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_pause_guard"();

-- An accepted offer names it; only a cancellation is taken back.
ALTER TABLE "subscription_cancellations"
  ADD CONSTRAINT "subscription_cancellations_offer" CHECK (
    ("outcome" <> 'offer_accepted' OR "offer" IS NOT NULL)
    AND ("undone_at" IS NULL OR "outcome" = 'canceled'));

CREATE FUNCTION "aera_subscription_cancellation_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Cancellation % cannot be deleted', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  IF (to_jsonb(NEW) - 'undone_at') IS DISTINCT FROM (to_jsonb(OLD) - 'undone_at')
     OR (OLD."undone_at" IS NOT NULL AND NEW."undone_at" IS DISTINCT FROM OLD."undone_at") THEN
    RAISE EXCEPTION 'Cancellation % cannot change', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscription_cancellations_guard" BEFORE UPDATE OR DELETE ON "subscription_cancellations"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_cancellation_guard"();

-- ── Settings, provider prices, customers and mandates ───────────────────

ALTER TABLE "membership_settings"
  ADD CONSTRAINT "membership_settings_percent" CHECK ("retention_percent" BETWEEN 5 AND 90),
  ADD CONSTRAINT "membership_settings_months" CHECK ("retention_months" BETWEEN 1 AND 12);

ALTER TABLE "provider_prices"
  ADD CONSTRAINT "provider_prices_id" CHECK (length("provider_price_id") > 0);

-- A provider's price is made once for a tier's price and never changes; it
-- goes with its price when a tier leaves the trash for good.
CREATE FUNCTION "aera_provider_price_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF "aera_price_tier"(NEW."creator_id", NEW."price_id") IS NULL THEN
    RAISE EXCEPTION 'Only a tier''s price has a price at the provider' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "provider_prices_insert_check" BEFORE INSERT ON "provider_prices"
  FOR EACH ROW EXECUTE FUNCTION "aera_provider_price_check"();
CREATE TRIGGER "provider_prices_no_update" BEFORE UPDATE ON "provider_prices"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();

ALTER TABLE "payment_customers"
  ADD CONSTRAINT "payment_customers_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payment_customers_id" CHECK (length("provider_customer_id") > 0);

CREATE TRIGGER "payment_customers_no_change" BEFORE UPDATE OR DELETE ON "payment_customers"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();

ALTER TABLE "payment_mandates"
  ADD CONSTRAINT "payment_mandates_type" CHECK ("type" ~ '^[a-z][a-z0-9_]{0,63}$'),
  ADD CONSTRAINT "payment_mandates_ids" CHECK (
    length("provider_mandate_id") > 0
    AND length("provider_payment_method_id") > 0
    AND length("provider_customer_id") > 0),
  ADD CONSTRAINT "payment_mandates_end" CHECK (
    ("ended_at" IS NULL) = ("end_reason" IS NULL)
    AND ("end_reason" IS NULL OR "end_reason" IN ('replaced', 'inactive')));

-- One mandate in use per fan and payment method (PRD section 9, F-64).
CREATE UNIQUE INDEX "payment_mandates_one_in_use" ON "payment_mandates" ("user_id", "type")
  WHERE "ended_at" IS NULL;

-- A mandate only ends, once.
CREATE FUNCTION "aera_payment_mandate_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Mandate % cannot be deleted', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  IF (to_jsonb(NEW) - 'ended_at' - 'end_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'ended_at' - 'end_reason')
     OR OLD."ended_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Mandate % cannot change', OLD."id" USING ERRCODE = 'AE022';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "payment_mandates_guard" BEFORE UPDATE OR DELETE ON "payment_mandates"
  FOR EACH ROW EXECUTE FUNCTION "aera_payment_mandate_guard"();
