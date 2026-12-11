-- CreateEnum
CREATE TYPE "platform_role" AS ENUM ('admin');

-- CreateEnum
CREATE TYPE "sign_in_method" AS ENUM ('email_link', 'passkey', 'apple', 'google');

-- CreateEnum
CREATE TYPE "oauth_provider" AS ENUM ('apple', 'google');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "locale" TEXT NOT NULL DEFAULT 'de-CH',
ADD COLUMN     "platform_role" "platform_role";

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "method" "sign_in_method" NOT NULL,
    "second_factor_at" TIMESTAMPTZ(3),
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sign_in_links" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "browser_hash" BYTEA NOT NULL,
    "locale" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "sign_in_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "passkeys" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "credential_id" BYTEA NOT NULL,
    "public_key" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL,
    "transports" TEXT[],
    "device_type" TEXT NOT NULL,
    "backed_up" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(3),

    CONSTRAINT "passkeys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "totp_factors" (
    "user_id" UUID NOT NULL,
    "secret" BYTEA NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "last_step" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "totp_factors_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "oauth_identities" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" "oauth_provider" NOT NULL,
    "subject" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_identities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sign_in_links_token_hash_key" ON "sign_in_links"("token_hash");

-- CreateIndex
CREATE INDEX "sign_in_links_email_created_at_idx" ON "sign_in_links"("email", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "passkeys_credential_id_key" ON "passkeys"("credential_id");

-- CreateIndex
CREATE INDEX "passkeys_user_id_idx" ON "passkeys"("user_id");

-- CreateIndex
CREATE INDEX "oauth_identities_user_id_idx" ON "oauth_identities"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_identities_provider_subject_key" ON "oauth_identities"("provider", "subject");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "passkeys" ADD CONSTRAINT "passkeys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "totp_factors" ADD CONSTRAINT "totp_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_identities" ADD CONSTRAINT "oauth_identities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ════════════════════════════════════════════════════════════════════════
-- Rules Prisma cannot express. Hand-written; keep them in this migration
-- and list every change in packages/db/README.md.
--
-- New error code (SQLSTATE, class "AE" = Aera):
--   AE006  sign-in record changed against its rules: a used link or a
--          revoked session cannot be reset, their identity cannot change
-- ════════════════════════════════════════════════════════════════════════

ALTER TABLE "users"
  ADD CONSTRAINT "users_locale_known" CHECK ("locale" IN ('de-CH', 'en'));

ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_token_hash_length" CHECK (octet_length("token_hash") = 32),
  ADD CONSTRAINT "sessions_expiry_after_start" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "sessions_user_agent_length" CHECK ("user_agent" IS NULL OR char_length("user_agent") <= 300),
  ADD CONSTRAINT "sessions_passkey_counts_twice" CHECK ("method" <> 'passkey' OR "second_factor_at" IS NOT NULL);

ALTER TABLE "sign_in_links"
  ADD CONSTRAINT "sign_in_links_email_format" CHECK ("email" = lower("email") AND "email" LIKE '%_@_%'),
  ADD CONSTRAINT "sign_in_links_hash_length"
    CHECK (octet_length("token_hash") = 32 AND octet_length("browser_hash") = 32),
  ADD CONSTRAINT "sign_in_links_locale_known" CHECK ("locale" IN ('de-CH', 'en')),
  ADD CONSTRAINT "sign_in_links_expiry_after_start" CHECK ("expires_at" > "created_at");

ALTER TABLE "passkeys"
  ADD CONSTRAINT "passkeys_device_type_known" CHECK ("device_type" IN ('singleDevice', 'multiDevice')),
  ADD CONSTRAINT "passkeys_counter_not_negative" CHECK ("counter" >= 0),
  ADD CONSTRAINT "passkeys_transports_present" CHECK ("transports" IS NOT NULL);

ALTER TABLE "totp_factors"
  ADD CONSTRAINT "totp_factors_last_step_not_negative" CHECK ("last_step" IS NULL OR "last_step" >= 0);

ALTER TABLE "oauth_identities"
  ADD CONSTRAINT "oauth_identities_subject_present"
    CHECK (btrim("subject") <> '' AND char_length("subject") <= 255);

-- ── A used link stays used ──────────────────────────────────────────────

CREATE FUNCTION "aera_sign_in_link_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."used_at" IS NOT NULL OR NEW."used_at" IS NULL
     OR (NEW."id", NEW."email", NEW."token_hash", NEW."browser_hash", NEW."locale", NEW."created_at", NEW."expires_at")
        IS DISTINCT FROM
        (OLD."id", OLD."email", OLD."token_hash", OLD."browser_hash", OLD."locale", OLD."created_at", OLD."expires_at") THEN
    RAISE EXCEPTION 'Sign-in link % can only be marked as used, once', OLD."id" USING ERRCODE = 'AE006';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sign_in_links_guard" BEFORE UPDATE ON "sign_in_links"
  FOR EACH ROW EXECUTE FUNCTION "aera_sign_in_link_guard"();

-- ── A revoked session stays revoked; a confirmed factor stays confirmed ──

CREATE FUNCTION "aera_session_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."user_id", NEW."token_hash", NEW."method", NEW."created_at")
     IS DISTINCT FROM (OLD."id", OLD."user_id", OLD."token_hash", OLD."method", OLD."created_at") THEN
    RAISE EXCEPTION 'Session % cannot change who or how it signed in', OLD."id" USING ERRCODE = 'AE006';
  END IF;
  IF OLD."revoked_at" IS NOT NULL AND NEW."revoked_at" IS DISTINCT FROM OLD."revoked_at" THEN
    RAISE EXCEPTION 'Session % is revoked for good', OLD."id" USING ERRCODE = 'AE006';
  END IF;
  IF OLD."second_factor_at" IS NOT NULL AND NEW."second_factor_at" IS DISTINCT FROM OLD."second_factor_at" THEN
    RAISE EXCEPTION 'Second factor of session % is already confirmed', OLD."id" USING ERRCODE = 'AE006';
  END IF;
  IF NEW."expires_at" > OLD."expires_at" THEN
    RAISE EXCEPTION 'Session % cannot be extended', OLD."id" USING ERRCODE = 'AE006';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sessions_guard" BEFORE UPDATE ON "sessions"
  FOR EACH ROW EXECUTE FUNCTION "aera_session_guard"();
