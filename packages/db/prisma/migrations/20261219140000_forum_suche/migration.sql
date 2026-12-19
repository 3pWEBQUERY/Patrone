-- AlterTable: the words of topics and answers for the forum's search
-- (F-96 point 3), kept by Postgres itself as for posts (migration
-- sammlungen): the configuration «simple» reads every language alike, and
-- the search compares the beginnings of words. A deleted topic or answer
-- has no text and so no words.
ALTER TABLE "forum_topics"
  ADD COLUMN "search_text" tsvector
    GENERATED ALWAYS AS (
      to_tsvector('simple'::regconfig, COALESCE("title", '') || ' ' || COALESCE("body", ''))
    ) STORED;

ALTER TABLE "forum_replies"
  ADD COLUMN "search_text" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "body")) STORED;
