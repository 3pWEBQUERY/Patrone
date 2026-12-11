-- CreateEnum
CREATE TYPE "post_kind" AS ENUM ('text', 'image', 'video', 'audio', 'file', 'poll', 'link');

-- CreateEnum
CREATE TYPE "post_status" AS ENUM ('draft', 'scheduled', 'published');

-- CreateEnum
CREATE TYPE "post_audience" AS ENUM ('public', 'followers', 'members', 'tiers', 'purchase');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "media_purpose" ADD VALUE 'audio';
ALTER TYPE "media_purpose" ADD VALUE 'video';

-- AlterTable
ALTER TABLE "prices" ADD COLUMN     "post_id" UUID;

-- CreateTable
CREATE TABLE "posts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "kind" "post_kind" NOT NULL DEFAULT 'text',
    "title" TEXT NOT NULL,
    "free_body" TEXT NOT NULL DEFAULT '',
    "locked_body" TEXT NOT NULL DEFAULT '',
    "status" "post_status" NOT NULL DEFAULT 'draft',
    "publish_at" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),
    "link_url" TEXT,
    "demoted_with_tier_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_access_rules" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "kind" "post_audience" NOT NULL,
    "available_from" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ(3),

    CONSTRAINT "post_access_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_access_rule_tiers" (
    "rule_id" UUID NOT NULL,
    "tier_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,

    CONSTRAINT "post_access_rule_tiers_pkey" PRIMARY KEY ("rule_id","tier_id")
);

-- CreateTable
CREATE TABLE "post_media" (
    "post_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_media_pkey" PRIMARY KEY ("post_id","media_id")
);

-- CreateTable
CREATE TABLE "poll_options" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "poll_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "poll_votes" (
    "post_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "option_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "poll_votes_pkey" PRIMARY KEY ("post_id","user_id")
);

-- CreateTable
CREATE TABLE "post_defaults" (
    "creator_id" UUID NOT NULL,
    "audience" "post_audience" NOT NULL DEFAULT 'public',
    "single" BOOLEAN NOT NULL DEFAULT false,
    "price_template_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "post_defaults_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "post_default_tiers" (
    "creator_id" UUID NOT NULL,
    "tier_id" UUID NOT NULL,

    CONSTRAINT "post_default_tiers_pkey" PRIMARY KEY ("creator_id","tier_id")
);

-- CreateTable
CREATE TABLE "price_templates" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "price_kind" NOT NULL DEFAULT 'fixed',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "price_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_template_amounts" (
    "template_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" INTEGER NOT NULL,
    "suggested_amount" INTEGER,
    "converted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "price_template_amounts_pkey" PRIMARY KEY ("template_id","currency")
);

-- CreateIndex
CREATE INDEX "posts_creator_id_status_published_at_idx" ON "posts"("creator_id", "status", "published_at");

-- CreateIndex
CREATE INDEX "posts_demoted_with_tier_id_creator_id_idx" ON "posts"("demoted_with_tier_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "posts_creator_id_id_key" ON "posts"("creator_id", "id");

-- CreateIndex
CREATE INDEX "post_access_rules_post_id_creator_id_idx" ON "post_access_rules"("post_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_access_rules_creator_id_id_key" ON "post_access_rules"("creator_id", "id");

-- CreateIndex
CREATE INDEX "post_access_rule_tiers_tier_id_creator_id_idx" ON "post_access_rule_tiers"("tier_id", "creator_id");

-- CreateIndex
CREATE INDEX "post_access_rule_tiers_creator_id_idx" ON "post_access_rule_tiers"("creator_id");

-- CreateIndex
CREATE INDEX "post_media_creator_id_idx" ON "post_media"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_media_post_id_position_key" ON "post_media"("post_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "post_media_media_id_key" ON "post_media"("media_id");

-- CreateIndex
CREATE INDEX "poll_options_creator_id_idx" ON "poll_options"("creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "poll_options_post_id_position_key" ON "poll_options"("post_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "poll_options_id_post_id_creator_id_key" ON "poll_options"("id", "post_id", "creator_id");

-- CreateIndex
CREATE INDEX "poll_votes_option_id_idx" ON "poll_votes"("option_id");

-- CreateIndex
CREATE INDEX "poll_votes_user_id_idx" ON "poll_votes"("user_id");

-- CreateIndex
CREATE INDEX "poll_votes_creator_id_idx" ON "poll_votes"("creator_id");

-- CreateIndex
CREATE INDEX "post_default_tiers_tier_id_creator_id_idx" ON "post_default_tiers"("tier_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_templates_creator_id_id_key" ON "price_templates"("creator_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "price_templates_creator_id_name_key" ON "price_templates"("creator_id", "name");

-- CreateIndex
CREATE INDEX "price_template_amounts_creator_id_idx" ON "price_template_amounts"("creator_id");

-- CreateIndex
CREATE INDEX "prices_post_id_creator_id_idx" ON "prices"("post_id", "creator_id");

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_demoted_with_tier_id_creator_id_fkey" FOREIGN KEY ("demoted_with_tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_access_rules" ADD CONSTRAINT "post_access_rules_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_access_rules" ADD CONSTRAINT "post_access_rules_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_access_rule_tiers" ADD CONSTRAINT "post_access_rule_tiers_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_access_rule_tiers" ADD CONSTRAINT "post_access_rule_tiers_rule_id_creator_id_fkey" FOREIGN KEY ("rule_id", "creator_id") REFERENCES "post_access_rules"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_access_rule_tiers" ADD CONSTRAINT "post_access_rule_tiers_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_media_id_creator_id_fkey" FOREIGN KEY ("media_id", "creator_id") REFERENCES "media"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "poll_options" ADD CONSTRAINT "poll_options_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "poll_options" ADD CONSTRAINT "poll_options_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_option_id_post_id_creator_id_fkey" FOREIGN KEY ("option_id", "post_id", "creator_id") REFERENCES "poll_options"("id", "post_id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_defaults" ADD CONSTRAINT "post_defaults_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_defaults" ADD CONSTRAINT "post_defaults_price_template_id_creator_id_fkey" FOREIGN KEY ("price_template_id", "creator_id") REFERENCES "price_templates"("id", "creator_id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_default_tiers" ADD CONSTRAINT "post_default_tiers_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "post_defaults"("creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_default_tiers" ADD CONSTRAINT "post_default_tiers_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_templates" ADD CONSTRAINT "price_templates_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_template_amounts" ADD CONSTRAINT "price_template_amounts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_template_amounts" ADD CONSTRAINT "price_template_amounts_template_id_creator_id_fkey" FOREIGN KEY ("template_id", "creator_id") REFERENCES "price_templates"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;





-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- When a tier or a price template leaves for good, only the link to it goes;
-- the creator id stays.
ALTER TABLE "posts" DROP CONSTRAINT "posts_demoted_with_tier_id_creator_id_fkey";
ALTER TABLE "posts" ADD CONSTRAINT "posts_demoted_with_tier_id_creator_id_fkey"
  FOREIGN KEY ("demoted_with_tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id")
  ON DELETE SET NULL ("demoted_with_tier_id") ON UPDATE RESTRICT;
ALTER TABLE "post_defaults" DROP CONSTRAINT "post_defaults_price_template_id_creator_id_fkey";
ALTER TABLE "post_defaults" ADD CONSTRAINT "post_defaults_price_template_id_creator_id_fkey"
  FOREIGN KEY ("price_template_id", "creator_id") REFERENCES "price_templates"("id", "creator_id")
  ON DELETE SET NULL ("price_template_id") ON UPDATE RESTRICT;

-- Title and text as the template limits them; the two parts of the text are
-- stored as the editor sends them after the mark is taken out.
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_title_length"
    CHECK (btrim("title") = "title" AND char_length("title") BETWEEN 1 AND 120
           AND position(E'\n' IN "title") = 0 AND position(E'\r' IN "title") = 0),
  ADD CONSTRAINT "posts_body_parts"
    CHECK (btrim("free_body", E' \t\n') = "free_body" AND btrim("locked_body", E' \t\n') = "locked_body"
           AND position(E'\r' IN "free_body") = 0 AND position(E'\r' IN "locked_body") = 0
           AND char_length("free_body") + char_length("locked_body") <= 8000),
  ADD CONSTRAINT "posts_link"
    CHECK (("kind" = 'link') = ("link_url" IS NOT NULL)
           AND ("link_url" IS NULL
                OR (char_length("link_url") <= 2048 AND "link_url" ~ '^https?://[^[:space:]]+$'))),
  -- A scheduled post carries the time it goes live as its publication time,
  -- so fans see it in its place as soon as it is due.
  ADD CONSTRAINT "posts_scheduled_has_time"
    CHECK ("status" <> 'scheduled' OR ("publish_at" IS NOT NULL AND "published_at" IS NOT DISTINCT FROM "publish_at")),
  ADD CONSTRAINT "posts_published_has_time"
    CHECK ("status" <> 'published' OR ("published_at" IS NOT NULL AND "publish_at" IS NULL)),
  ADD CONSTRAINT "posts_demoted_is_draft" CHECK ("demoted_with_tier_id" IS NULL OR "status" = 'draft');

-- Scheduled posts, for the cron job; the trash, for the purge.
CREATE INDEX "posts_scheduled_idx" ON "posts" ("publish_at")
  WHERE "status" = 'scheduled' AND "deleted_at" IS NULL;
CREATE INDEX "posts_deleted_at_idx" ON "posts" ("deleted_at") WHERE "deleted_at" IS NOT NULL;

-- A post keeps its kind while it holds files or answers: they would no
-- longer fit. The API removes them first.
CREATE FUNCTION "aera_post_kind_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kind" IS DISTINCT FROM OLD."kind" AND (
       EXISTS (SELECT 1 FROM "post_media" WHERE "post_id" = OLD."id")
    OR EXISTS (SELECT 1 FROM "poll_options" WHERE "post_id" = OLD."id")) THEN
    RAISE EXCEPTION 'Post % holds files or answers and cannot change its kind', OLD."id"
      USING ERRCODE = 'AE017';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "posts_kind_guard" BEFORE UPDATE OF "kind" ON "posts"
  FOR EACH ROW EXECUTE FUNCTION "aera_post_kind_guard"();

-- A post shows uploads made for its kind: pictures in a picture post, a
-- video in a video post, and so on. The row of the post is locked, so its
-- kind cannot change at the same time.
CREATE FUNCTION "aera_post_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  post_kind TEXT;
  upload_purpose TEXT;
BEGIN
  SELECT "kind"::text INTO post_kind FROM "posts" WHERE "id" = NEW."post_id" FOR SHARE;
  SELECT "purpose"::text INTO upload_purpose FROM "media" WHERE "id" = NEW."media_id";
  IF post_kind IS NULL OR upload_purpose IS NULL
     OR post_kind NOT IN ('image', 'video', 'audio', 'file') OR upload_purpose <> post_kind THEN
    RAISE EXCEPTION 'Post % of kind % cannot show an upload made as %', NEW."post_id", post_kind, upload_purpose
      USING ERRCODE = 'AE015';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "post_media_guard" BEFORE INSERT OR UPDATE OF "post_id", "media_id" ON "post_media"
  FOR EACH ROW EXECUTE FUNCTION "aera_post_media_guard"();

ALTER TABLE "post_media"
  ADD CONSTRAINT "post_media_position_positive" CHECK ("position" >= 0);

-- Answers belong to poll posts.
CREATE FUNCTION "aera_poll_option_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "posts" WHERE "id" = NEW."post_id" AND "kind" = 'poll' FOR SHARE) THEN
    RAISE EXCEPTION 'Post % is not a poll', NEW."post_id" USING ERRCODE = 'AE015';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "poll_options_guard" BEFORE INSERT OR UPDATE OF "post_id" ON "poll_options"
  FOR EACH ROW EXECUTE FUNCTION "aera_poll_option_guard"();

ALTER TABLE "poll_options"
  ADD CONSTRAINT "poll_options_label_length"
    CHECK (btrim("label") = "label" AND char_length("label") BETWEEN 1 AND 100
           AND position(E'\n' IN "label") = 0 AND position(E'\r' IN "label") = 0),
  ADD CONSTRAINT "poll_options_position_range" CHECK ("position" BETWEEN 0 AND 9);

-- ── Who may read a post: kept with its time (PRD section 5) ──────────────

-- The rules in force, for the access check.
CREATE INDEX "post_access_rules_current" ON "post_access_rules" ("post_id")
  WHERE "superseded_at" IS NULL;

-- A rule never changes; it can only be marked as superseded, once. It is
-- removed only with its post, when the post leaves the trash for good.
CREATE FUNCTION "aera_post_rule_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Depth 1: a DELETE on this table; deeper: the cascade from the post.
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'Access rule % is kept; supersede it instead', OLD."id" USING ERRCODE = 'AE016';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."post_id", NEW."kind", NEW."available_from", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."post_id", OLD."kind", OLD."available_from", OLD."created_at")
     OR (OLD."superseded_at" IS NOT NULL AND NEW."superseded_at" IS DISTINCT FROM OLD."superseded_at") THEN
    RAISE EXCEPTION 'Access rule % cannot change; add new rules instead', OLD."id" USING ERRCODE = 'AE016';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "post_access_rules_guard" BEFORE UPDATE OR DELETE ON "post_access_rules"
  FOR EACH ROW EXECUTE FUNCTION "aera_post_rule_guard"();

ALTER TABLE "post_access_rules"
  ADD CONSTRAINT "post_access_rules_superseded_after_created"
    CHECK ("superseded_at" IS NULL OR "superseded_at" >= "created_at");

-- The tiers of a rule: only for rules of kind `tiers` that are in force when
-- they are added, only paid tiers, never changed afterwards. They go with
-- their rule or with their tier.
CREATE FUNCTION "aera_post_rule_tier_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'The tiers of access rule % cannot change', OLD."rule_id" USING ERRCODE = 'AE016';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'The tiers of access rule % are kept', OLD."rule_id" USING ERRCODE = 'AE016';
    END IF;
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "post_access_rules"
                 WHERE "id" = NEW."rule_id" AND "kind" = 'tiers' AND "superseded_at" IS NULL) THEN
    RAISE EXCEPTION 'Access rule % does not take tiers', NEW."rule_id" USING ERRCODE = 'AE016';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "tiers" WHERE "id" = NEW."tier_id" AND "kind" = 'paid') THEN
    RAISE EXCEPTION 'Tier % is not a paid tier', NEW."tier_id" USING ERRCODE = 'AE016';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "post_access_rule_tiers_guard" BEFORE INSERT OR UPDATE OR DELETE ON "post_access_rule_tiers"
  FOR EACH ROW EXECUTE FUNCTION "aera_post_rule_tier_guard"();

-- The defaults name paid tiers only.
CREATE FUNCTION "aera_post_default_tier_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "tiers" WHERE "id" = NEW."tier_id" AND "kind" = 'paid') THEN
    RAISE EXCEPTION 'Tier % is not a paid tier', NEW."tier_id" USING ERRCODE = 'AE016';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "post_default_tiers_guard" BEFORE INSERT OR UPDATE ON "post_default_tiers"
  FOR EACH ROW EXECUTE FUNCTION "aera_post_default_tier_guard"();

-- ── Prices of posts (E-3, V-2) ──────────────────────────────────────────

ALTER TABLE "prices"
  DROP CONSTRAINT "prices_one_owner",
  ADD CONSTRAINT "prices_one_owner" CHECK (num_nonnulls("tier_id", "product_id", "post_id") = 1),
  DROP CONSTRAINT "prices_flexible_for_products",
  ADD CONSTRAINT "prices_flexible_not_for_tiers" CHECK ("kind" = 'fixed' OR "tier_id" IS NULL);

-- One price in force per post and currency.
CREATE UNIQUE INDEX "prices_current_post" ON "prices" ("post_id", "currency")
  WHERE "superseded_at" IS NULL AND "post_id" IS NOT NULL;

-- A price never changes: the post joins the rule of AE009.
CREATE OR REPLACE FUNCTION "aera_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."creator_id", NEW."tier_id", NEW."product_id", NEW."post_id", NEW."kind",
      NEW."amount", NEW."suggested_amount", NEW."currency", NEW."interval", NEW."converted",
      NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."tier_id", OLD."product_id", OLD."post_id", OLD."kind",
      OLD."amount", OLD."suggested_amount", OLD."currency", OLD."interval", OLD."converted",
      OLD."created_at")
     OR (OLD."superseded_at" IS NOT NULL AND NEW."superseded_at" IS DISTINCT FROM OLD."superseded_at") THEN
    RAISE EXCEPTION 'Price % cannot change; add a new price instead', OLD."id" USING ERRCODE = 'AE009';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "price_templates"
  ADD CONSTRAINT "price_templates_name_length"
    CHECK (btrim("name") = "name" AND char_length("name") BETWEEN 1 AND 40
           AND position(E'\n' IN "name") = 0 AND position(E'\r' IN "name") = 0);

ALTER TABLE "price_template_amounts"
  ADD CONSTRAINT "price_template_amounts_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "price_template_amounts_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "price_template_amounts_suggested"
    CHECK ("suggested_amount" IS NULL OR "suggested_amount" >= "amount");
