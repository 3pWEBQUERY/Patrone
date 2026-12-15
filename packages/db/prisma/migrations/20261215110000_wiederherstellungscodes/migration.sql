-- Recovery codes for a lost second factor (F-34).
CREATE TABLE "recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "recovery_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recovery_codes_user_id_code_hash_key" ON "recovery_codes"("user_id", "code_hash");

ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A SHA-256 hash, and a code is used at most once after it was made.
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_code_hash_length" CHECK (octet_length("code_hash") = 32);
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_used_after_created" CHECK ("used_at" IS NULL OR "used_at" >= "created_at");
