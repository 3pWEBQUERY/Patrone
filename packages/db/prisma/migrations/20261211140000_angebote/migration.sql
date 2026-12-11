-- CreateEnum
CREATE TYPE "tier_kind" AS ENUM ('paid', 'free');

-- CreateEnum
CREATE TYPE "price_kind" AS ENUM ('fixed', 'flexible');

-- AlterEnum
ALTER TYPE "price_interval" ADD VALUE 'year';

-- DropForeignKey
ALTER TABLE "prices" DROP CONSTRAINT "prices_tier_id_creator_id_fkey";

-- AlterTable
ALTER TABLE "creators" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'CHF';

-- AlterTable
ALTER TABLE "prices" ADD COLUMN     "converted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kind" "price_kind" NOT NULL DEFAULT 'fixed',
ADD COLUMN     "product_id" UUID,
ADD COLUMN     "suggested_amount" INTEGER,
ALTER COLUMN "tier_id" DROP NOT NULL,
ALTER COLUMN "interval" DROP NOT NULL;

-- AlterTable
ALTER TABLE "tiers" ADD COLUMN     "benefits" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "deleted_at" TIMESTAMPTZ(3),
ADD COLUMN     "kind" "tier_kind" NOT NULL DEFAULT 'paid',
ADD COLUMN     "seat_limit" INTEGER;

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_files" (
    "product_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_files_pkey" PRIMARY KEY ("product_id","media_id")
);

-- CreateTable
CREATE TABLE "license_keys" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "license_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rates" (
    "date" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "rate_micros" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("date","currency")
);

-- CreateIndex
CREATE INDEX "products_creator_id_created_at_idx" ON "products"("creator_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "products_creator_id_id_key" ON "products"("creator_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_files_media_id_key" ON "product_files"("media_id");

-- CreateIndex
CREATE INDEX "product_files_creator_id_idx" ON "product_files"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_files_product_id_position_key" ON "product_files"("product_id", "position");

-- CreateIndex
CREATE INDEX "license_keys_product_id_creator_id_idx" ON "license_keys"("product_id", "creator_id");

-- CreateIndex
CREATE INDEX "license_keys_creator_id_idx" ON "license_keys"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "license_keys_product_id_value_key" ON "license_keys"("product_id", "value");

-- CreateIndex
CREATE INDEX "prices_product_id_creator_id_idx" ON "prices"("product_id", "creator_id");

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_product_id_creator_id_fkey" FOREIGN KEY ("product_id", "creator_id") REFERENCES "products"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_files" ADD CONSTRAINT "product_files_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_files" ADD CONSTRAINT "product_files_product_id_creator_id_fkey" FOREIGN KEY ("product_id", "creator_id") REFERENCES "products"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_files" ADD CONSTRAINT "product_files_media_id_creator_id_fkey" FOREIGN KEY ("media_id", "creator_id") REFERENCES "media"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "license_keys" ADD CONSTRAINT "license_keys_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "license_keys" ADD CONSTRAINT "license_keys_product_id_creator_id_fkey" FOREIGN KEY ("product_id", "creator_id") REFERENCES "products"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;




-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The onboarding keeps a link to its tier. When a deleted tier leaves the
-- trash for good, the link goes with it; the creator id stays. So a tier
-- chosen in step 5 may no longer be linked, but a link still means a tier
-- was chosen.
ALTER TABLE "creator_onboarding" DROP CONSTRAINT "creator_onboarding_tier_id_creator_id_fkey";
ALTER TABLE "creator_onboarding" ADD CONSTRAINT "creator_onboarding_tier_id_creator_id_fkey"
  FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id")
  ON DELETE SET NULL ("tier_id") ON UPDATE RESTRICT;
ALTER TABLE "creator_onboarding" DROP CONSTRAINT "creator_onboarding_tier_with_offer";
ALTER TABLE "creator_onboarding"
  ADD CONSTRAINT "creator_onboarding_tier_with_offer"
    CHECK ("tier_id" IS NULL OR "first_offer" IS NOT DISTINCT FROM 'tier');

ALTER TABLE "creators"
  ADD CONSTRAINT "creators_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$');

-- Lines of text in a list, such as the benefits of a tier: each one trimmed,
-- not empty and without line breaks; at most so many, together at most so long.
CREATE FUNCTION "aera_valid_lines"("lines" TEXT[], "max_items" INTEGER, "max_length" INTEGER)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT "lines" IS NOT NULL
    AND cardinality("lines") <= "max_items"
    AND char_length(array_to_string("lines", E'\n')) <= "max_length"
    AND NOT EXISTS (
      SELECT 1 FROM unnest("lines") AS "line"
      WHERE "line" IS NULL OR "line" = '' OR btrim("line", E' \t') <> "line"
         OR position(E'\n' IN "line") > 0 OR position(E'\r' IN "line") > 0)
$$;

ALTER TABLE "tiers"
  ADD CONSTRAINT "tiers_benefits" CHECK ("aera_valid_lines"("benefits", 8, 600)),
  ADD CONSTRAINT "tiers_seat_limit" CHECK ("seat_limit" IS NULL OR "seat_limit" BETWEEN 1 AND 1000000);

-- At most one follower tier per creator outside the trash.
CREATE UNIQUE INDEX "tiers_one_free" ON "tiers" ("creator_id") WHERE "kind" = 'free' AND "deleted_at" IS NULL;

-- A paid tier never becomes free or the other way round: members and
-- prices depend on it.
CREATE FUNCTION "aera_tier_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kind" IS DISTINCT FROM OLD."kind" THEN
    RAISE EXCEPTION 'Tier % cannot change its kind', OLD."id" USING ERRCODE = 'AE011';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tiers_guard" BEFORE UPDATE ON "tiers"
  FOR EACH ROW EXECUTE FUNCTION "aera_tier_guard"();

ALTER TABLE "prices"
  ADD CONSTRAINT "prices_one_owner" CHECK (("tier_id" IS NULL) <> ("product_id" IS NULL)),
  ADD CONSTRAINT "prices_interval_for_tiers" CHECK (("tier_id" IS NULL) = ("interval" IS NULL)),
  ADD CONSTRAINT "prices_flexible_for_products" CHECK ("kind" = 'fixed' OR "product_id" IS NOT NULL),
  ADD CONSTRAINT "prices_suggested_with_flexible"
    CHECK (("kind" = 'flexible') = ("suggested_amount" IS NOT NULL)
           AND ("suggested_amount" IS NULL OR "suggested_amount" >= "amount"));

-- One price in force per product and currency (tiers: "prices_current").
CREATE UNIQUE INDEX "prices_current_product" ON "prices" ("product_id", "currency")
  WHERE "superseded_at" IS NULL AND "product_id" IS NOT NULL;

-- A price never changes: the new columns join the rule of AE009.
CREATE OR REPLACE FUNCTION "aera_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."creator_id", NEW."tier_id", NEW."product_id", NEW."kind", NEW."amount",
      NEW."suggested_amount", NEW."currency", NEW."interval", NEW."converted", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."tier_id", OLD."product_id", OLD."kind", OLD."amount",
      OLD."suggested_amount", OLD."currency", OLD."interval", OLD."converted", OLD."created_at")
     OR (OLD."superseded_at" IS NOT NULL AND NEW."superseded_at" IS DISTINCT FROM OLD."superseded_at") THEN
    RAISE EXCEPTION 'Price % cannot change; add a new price instead', OLD."id" USING ERRCODE = 'AE009';
  END IF;
  RETURN NEW;
END;
$$;

-- The follower tier is free: it has no prices.
CREATE FUNCTION "aera_price_owner_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."tier_id" IS NOT NULL AND EXISTS (
       SELECT 1 FROM "tiers" WHERE "id" = NEW."tier_id" AND "kind" = 'free') THEN
    RAISE EXCEPTION 'Tier % is free and has no prices', NEW."tier_id" USING ERRCODE = 'AE012';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "prices_owner_guard" BEFORE INSERT ON "prices"
  FOR EACH ROW EXECUTE FUNCTION "aera_price_owner_guard"();

ALTER TABLE "products"
  ADD CONSTRAINT "products_name_length"
    CHECK (btrim("name") = "name" AND char_length("name") BETWEEN 1 AND 80
           AND position(E'\n' IN "name") = 0 AND position(E'\r' IN "name") = 0),
  ADD CONSTRAINT "products_description_length"
    CHECK (btrim("description", E' \t\n') = "description" AND char_length("description") <= 400
           AND position(E'\r' IN "description") = 0);

ALTER TABLE "product_files"
  ADD CONSTRAINT "product_files_position_positive" CHECK ("position" >= 0);

-- A product delivers files uploaded as files, never profile or cover pictures.
CREATE FUNCTION "aera_product_file_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "media" WHERE "id" = NEW."media_id" AND "purpose" = 'file') THEN
    RAISE EXCEPTION 'Media % is not a file', NEW."media_id" USING ERRCODE = 'AE013';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "product_files_guard" BEFORE INSERT OR UPDATE ON "product_files"
  FOR EACH ROW EXECUTE FUNCTION "aera_product_file_guard"();

ALTER TABLE "license_keys"
  ADD CONSTRAINT "license_keys_value_length"
    CHECK (btrim("value") = "value" AND char_length("value") BETWEEN 1 AND 200
           AND position(E'\n' IN "value") = 0 AND position(E'\r' IN "value") = 0);

ALTER TABLE "exchange_rates"
  ADD CONSTRAINT "exchange_rates_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "exchange_rates_rate_positive" CHECK ("rate_micros" > 0);

-- A rate of a day stays as the bank published it.
CREATE FUNCTION "aera_exchange_rate_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Exchange rate of % for % cannot change', OLD."date", OLD."currency" USING ERRCODE = 'AE014';
END;
$$;

CREATE TRIGGER "exchange_rates_guard" BEFORE UPDATE ON "exchange_rates"
  FOR EACH ROW EXECUTE FUNCTION "aera_exchange_rate_guard"();
