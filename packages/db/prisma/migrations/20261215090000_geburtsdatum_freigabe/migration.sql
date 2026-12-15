-- F-37 point 2: once the payout is set up, the birth date stays as it is;
-- support allows one more change, which clears this again.
ALTER TABLE "users" ADD COLUMN "birth_date_unlocked_at" TIMESTAMPTZ(3);
