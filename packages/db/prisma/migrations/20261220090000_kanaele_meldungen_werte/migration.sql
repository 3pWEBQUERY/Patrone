-- Section 31 part 7c-1, F-98 point 4: illegal channel messages go to the
-- moderation of Aera. A value added to an enum is usable only once its
-- transaction has ended, so it comes in a migration of its own.

-- AlterEnum
ALTER TYPE "moderation_target" ADD VALUE 'channel_message';
