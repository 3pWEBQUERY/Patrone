-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "glass_show_comment_count" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "glass_show_comment_count" BOOLEAN,
ADD COLUMN     "pinned_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "display_name" TEXT;

-- CreateTable
CREATE TABLE "post_comments" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "as_creator" BOOLEAN NOT NULL,
    "parent_id" UUID,
    "body" TEXT,
    "removed_at" TIMESTAMPTZ(3),
    "pinned_at" TIMESTAMPTZ(3),
    "locked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_hearts" (
    "post_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_hearts_pkey" PRIMARY KEY ("post_id","user_id")
);

-- CreateIndex
CREATE INDEX "post_comments_post_id_created_at_idx" ON "post_comments"("post_id", "created_at");

-- CreateIndex
CREATE INDEX "post_comments_parent_id_creator_id_idx" ON "post_comments"("parent_id", "creator_id");

-- CreateIndex
CREATE INDEX "post_comments_author_id_idx" ON "post_comments"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_comments_creator_id_id_key" ON "post_comments"("creator_id", "id");

-- CreateIndex
CREATE INDEX "post_hearts_user_id_idx" ON "post_hearts"("user_id");

-- CreateIndex
CREATE INDEX "post_hearts_creator_id_idx" ON "post_hearts"("creator_id");

-- AddForeignKey
ALTER TABLE "post_comments" ADD CONSTRAINT "post_comments_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_comments" ADD CONSTRAINT "post_comments_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_comments" ADD CONSTRAINT "post_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_comments" ADD CONSTRAINT "post_comments_parent_id_creator_id_fkey" FOREIGN KEY ("parent_id", "creator_id") REFERENCES "post_comments"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_hearts" ADD CONSTRAINT "post_hearts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_hearts" ADD CONSTRAINT "post_hearts_post_id_creator_id_fkey" FOREIGN KEY ("post_id", "creator_id") REFERENCES "posts"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_hearts" ADD CONSTRAINT "post_hearts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Comments, hearts and pins (F-46) ──────────────────────────────────

-- The name under a comment: 2 to 40 characters, one line, trimmed.
ALTER TABLE "users"
  ADD CONSTRAINT "users_display_name_valid"
    CHECK ("display_name" IS NULL
           OR ("aera_clean_text"("display_name", 40, true) AND char_length("display_name") >= 2));

-- A deleted account keeps no name either.
ALTER TABLE "users" DROP CONSTRAINT "users_anonymized_blank";
ALTER TABLE "users"
  ADD CONSTRAINT "users_anonymized_blank" CHECK (
    "anonymized_at" IS NULL OR (
      "email" = "id"::text || '@deleted.invalid'
      AND "birth_date" IS NULL
      AND "measurement_consent_version" IS NULL
      AND "measurement_consented_at" IS NULL
      AND "platform_role" IS NULL
      AND "display_name" IS NULL
    )
  );

-- A post with its own glass keeps showing the number of comments, as the
-- page does by default.
UPDATE "posts" SET "glass_show_comment_count" = true WHERE "glass_strength" IS NOT NULL;

ALTER TABLE "posts" DROP CONSTRAINT "posts_glass_whole";
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_glass_whole"
    CHECK (num_nulls("glass_strength", "glass_show_title", "glass_show_date",
                     "glass_show_media_count", "glass_show_duration",
                     "glass_show_file_details", "glass_text", "glass_teaser",
                     "glass_show_comment_count") IN (0, 9));

-- The text of a comment, until it is deleted; a pin only on a comment that
-- answers none and is not deleted.
ALTER TABLE "post_comments"
  ADD CONSTRAINT "post_comments_body_valid"
    CHECK (("body" IS NULL) = ("removed_at" IS NOT NULL)
           AND ("body" IS NULL OR "aera_clean_text"("body", 2000, false))),
  ADD CONSTRAINT "post_comments_pin_on_top"
    CHECK ("pinned_at" IS NULL OR ("parent_id" IS NULL AND "removed_at" IS NULL));

-- One pinned comment per post.
CREATE UNIQUE INDEX "post_comments_one_pinned" ON "post_comments"("post_id")
  WHERE "pinned_at" IS NOT NULL;

-- An answer answers a comment under the same post that answers none (one
-- level). What was written stays: only its deletion, its pin and its lock
-- change. A row goes only with its post.
--   AE031  a comment against these rules
CREATE FUNCTION "aera_comment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."removed_at" IS NOT NULL OR NEW."pinned_at" IS NOT NULL THEN
      RAISE EXCEPTION 'A new comment is neither deleted nor pinned' USING ERRCODE = 'AE031';
    END IF;
    IF NEW."parent_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "post_comments"
       WHERE "id" = NEW."parent_id" AND "creator_id" = NEW."creator_id"
         AND "post_id" = NEW."post_id" AND "parent_id" IS NULL
    ) THEN
      RAISE EXCEPTION 'Comment % answers no comment of its post', NEW."id" USING ERRCODE = 'AE031';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."creator_id" IS DISTINCT FROM OLD."creator_id"
     OR NEW."post_id" IS DISTINCT FROM OLD."post_id"
     OR NEW."author_id" IS DISTINCT FROM OLD."author_id"
     OR NEW."as_creator" IS DISTINCT FROM OLD."as_creator"
     OR NEW."parent_id" IS DISTINCT FROM OLD."parent_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR (NEW."body" IS DISTINCT FROM OLD."body" AND NEW."body" IS NOT NULL)
     OR (OLD."removed_at" IS NOT NULL AND NEW."removed_at" IS DISTINCT FROM OLD."removed_at") THEN
    RAISE EXCEPTION 'Comment % keeps what was written; only its deletion, pin and lock change',
      OLD."id" USING ERRCODE = 'AE031';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "post_comments_guard" BEFORE INSERT OR UPDATE ON "post_comments"
  FOR EACH ROW EXECUTE FUNCTION "aera_comment_guard"();
-- Locked and unlocked only with a moderation action (A-4).
CREATE TRIGGER "post_comments_lock_guard" BEFORE INSERT OR UPDATE OF "locked_at" ON "post_comments"
  FOR EACH ROW EXECUTE FUNCTION "aera_lock_guard"('comment');

-- At most three posts held at the top of a page; the creator's row is
-- locked, so two pins at once count each other.
--   AE032  a fourth pinned post
CREATE FUNCTION "aera_post_pin_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."pinned_at" IS NULL OR (TG_OP = 'UPDATE' AND OLD."pinned_at" IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM "creators" WHERE "id" = NEW."creator_id" FOR UPDATE;
  IF (SELECT count(*) FROM "posts"
       WHERE "creator_id" = NEW."creator_id" AND "id" <> NEW."id"
         AND "pinned_at" IS NOT NULL AND "deleted_at" IS NULL) >= 3 THEN
    RAISE EXCEPTION 'At most three pinned posts per page' USING ERRCODE = 'AE032';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "posts_pin_limit" BEFORE INSERT OR UPDATE OF "pinned_at" ON "posts"
  FOR EACH ROW EXECUTE FUNCTION "aera_post_pin_limit"();
