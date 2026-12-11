-- CreateEnum
CREATE TYPE "creator_type" AS ENUM ('streamer', 'video', 'music', 'art', 'text', 'knowledge', 'community', 'other');

-- CreateEnum
CREATE TYPE "area" AS ENUM ('posts', 'membership', 'tips', 'shop', 'inbox', 'stream', 'courses', 'forum');

-- CreateEnum
CREATE TYPE "onboarding_step" AS ENUM ('name', 'consent', 'types', 'areas', 'look', 'offer', 'done');

-- CreateEnum
CREATE TYPE "first_offer" AS ENUM ('tier', 'tip', 'none');

-- CreateEnum
CREATE TYPE "guardian_consent_status" AS ENUM ('requested', 'given', 'revoked');

-- CreateEnum
CREATE TYPE "price_interval" AS ENUM ('month');

-- CreateEnum
CREATE TYPE "onboarding_event_kind" AS ENUM ('completed', 'finished', 'offer_skipped');

-- AlterTable
ALTER TABLE "creators" ADD COLUMN     "areas_off" "area"[] DEFAULT ARRAY[]::"area"[],
ADD COLUMN     "areas_on" "area"[] DEFAULT ARRAY[]::"area"[],
ADD COLUMN     "types" "creator_type"[] DEFAULT ARRAY[]::"creator_type"[];

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "birth_date" DATE,
ADD COLUMN     "measurement_consent_version" TEXT,
ADD COLUMN     "measurement_consented_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "pages" (
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "avatar_id" UUID,
    "cover_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pages_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "themes" (
    "creator_id" UUID NOT NULL,
    "accent_color" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "themes_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "creator_onboarding" (
    "creator_id" UUID NOT NULL,
    "step_reached" "onboarding_step" NOT NULL,
    "step_entered_at" TIMESTAMPTZ(3) NOT NULL,
    "first_offer" "first_offer",
    "tier_id" UUID,
    "patreon_move_planned" BOOLEAN NOT NULL DEFAULT false,
    "measurement_subject" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "creator_onboarding_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "guardian_consents" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "guardian_name" TEXT NOT NULL,
    "guardian_email" TEXT NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "status" "guardian_consent_status" NOT NULL DEFAULT 'requested',
    "text_version" TEXT,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "given_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "replaced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guardian_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tiers" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prices" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "tier_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "interval" "price_interval" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ(3),

    CONSTRAINT "prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tip_settings" (
    "creator_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amounts" INTEGER[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tip_settings_pkey" PRIMARY KEY ("creator_id")
);

-- CreateTable
CREATE TABLE "onboarding_events" (
    "id" UUID NOT NULL,
    "subject" UUID NOT NULL,
    "step" "onboarding_step" NOT NULL,
    "kind" "onboarding_event_kind" NOT NULL,
    "duration_ms" INTEGER,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "onboarding_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pages_avatar_id_idx" ON "pages"("avatar_id");

-- CreateIndex
CREATE INDEX "pages_cover_id_idx" ON "pages"("cover_id");

-- CreateIndex
CREATE UNIQUE INDEX "guardian_consents_token_hash_key" ON "guardian_consents"("token_hash");

-- CreateIndex
CREATE INDEX "guardian_consents_creator_id_idx" ON "guardian_consents"("creator_id");

-- CreateIndex
CREATE INDEX "guardian_consents_user_id_idx" ON "guardian_consents"("user_id");

-- CreateIndex
CREATE INDEX "tiers_creator_id_position_idx" ON "tiers"("creator_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "tiers_creator_id_id_key" ON "tiers"("creator_id", "id");

-- CreateIndex
CREATE INDEX "prices_creator_id_idx" ON "prices"("creator_id");

-- CreateIndex
CREATE INDEX "prices_tier_id_creator_id_idx" ON "prices"("tier_id", "creator_id");

-- CreateIndex
CREATE INDEX "onboarding_events_subject_idx" ON "onboarding_events"("subject");

-- CreateIndex
CREATE INDEX "onboarding_events_occurred_at_idx" ON "onboarding_events"("occurred_at");

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_avatar_id_fkey" FOREIGN KEY ("avatar_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_cover_id_fkey" FOREIGN KEY ("cover_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "themes" ADD CONSTRAINT "themes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "creator_onboarding" ADD CONSTRAINT "creator_onboarding_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "creator_onboarding" ADD CONSTRAINT "creator_onboarding_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "guardian_consents" ADD CONSTRAINT "guardian_consents_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "guardian_consents" ADD CONSTRAINT "guardian_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tiers" ADD CONSTRAINT "tiers_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tip_settings" ADD CONSTRAINT "tip_settings_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Rules Prisma cannot express ─────────────────────────────────────────

ALTER TABLE "users"
  ADD CONSTRAINT "users_birth_date_range" CHECK ("birth_date" >= DATE '1900-01-01'),
  ADD CONSTRAINT "users_measurement_consent_complete"
    CHECK (("measurement_consent_version" IS NULL) = ("measurement_consented_at" IS NULL)),
  ADD CONSTRAINT "users_measurement_consent_version"
    CHECK (char_length("measurement_consent_version") BETWEEN 1 AND 40);

ALTER TABLE "creators"
  ADD CONSTRAINT "creators_types_present" CHECK ("types" IS NOT NULL),
  ADD CONSTRAINT "creators_areas_present" CHECK ("areas_on" IS NOT NULL AND "areas_off" IS NOT NULL),
  -- An area is switched on or off by the creator, never both.
  ADD CONSTRAINT "creators_areas_disjoint" CHECK (NOT ("areas_on" && "areas_off"));

ALTER TABLE "pages"
  ADD CONSTRAINT "pages_name_length"
    CHECK (btrim("name") = "name" AND char_length("name") BETWEEN 2 AND 60);

ALTER TABLE "themes"
  ADD CONSTRAINT "themes_accent_color_hex" CHECK ("accent_color" ~ '^#[0-9a-f]{6}$');

ALTER TABLE "creator_onboarding"
  ADD CONSTRAINT "creator_onboarding_tier_with_offer"
    CHECK (("tier_id" IS NOT NULL) = ("first_offer" IS NOT DISTINCT FROM 'tier')),
  ADD CONSTRAINT "creator_onboarding_completed_at_done"
    CHECK ("completed_at" IS NULL OR "step_reached" = 'done');

ALTER TABLE "guardian_consents"
  ADD CONSTRAINT "guardian_consents_name_length"
    CHECK (btrim("guardian_name") = "guardian_name" AND char_length("guardian_name") BETWEEN 2 AND 80),
  ADD CONSTRAINT "guardian_consents_email_lower"
    CHECK ("guardian_email" = lower("guardian_email") AND char_length("guardian_email") BETWEEN 3 AND 254
           AND position('@' IN "guardian_email") > 1),
  ADD CONSTRAINT "guardian_consents_token_length" CHECK (octet_length("token_hash") = 32),
  ADD CONSTRAINT "guardian_consents_given_complete"
    CHECK (("status" = 'requested') = ("given_at" IS NULL) AND ("given_at" IS NULL) = ("text_version" IS NULL)),
  ADD CONSTRAINT "guardian_consents_revoked_complete" CHECK (("status" = 'revoked') = ("revoked_at" IS NOT NULL)),
  ADD CONSTRAINT "guardian_consents_text_version" CHECK (char_length("text_version") BETWEEN 1 AND 40);

-- One request in force per creator; replaced ones stay as history.
CREATE UNIQUE INDEX "guardian_consents_current" ON "guardian_consents" ("creator_id") WHERE "replaced_at" IS NULL;

ALTER TABLE "tiers"
  ADD CONSTRAINT "tiers_name_length" CHECK (btrim("name") = "name" AND char_length("name") BETWEEN 1 AND 40),
  ADD CONSTRAINT "tiers_position_positive" CHECK ("position" >= 0);

ALTER TABLE "prices"
  ADD CONSTRAINT "prices_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "prices_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$');

-- One price in force per tier, currency and interval.
CREATE UNIQUE INDEX "prices_current" ON "prices" ("tier_id", "currency", "interval") WHERE "superseded_at" IS NULL;

ALTER TABLE "tip_settings"
  ADD CONSTRAINT "tip_settings_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "tip_settings_amounts"
    CHECK ("amounts" IS NOT NULL AND cardinality("amounts") BETWEEN 1 AND 10 AND 0 < ALL ("amounts"));

ALTER TABLE "onboarding_events"
  ADD CONSTRAINT "onboarding_events_duration" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0),
  ADD CONSTRAINT "onboarding_events_finished_done" CHECK (("kind" = 'finished') = ("step" = 'done'));

-- The profile and cover picture of a page are pictures of the same creator,
-- made for that purpose.
CREATE FUNCTION "aera_page_media_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."avatar_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "media"
    WHERE "id" = NEW."avatar_id" AND "creator_id" = NEW."creator_id" AND "purpose" = 'avatar'
  ) THEN
    RAISE EXCEPTION 'Page % can only show a profile picture of its own creator', NEW."creator_id"
      USING ERRCODE = 'AE008';
  END IF;
  IF NEW."cover_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "media"
    WHERE "id" = NEW."cover_id" AND "creator_id" = NEW."creator_id" AND "purpose" = 'cover'
  ) THEN
    RAISE EXCEPTION 'Page % can only show a cover picture of its own creator', NEW."creator_id"
      USING ERRCODE = 'AE008';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "pages_media_guard" BEFORE INSERT OR UPDATE OF "avatar_id", "cover_id", "creator_id" ON "pages"
  FOR EACH ROW EXECUTE FUNCTION "aera_page_media_guard"();

-- A price never changes; it can only be marked as superseded, once (V-7).
CREATE FUNCTION "aera_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."creator_id", NEW."tier_id", NEW."amount", NEW."currency", NEW."interval", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."tier_id", OLD."amount", OLD."currency", OLD."interval", OLD."created_at")
     OR (OLD."superseded_at" IS NOT NULL AND NEW."superseded_at" IS DISTINCT FROM OLD."superseded_at") THEN
    RAISE EXCEPTION 'Price % cannot change; add a new price instead', OLD."id" USING ERRCODE = 'AE009';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "prices_guard" BEFORE UPDATE ON "prices"
  FOR EACH ROW EXECUTE FUNCTION "aera_price_guard"();

-- A consent request keeps who asked whom; its status only moves forward
-- (requested → given → revoked), and a replaced request stays as it was.
CREATE FUNCTION "aera_guardian_consent_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."creator_id", NEW."user_id", NEW."guardian_name", NEW."guardian_email",
      NEW."token_hash", NEW."requested_at", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."user_id", OLD."guardian_name", OLD."guardian_email",
      OLD."token_hash", OLD."requested_at", OLD."created_at") THEN
    RAISE EXCEPTION 'Consent request % cannot change whom it asks', OLD."id" USING ERRCODE = 'AE010';
  END IF;
  IF OLD."replaced_at" IS NOT NULL AND
     (NEW."status", NEW."given_at", NEW."revoked_at", NEW."text_version", NEW."replaced_at")
     IS DISTINCT FROM
     (OLD."status", OLD."given_at", OLD."revoked_at", OLD."text_version", OLD."replaced_at") THEN
    RAISE EXCEPTION 'Consent request % was replaced', OLD."id" USING ERRCODE = 'AE010';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'requested' AND NEW."status" = 'given')
    OR (OLD."status" = 'given' AND NEW."status" = 'revoked')) THEN
    RAISE EXCEPTION 'Consent request % cannot go from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'AE010';
  END IF;
  IF (OLD."given_at" IS NOT NULL AND (NEW."given_at", NEW."text_version") IS DISTINCT FROM (OLD."given_at", OLD."text_version"))
     OR (OLD."revoked_at" IS NOT NULL AND NEW."revoked_at" IS DISTINCT FROM OLD."revoked_at") THEN
    RAISE EXCEPTION 'Consent request % keeps when and to what was agreed', OLD."id" USING ERRCODE = 'AE010';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "guardian_consents_guard" BEFORE UPDATE ON "guardian_consents"
  FOR EACH ROW EXECUTE FUNCTION "aera_guardian_consent_guard"();
