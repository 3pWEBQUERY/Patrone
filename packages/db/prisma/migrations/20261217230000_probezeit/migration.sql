-- F-92 point 3 (PRD E-10): promo codes that give a trial.

-- AlterTable
ALTER TABLE "promo_codes" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'percent',
ADD COLUMN     "trial_days" SMALLINT,
ALTER COLUMN "percent" DROP NOT NULL;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "trial_ends_at" TIMESTAMPTZ(3),
ADD COLUMN     "trial_mailed_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "subscriptions_trial_ends_at_idx" ON "subscriptions"("trial_ends_at");




-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules. No new SQLSTATE codes; AE037 covers the new terms.
-- ════════════════════════════════════════════════════════════════════════

-- A code is a discount of 5 to 100 % or a trial of 1 to 30 days, never both.
ALTER TABLE "promo_codes"
  DROP CONSTRAINT "promo_codes_percent",
  ADD CONSTRAINT "promo_codes_kind" CHECK ("kind" IN ('percent', 'trial')),
  ADD CONSTRAINT "promo_codes_terms" CHECK (
    ("kind" = 'percent' AND "percent" IS NOT NULL AND "percent" BETWEEN 5 AND 100
      AND "trial_days" IS NULL)
    OR ("kind" = 'trial' AND "percent" IS NULL AND "months" IS NULL
      AND "trial_days" IS NOT NULL AND "trial_days" BETWEEN 1 AND 30));

-- The e-mail before a trial's end needs a trial.
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_trial_mailed" CHECK ("trial_mailed_at" IS NULL OR "trial_ends_at" IS NOT NULL);

-- As before (migration aktionscodes), with the kind and the days of a trial
-- among the terms that never change.
CREATE OR REPLACE FUNCTION "aera_promo_code_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Promo code % cannot be deleted', OLD."id" USING ERRCODE = 'AE037';
  END IF;
  IF TG_OP = 'UPDATE' AND (
       NEW."id" <> OLD."id" OR NEW."creator_id" <> OLD."creator_id"
       OR NEW."code" <> OLD."code" OR NEW."kind" <> OLD."kind"
       OR NEW."percent" IS DISTINCT FROM OLD."percent"
       OR NEW."months" IS DISTINCT FROM OLD."months"
       OR NEW."trial_days" IS DISTINCT FROM OLD."trial_days"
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
