-- CreateEnum
CREATE TYPE "post_mailing_state" AS ENUM ('pending', 'sending', 'sent');

-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM ('new_post');

-- AlterTable: the words of a post for the search over a creator's posts
-- (I-5), kept by Postgres itself. The configuration «simple» splits words
-- without stemming them, so that it reads every language alike; the search
-- compares the beginnings of words.
ALTER TABLE "posts"
  ADD COLUMN "search_title" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "title")) STORED,
  ADD COLUMN "search_free" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "free_body")) STORED,
  ADD COLUMN "search_locked" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "locked_body")) STORED;

-- CreateTable
CREATE TABLE "post_tags" (
    "post_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "position" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_tags_pkey" PRIMARY KEY ("post_id","key")
);

-- CreateTable
CREATE TABLE "collections" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_posts" (
    "collection_id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_posts_pkey" PRIMARY KEY ("collection_id","post_id")
);

-- CreateTable
CREATE TABLE "post_mailings" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "state" "post_mailing_state" NOT NULL DEFAULT 'pending',
    "started_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "recipients" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "post_mailings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_mailing_recipients" (
    "mailing_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "whole" BOOLEAN NOT NULL,
    "queued_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_mailing_recipients_pkey" PRIMARY KEY ("mailing_id","user_id")
);

-- CreateTable
CREATE TABLE "notification_prefs" (
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "email" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_prefs_pkey" PRIMARY KEY ("user_id","creator_id","kind")
);

-- CreateIndex
CREATE INDEX "post_tags_creator_id_key_idx" ON "post_tags"("creator_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "post_tags_post_id_position_key" ON "post_tags"("post_id", "position");

-- CreateIndex
CREATE INDEX "collections_creator_id_position_idx" ON "collections"("creator_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "collections_creator_id_id_key" ON "collections"("creator_id", "id");

-- CreateIndex
CREATE INDEX "collection_posts_post_id_creator_id_idx" ON "collection_posts"("post_id", "creator_id");

-- CreateIndex
CREATE INDEX "collection_posts_creator_id_idx" ON "collection_posts"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_mailings_post_id_key" ON "post_mailings"("post_id");

-- CreateIndex
CREATE INDEX "post_mailings_state_started_at_idx" ON "post_mailings"("state", "started_at");

-- CreateIndex
CREATE INDEX "post_mailings_creator_id_idx" ON "post_mailings"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_mailings_creator_id_id_key" ON "post_mailings"("creator_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "post_mailings_post_id_creator_id_key" ON "post_mailings"("post_id", "creator_id");

-- CreateIndex
CREATE INDEX "post_mailing_recipients_user_id_idx" ON "post_mailing_recipients"("user_id");

-- CreateIndex
CREATE INDEX "post_mailing_recipients_creator_id_idx" ON "post_mailing_recipients"("creator_id");

-- CreateIndex
CREATE INDEX "notification_prefs_creator_id_kind_idx" ON "notification_prefs"("creator_id", "kind");

-- AddForeignKey
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collections" ADD CONSTRAINT "collections_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_posts" ADD CONSTRAINT "collection_posts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_posts" ADD CONSTRAINT "collection_posts_collection_id_creator_id_fkey" FOREIGN KEY ("collection_id", "creator_id") REFERENCES "collections"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_posts" ADD CONSTRAINT "collection_posts_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_mailings" ADD CONSTRAINT "post_mailings_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_mailings" ADD CONSTRAINT "post_mailings_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_mailing_recipients" ADD CONSTRAINT "post_mailing_recipients_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_mailing_recipients" ADD CONSTRAINT "post_mailing_recipients_mailing_id_creator_id_fkey" FOREIGN KEY ("mailing_id", "creator_id") REFERENCES "post_mailings"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_mailing_recipients" ADD CONSTRAINT "post_mailing_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Keywords and collections (PRD I-5) ─────────────────────────────────

-- A keyword as written: one line, trimmed, 1 to 30 characters; at most 10
-- per post. Its key is the keyword in lower case, set by the application.
ALTER TABLE "post_tags"
  ADD CONSTRAINT "post_tags_tag_valid"
    CHECK (btrim("tag") = "tag" AND char_length("tag") BETWEEN 1 AND 30
           AND "tag" !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "post_tags_key_valid"
    CHECK (btrim("key") = "key" AND char_length("key") BETWEEN 1 AND 30),
  ADD CONSTRAINT "post_tags_position_valid" CHECK ("position" BETWEEN 0 AND 9);

ALTER TABLE "collections"
  ADD CONSTRAINT "collections_title_valid"
    CHECK (btrim("title") = "title" AND char_length("title") BETWEEN 1 AND 60
           AND "title" !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "collections_description_valid"
    CHECK (btrim("description") = "description" AND char_length("description") <= 280),
  ADD CONSTRAINT "collections_position_valid" CHECK ("position" >= 0);

-- ── Post e-mails (PRD I-8) ─────────────────────────────────────────────

-- A mailing is taken on before it is sent, and sent with its count.
ALTER TABLE "post_mailings"
  ADD CONSTRAINT "post_mailings_state_valid"
    CHECK (("state" = 'pending' AND "sent_at" IS NULL AND "recipients" IS NULL)
        OR ("state" = 'sending' AND "started_at" IS NOT NULL AND "sent_at" IS NULL
            AND "recipients" IS NULL)
        OR ("state" = 'sent' AND "started_at" IS NOT NULL AND "sent_at" IS NOT NULL
            AND "recipients" IS NOT NULL AND "recipients" >= 0));
