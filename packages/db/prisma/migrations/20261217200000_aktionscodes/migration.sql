-- F-92 (PRD E-10): promo codes for new members.

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "promo_code_id" UUID;

-- CreateTable
CREATE TABLE "promo_codes" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "percent" SMALLINT NOT NULL,
    "months" SMALLINT,
    "tier_id" UUID,
    "ends_at" TIMESTAMPTZ(3),
    "max_redemptions" INTEGER,
    "ended_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promo_codes_tier_id_creator_id_idx" ON "promo_codes"("tier_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_id_creator_id_key" ON "promo_codes"("id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_creator_id_code_key" ON "promo_codes"("creator_id", "code");

-- CreateIndex
CREATE INDEX "subscriptions_promo_code_id_creator_id_idx" ON "subscriptions"("promo_code_id", "creator_id");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_promo_code_id_creator_id_fkey" FOREIGN KEY ("promo_code_id", "creator_id") REFERENCES "promo_codes"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;




-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules. New SQLSTATE codes:
--   AE037  promo code: its terms changed, it was ended twice, or deleted
--   AE038  membership: the promo code cannot be redeemed (ended, past its
--          end, for another tier, used up, or not for this fan)
-- ════════════════════════════════════════════════════════════════════════

ALTER TABLE "promo_codes"
  ADD CONSTRAINT "promo_codes_code" CHECK ("code" ~ '^[A-Z0-9]{3,20}$'),
  ADD CONSTRAINT "promo_codes_percent" CHECK ("percent" BETWEEN 5 AND 100),
  ADD CONSTRAINT "promo_codes_months" CHECK ("months" IS NULL OR "months" BETWEEN 1 AND 12),
  ADD CONSTRAINT "promo_codes_max_redemptions" CHECK ("max_redemptions" IS NULL OR "max_redemptions" > 0),
  ADD CONSTRAINT "promo_codes_ends_after_creation" CHECK ("ends_at" IS NULL OR "ends_at" > "created_at"),
  ADD CONSTRAINT "promo_codes_ended_after_creation" CHECK ("ended_at" IS NULL OR "ended_at" >= "created_at");

-- A code is for a paid tier of its creator. Its terms never change, as
-- members joined on them; it can only be ended, once. It is never deleted:
-- memberships name it.
CREATE FUNCTION "aera_promo_code_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Promo code % cannot be deleted', OLD."id" USING ERRCODE = 'AE037';
  END IF;
  IF TG_OP = 'UPDATE' AND (
       NEW."id" <> OLD."id" OR NEW."creator_id" <> OLD."creator_id"
       OR NEW."code" <> OLD."code" OR NEW."percent" <> OLD."percent"
       OR NEW."months" IS DISTINCT FROM OLD."months"
       OR NEW."tier_id" IS DISTINCT FROM OLD."tier_id"
       OR NEW."ends_at" IS DISTINCT FROM OLD."ends_at"
       OR NEW."max_redemptions" IS DISTINCT FROM OLD."max_redemptions"
       OR NEW."created_at" <> OLD."created_at"
       OR (OLD."ended_at" IS NOT NULL AND NEW."ended_at" IS DISTINCT FROM OLD."ended_at")) THEN
    RAISE EXCEPTION 'The terms of promo code % cannot change', OLD."id" USING ERRCODE = 'AE037';
  END IF;
  IF NEW."tier_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "tiers"
        WHERE "id" = NEW."tier_id" AND "creator_id" = NEW."creator_id" AND "kind" = 'paid') THEN
    RAISE EXCEPTION 'Promo code % is for a paid tier', NEW."id" USING ERRCODE = 'AE037';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "promo_codes_guard" BEFORE INSERT OR UPDATE OR DELETE ON "promo_codes"
  FOR EACH ROW EXECUTE FUNCTION "aera_promo_code_guard"();
CREATE TRIGGER "promo_codes_no_truncate" BEFORE TRUNCATE ON "promo_codes"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- A membership joins with a code that runs, for its tier, while the code
-- has redemptions left: every membership with it that has not expired
-- counts, from the checkout on, so two fans never take the last one. The
-- code row stays locked until the end of the transaction. A member who
-- joined the creator before, or holds the code already, cannot use it.
CREATE FUNCTION "aera_subscription_promo_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  promo RECORD;
  taken INTEGER;
BEGIN
  IF NEW."promo_code_id" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "tier_id", "ends_at", "max_redemptions", "ended_at" INTO promo FROM "promo_codes"
    WHERE "id" = NEW."promo_code_id" AND "creator_id" = NEW."creator_id" FOR UPDATE;
  IF NOT FOUND
     OR promo."ended_at" IS NOT NULL
     OR (promo."ends_at" IS NOT NULL AND promo."ends_at" <= now())
     OR (promo."tier_id" IS NOT NULL AND promo."tier_id" <> NEW."tier_id") THEN
    RAISE EXCEPTION 'Promo code % does not run for this tier', NEW."promo_code_id"
      USING ERRCODE = 'AE038';
  END IF;
  IF promo."max_redemptions" IS NOT NULL THEN
    SELECT count(*) INTO taken FROM "subscriptions"
      WHERE "creator_id" = NEW."creator_id" AND "promo_code_id" = NEW."promo_code_id"
        AND "id" <> NEW."id" AND "status" <> 'expired';
    IF taken >= promo."max_redemptions" THEN
      RAISE EXCEPTION 'Promo code % is used up', NEW."promo_code_id" USING ERRCODE = 'AE038';
    END IF;
  END IF;
  IF NEW."user_id" IS NOT NULL AND EXISTS (
       SELECT 1 FROM "subscriptions"
        WHERE "creator_id" = NEW."creator_id" AND "user_id" = NEW."user_id" AND "id" <> NEW."id"
          AND ("started_at" IS NOT NULL
            OR ("promo_code_id" = NEW."promo_code_id" AND "status" <> 'expired'))) THEN
    RAISE EXCEPTION 'Promo code % is for new members', NEW."promo_code_id" USING ERRCODE = 'AE038';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscriptions_promo_check" BEFORE INSERT ON "subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_promo_check"();

-- The code a membership joined with is set when it opens and never changes.
CREATE FUNCTION "aera_subscription_promo_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."promo_code_id" IS DISTINCT FROM OLD."promo_code_id" THEN
    RAISE EXCEPTION 'The promo code of membership % cannot change', OLD."id"
      USING ERRCODE = 'AE022';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "subscriptions_promo_keep" BEFORE UPDATE OF "promo_code_id" ON "subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "aera_subscription_promo_keep"();
