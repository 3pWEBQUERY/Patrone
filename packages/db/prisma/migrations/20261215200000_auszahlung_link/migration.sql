-- F-53: the person with parental responsibility sets up the payout account
-- with a link of their own (point 1), and an admin may allow a new account
-- after the provider rejected one (point 4).

-- AlterTable
ALTER TABLE "payout_accounts" ADD COLUMN     "new_account_allowed_at" TIMESTAMPTZ(3),
ADD COLUMN     "new_account_allowed_by" UUID;

-- CreateTable
CREATE TABLE "payout_setup_links" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "replaced_at" TIMESTAMPTZ(3),

    CONSTRAINT "payout_setup_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payout_setup_links_token_hash_key" ON "payout_setup_links"("token_hash");

-- CreateIndex
CREATE INDEX "payout_setup_links_creator_id_idx" ON "payout_setup_links"("creator_id");

-- AddForeignKey
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_new_account_allowed_by_fkey" FOREIGN KEY ("new_account_allowed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payout_setup_links" ADD CONSTRAINT "payout_setup_links_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payout_setup_links" ADD CONSTRAINT "payout_setup_links_consent_id_creator_id_fkey" FOREIGN KEY ("consent_id", "creator_id") REFERENCES "guardian_consents"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- An admin allows a new account with their name: both or neither.
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_new_account_allowed"
  CHECK (("new_account_allowed_at" IS NULL) = ("new_account_allowed_by" IS NULL));

-- A link runs out after it was made.
ALTER TABLE "payout_setup_links" ADD CONSTRAINT "payout_setup_links_expiry"
  CHECK ("expires_at" > "created_at");

-- One link per creator counts at a time: a newer one replaces it.
CREATE UNIQUE INDEX "payout_setup_links_one_open" ON "payout_setup_links" ("creator_id")
  WHERE "replaced_at" IS NULL;
