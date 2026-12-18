-- Section 31 part 6b-2a, F-95 point 1: illegal topics and answers of a
-- forum go to the moderation of Aera. A value added to an enum is usable
-- only once its transaction has ended, so it comes in a migration of its
-- own.

-- AlterEnum
ALTER TYPE "moderation_target" ADD VALUE 'forum_topic';
ALTER TYPE "moderation_target" ADD VALUE 'forum_reply';
