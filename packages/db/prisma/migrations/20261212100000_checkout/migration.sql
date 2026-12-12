-- Checkout and one-off purchases (section 19; PRD F-2, F-3, F-5, E-3 to
-- E-6; F-55 to F-58): orders of posts, products and tips, licence keys held
-- by an order, and the receipt numbers.

-- CreateEnum
CREATE TYPE "order_kind" AS ENUM ('post', 'product', 'tip');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('open', 'processing', 'paid', 'failed', 'expired');

-- AlterTable
ALTER TABLE "license_keys" ADD COLUMN     "order_id" UUID;

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "kind" "order_kind" NOT NULL,
    "post_id" UUID,
    "product_id" UUID,
    "price_id" UUID,
    "amount" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "buyer_id" UUID,
    "guest" BOOLEAN NOT NULL DEFAULT false,
    "guest_email" TEXT,
    "claim_hash" BYTEA,
    "tip_message" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'de-CH',
    "status" "order_status" NOT NULL DEFAULT 'open',
    "provider_session_id" TEXT,
    "provider_payment_id" TEXT,
    "provider_charge_id" TEXT,
    "payment_method" TEXT,
    "payment_id" UUID,
    "receipt_number" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "mailed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_counters" (
    "year" SMALLINT NOT NULL,
    "last" INTEGER NOT NULL,

    CONSTRAINT "receipt_counters_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE UNIQUE INDEX "orders_provider_session_id_key" ON "orders"("provider_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_provider_payment_id_key" ON "orders"("provider_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_payment_id_key" ON "orders"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_receipt_number_key" ON "orders"("receipt_number");

-- CreateIndex
CREATE INDEX "orders_creator_id_created_at_idx" ON "orders"("creator_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_buyer_id_created_at_idx" ON "orders"("buyer_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_post_id_creator_id_idx" ON "orders"("post_id", "creator_id");

-- CreateIndex
CREATE INDEX "orders_product_id_creator_id_idx" ON "orders"("product_id", "creator_id");

-- CreateIndex
CREATE INDEX "orders_price_id_creator_id_idx" ON "orders"("price_id", "creator_id");

-- CreateIndex
CREATE INDEX "orders_status_created_at_idx" ON "orders"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "orders_id_creator_id_key" ON "orders"("id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_payment_id_creator_id_key" ON "orders"("payment_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "license_keys_order_id_creator_id_key" ON "license_keys"("order_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "prices_id_creator_id_key" ON "prices"("id", "creator_id");

-- AddForeignKey
ALTER TABLE "license_keys" ADD CONSTRAINT "license_keys_order_id_creator_id_fkey" FOREIGN KEY ("order_id", "creator_id") REFERENCES "orders"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_product_id_creator_id_fkey" FOREIGN KEY ("product_id", "creator_id") REFERENCES "products"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_price_id_creator_id_fkey" FOREIGN KEY ("price_id", "creator_id") REFERENCES "prices"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_id_creator_id_fkey" FOREIGN KEY ("payment_id", "creator_id") REFERENCES "ledger_transactions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;




-- ── Orders: what a row may say ──────────────────────────────────────────

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_amount" CHECK ("amount" > 0),
  ADD CONSTRAINT "orders_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "orders_locale" CHECK ("locale" IN ('de-CH', 'en')),
  -- A post order names its post, a product order its product, both their
  -- price; a tip names none of them.
  ADD CONSTRAINT "orders_kind" CHECK (
    ("kind" = 'post') = ("post_id" IS NOT NULL)
    AND ("kind" = 'product') = ("product_id" IS NOT NULL)
    AND ("kind" = 'tip') = ("price_id" IS NULL)),
  -- The message of a tip (F-58): one trimmed line. Its length is
  -- configuration (TIP_MESSAGE_MAX_LENGTH); 1000 is the ceiling.
  ADD CONSTRAINT "orders_tip_message" CHECK (
    "tip_message" IS NULL
    OR ("kind" = 'tip'
      AND char_length("tip_message") BETWEEN 1 AND 1000
      AND "tip_message" = btrim("tip_message")
      AND "tip_message" !~ '[\x01-\x1f\x7f-\x9f  ]')),
  -- A guest (F-55) has a purchase key; the address they typed stays only
  -- while the payment is open. A signed-in fan is the buyer from the start.
  ADD CONSTRAINT "orders_guest" CHECK (
    "guest" = ("claim_hash" IS NOT NULL)
    AND ("guest" OR "buyer_id" IS NOT NULL)
    AND ("guest" OR "guest_email" IS NULL)
    AND ("guest_email" IS NULL OR "status" IN ('open', 'processing'))),
  ADD CONSTRAINT "orders_guest_email" CHECK (
    "guest_email" IS NULL
    OR ("guest_email" = lower(btrim("guest_email"))
      AND char_length("guest_email") BETWEEN 3 AND 254
      AND position('@' IN "guest_email") > 1)),
  ADD CONSTRAINT "orders_claim_hash" CHECK ("claim_hash" IS NULL OR octet_length("claim_hash") = 32),
  -- Paid means: the booking, the time, the provider's payment and the buyer.
  -- The receipt number and the e-mail come after the payment.
  ADD CONSTRAINT "orders_paid" CHECK (
    ("status" = 'paid') = ("payment_id" IS NOT NULL)
    AND ("status" = 'paid') = ("paid_at" IS NOT NULL)
    AND ("status" <> 'paid' OR ("provider_payment_id" IS NOT NULL AND "buyer_id" IS NOT NULL))
    AND ("receipt_number" IS NULL OR "status" = 'paid')
    AND ("mailed_at" IS NULL OR "status" = 'paid')),
  -- Past open, an order has met the provider.
  ADD CONSTRAINT "orders_session" CHECK ("status" = 'open' OR "provider_session_id" IS NOT NULL),
  ADD CONSTRAINT "orders_receipt_number" CHECK ("receipt_number" ~ '^[0-9]{4}-[0-9]{6,}$'),
  ADD CONSTRAINT "orders_provider_ids" CHECK (
    ("provider_session_id" IS NULL OR length("provider_session_id") > 0)
    AND ("provider_payment_id" IS NULL OR length("provider_payment_id") > 0)
    AND ("provider_charge_id" IS NULL OR length("provider_charge_id") > 0)
    AND ("payment_method" IS NULL OR "payment_method" ~ '^[a-z][a-z0-9_]{0,63}$'));

-- A deletion finds the address a guest typed (F-15).
CREATE INDEX "orders_guest_email" ON "orders" ("guest_email") WHERE "guest_email" IS NOT NULL;

ALTER TABLE "receipt_counters"
  ADD CONSTRAINT "receipt_counters_year" CHECK ("year" BETWEEN 2000 AND 9999),
  ADD CONSTRAINT "receipt_counters_last" CHECK ("last" >= 1);

-- ── Orders: a new order is open and sells what it names at its price ─────

CREATE FUNCTION "aera_order_insert_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  price RECORD;
BEGIN
  IF NEW."status" <> 'open' OR NEW."provider_session_id" IS NOT NULL OR NEW."receipt_number" IS NOT NULL THEN
    RAISE EXCEPTION 'An order starts open, without a checkout session or receipt'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'tip' THEN
    RETURN NEW;
  END IF;
  SELECT "post_id", "product_id", "kind", "amount", "currency", "superseded_at" INTO price
    FROM "prices" WHERE "id" = NEW."price_id" AND "creator_id" = NEW."creator_id";
  IF NOT FOUND
     OR price."superseded_at" IS NOT NULL
     OR price."post_id" IS DISTINCT FROM NEW."post_id"
     OR price."product_id" IS DISTINCT FROM NEW."product_id"
     OR price."currency" <> NEW."currency" THEN
    RAISE EXCEPTION 'The price of an order is the price in force of what it sells, in its currency'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (price."kind" = 'fixed' AND NEW."amount" <> price."amount")
     OR (price."kind" = 'flexible' AND NEW."amount" < price."amount") THEN
    RAISE EXCEPTION 'The amount of an order is its price, or at least the minimum of a flexible price'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "orders_insert_check" BEFORE INSERT ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "aera_order_insert_check"();

-- ── Orders: what may change, and in which order ─────────────────────────

-- What was sold, to whom and for how much never changes. The status moves
-- open → processing → paid, or ends as failed or expired; a final status
-- stays. Facts of the provider and the payment are set once. The address
-- of a guest and the message of a tip can only be removed (F-15).
CREATE FUNCTION "aera_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Order % cannot be deleted', OLD."id" USING ERRCODE = 'AE020';
  END IF;
  IF NEW."id" <> OLD."id"
     OR NEW."creator_id" <> OLD."creator_id"
     OR NEW."kind" <> OLD."kind"
     OR NEW."post_id" IS DISTINCT FROM OLD."post_id"
     OR NEW."product_id" IS DISTINCT FROM OLD."product_id"
     OR NEW."price_id" IS DISTINCT FROM OLD."price_id"
     OR NEW."amount" <> OLD."amount"
     OR NEW."currency" <> OLD."currency"
     OR NEW."guest" <> OLD."guest"
     OR NEW."claim_hash" IS DISTINCT FROM OLD."claim_hash"
     OR NEW."locale" <> OLD."locale"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'What order % sells, to whom and for how much cannot change', OLD."id"
      USING ERRCODE = 'AE020';
  END IF;
  IF (OLD."buyer_id" IS NOT NULL AND NEW."buyer_id" IS DISTINCT FROM OLD."buyer_id")
     OR (OLD."provider_session_id" IS NOT NULL
       AND NEW."provider_session_id" IS DISTINCT FROM OLD."provider_session_id")
     OR (OLD."provider_payment_id" IS NOT NULL
       AND NEW."provider_payment_id" IS DISTINCT FROM OLD."provider_payment_id")
     OR (OLD."provider_charge_id" IS NOT NULL
       AND NEW."provider_charge_id" IS DISTINCT FROM OLD."provider_charge_id")
     OR (OLD."payment_method" IS NOT NULL
       AND NEW."payment_method" IS DISTINCT FROM OLD."payment_method")
     OR (OLD."receipt_number" IS NOT NULL
       AND NEW."receipt_number" IS DISTINCT FROM OLD."receipt_number")
     OR (OLD."mailed_at" IS NOT NULL AND NEW."mailed_at" IS DISTINCT FROM OLD."mailed_at")
     OR (OLD."status" = 'paid'
       AND (NEW."payment_id" IS DISTINCT FROM OLD."payment_id"
         OR NEW."paid_at" IS DISTINCT FROM OLD."paid_at"
         OR NEW."provider_payment_id" IS DISTINCT FROM OLD."provider_payment_id"
         OR NEW."provider_charge_id" IS DISTINCT FROM OLD."provider_charge_id"
         OR NEW."payment_method" IS DISTINCT FROM OLD."payment_method")) THEN
    RAISE EXCEPTION 'A fact of order % that is set cannot change', OLD."id" USING ERRCODE = 'AE020';
  END IF;
  IF (NEW."guest_email" IS NOT NULL AND NEW."guest_email" IS DISTINCT FROM OLD."guest_email")
     OR (NEW."tip_message" IS NOT NULL AND NEW."tip_message" IS DISTINCT FROM OLD."tip_message") THEN
    RAISE EXCEPTION 'The address and the message of order % can only be removed', OLD."id"
      USING ERRCODE = 'AE020';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'open' AND NEW."status" IN ('processing', 'paid', 'failed', 'expired'))
       OR (OLD."status" = 'processing' AND NEW."status" IN ('paid', 'failed'))) THEN
    RAISE EXCEPTION 'Order % cannot go from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'AE020';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "orders_guard" BEFORE UPDATE OR DELETE ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "aera_order_guard"();
CREATE TRIGGER "orders_no_truncate" BEFORE TRUNCATE ON "orders"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A paid order is paid with a payment booking of the same creator, in its
-- currency and for its amount.
CREATE FUNCTION "aera_order_payment_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."payment_id" IS NULL THEN
    RETURN NEW;
  END IF;
  IF (SELECT "kind" FROM "ledger_transactions"
      WHERE "id" = NEW."payment_id" AND "creator_id" = NEW."creator_id") IS DISTINCT FROM 'payment'
     OR NOT EXISTS (
       SELECT 1 FROM "ledger_entries"
       WHERE "transaction_id" = NEW."payment_id"
         AND "account" = 'processor_balance'
         AND "amount" = NEW."amount"
         AND "currency" = NEW."currency") THEN
    RAISE EXCEPTION 'Order % is paid with a payment booking of its amount', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "orders_payment_check" BEFORE UPDATE OF "payment_id" ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "aera_order_payment_check"();

-- A paid post or product order has granted its entitlement by the end of
-- the transaction that paid it (section 19: access from the webhook).
CREATE FUNCTION "aera_order_entitlement_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'paid' AND NEW."kind" <> 'tip' AND NOT EXISTS (
       SELECT 1 FROM "entitlements"
       WHERE "source_type" = 'order' AND "source_id" = NEW."id" AND "creator_id" = NEW."creator_id") THEN
    RAISE EXCEPTION 'Paid order % has no entitlement', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "orders_paid_entitlement" AFTER UPDATE OF "status" ON "orders"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "aera_order_entitlement_check"();

-- ── Entitlements from an order ──────────────────────────────────────────

-- One entitlement per order, for its buyer and what it sold, once it is paid.
CREATE UNIQUE INDEX "entitlements_one_per_order" ON "entitlements" ("source_id")
  WHERE "source_type" = 'order';

CREATE FUNCTION "aera_entitlement_order_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sale RECORD;
BEGIN
  IF NEW."source_type" <> 'order' THEN
    RETURN NEW;
  END IF;
  SELECT "kind", "post_id", "product_id", "buyer_id", "status" INTO sale
    FROM "orders" WHERE "id" = NEW."source_id" AND "creator_id" = NEW."creator_id";
  IF NOT FOUND
     OR sale."status" <> 'paid'
     OR sale."buyer_id" <> NEW."user_id"
     OR NOT ((sale."kind" = 'post' AND NEW."resource_type" = 'post' AND NEW."resource_id" = sale."post_id")
       OR (sale."kind" = 'product' AND NEW."resource_type" = 'product'
         AND NEW."resource_id" = sale."product_id")) THEN
    RAISE EXCEPTION 'An entitlement from an order is the paid order''s, for its buyer and what it sold'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "entitlements_order_check" BEFORE INSERT ON "entitlements"
  FOR EACH ROW EXECUTE FUNCTION "aera_entitlement_order_check"();

-- ── Licence keys held by an order ───────────────────────────────────────

-- A key goes in free and is held from the start of the checkout: reserved
-- while the order is open, sold once it is paid, free again when it fails
-- or expires. A held key keeps its value and its product and cannot be
-- deleted.
CREATE FUNCTION "aera_license_key_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  holder RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."order_id" IS NOT NULL THEN
      RAISE EXCEPTION 'A licence key goes in free' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."order_id" IS NOT NULL THEN
      RAISE EXCEPTION 'Licence key % is held by an order and cannot be deleted', OLD."id"
        USING ERRCODE = 'AE021';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."order_id" IS NOT NULL
     AND (NEW."value" <> OLD."value" OR NEW."product_id" <> OLD."product_id") THEN
    RAISE EXCEPTION 'Licence key % is held by an order and cannot change', OLD."id"
      USING ERRCODE = 'AE021';
  END IF;
  IF NEW."order_id" IS NOT DISTINCT FROM OLD."order_id" THEN
    RETURN NEW;
  END IF;
  IF OLD."order_id" IS NOT NULL THEN
    -- Only an order that failed or expired lets go of its key.
    IF NEW."order_id" IS NOT NULL OR (SELECT "status" FROM "orders" WHERE "id" = OLD."order_id")
         NOT IN ('failed', 'expired') THEN
      RAISE EXCEPTION 'Licence key % stays with its order', OLD."id" USING ERRCODE = 'AE021';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "kind", "product_id", "status" INTO holder FROM "orders" WHERE "id" = NEW."order_id";
  IF holder."kind" <> 'product' OR holder."product_id" <> NEW."product_id"
     OR holder."status" NOT IN ('open', 'processing') THEN
    RAISE EXCEPTION 'Licence key % goes to an open order of its product', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "license_keys_guard" BEFORE INSERT OR UPDATE OR DELETE ON "license_keys"
  FOR EACH ROW EXECUTE FUNCTION "aera_license_key_guard"();
