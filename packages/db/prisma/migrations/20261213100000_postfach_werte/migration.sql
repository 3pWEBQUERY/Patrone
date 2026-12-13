-- Section 24: new values first, in a migration of their own. PostgreSQL
-- cannot use an enum value in the transaction that added it, and the next
-- migration names them in its checks and triggers.

-- AlterEnum
ALTER TYPE "moderation_target" ADD VALUE 'message';

-- AlterEnum
ALTER TYPE "notification_kind" ADD VALUE 'inbox_answer';
ALTER TYPE "notification_kind" ADD VALUE 'inbox_paid';
ALTER TYPE "notification_kind" ADD VALUE 'inbox_free';

-- AlterEnum
ALTER TYPE "order_kind" ADD VALUE 'message';
ALTER TYPE "order_kind" ADD VALUE 'attachment';

-- AlterEnum
ALTER TYPE "resource_type" ADD VALUE 'attachment';
