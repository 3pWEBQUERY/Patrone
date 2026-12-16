-- CreateEnum: the plan of a creator (F-12). In stage 1 only an admin sets it
-- (A-9); booking Pro oneself waits for the fee model (PRD section 2).
CREATE TYPE "creator_plan" AS ENUM ('standard', 'pro');

-- AlterTable: every creator starts on the standard plan.
ALTER TABLE "creators" ADD COLUMN "plan" "creator_plan" NOT NULL DEFAULT 'standard';

-- AlterTable: «Erstellt mit Aera» in the foot of the page (S-7). The creator's
-- choice; only the Pro plan hides the line, so it is kept when the plan ends.
ALTER TABLE "pages" ADD COLUMN "made_with" BOOLEAN NOT NULL DEFAULT true;
