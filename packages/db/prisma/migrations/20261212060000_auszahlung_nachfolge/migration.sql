-- Section 18, F-09: at 18 the creator opens a payout account of their own.
-- Until Stripe lets it receive transfers, payouts keep going to the
-- guardian's account; the new one waits beside it as a candidate.

-- AlterTable
ALTER TABLE "payout_accounts" ADD COLUMN     "candidate" BOOLEAN NOT NULL DEFAULT false;

-- One current account per creator, and at most one candidate beside it.
DROP INDEX "payout_accounts_one_current";

CREATE UNIQUE INDEX "payout_accounts_one_current" ON "payout_accounts" ("creator_id")
  WHERE "replaced_at" IS NULL AND NOT "candidate";

CREATE UNIQUE INDEX "payout_accounts_one_candidate" ON "payout_accounts" ("creator_id")
  WHERE "replaced_at" IS NULL AND "candidate";
