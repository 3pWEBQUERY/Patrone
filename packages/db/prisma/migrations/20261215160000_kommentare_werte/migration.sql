-- Section 30, F-46: the moderation reviews and locks comments. A value
-- added to an enum is usable only once its transaction has ended, so it
-- comes in a migration of its own.

-- AlterEnum
ALTER TYPE "moderation_target" ADD VALUE 'comment';
