-- Section 22: new values first, in a migration of their own. PostgreSQL
-- cannot use an enum value in the transaction that added it, and the next
-- migration names both in its checks and its backfill.

-- AlterEnum
ALTER TYPE "ledger_kind" ADD VALUE 'transfer_reversal';

-- AlterEnum
ALTER TYPE "transfer_status" ADD VALUE 'settled';
