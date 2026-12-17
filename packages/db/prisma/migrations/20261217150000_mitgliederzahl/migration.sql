-- The number of members in the head of the page; the creator can hide it (F-91 point 1).
ALTER TABLE "pages" ADD COLUMN "show_member_count" BOOLEAN NOT NULL DEFAULT true;
