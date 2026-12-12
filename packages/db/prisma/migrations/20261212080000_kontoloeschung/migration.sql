-- Section 15, F-15: deleting an account replaces what names the person by a
-- placeholder. The row stays, so that the ledger, the receipts and the
-- records of the moderation keep their pseudonymous reference.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "anonymized_at" TIMESTAMPTZ(3);

-- A deleted account keeps nothing that names the person: its address is
-- the placeholder `<id>@deleted.invalid` (the top-level domain .invalid
-- never resolves, RFC 2606), and no one else may take such an address.
ALTER TABLE "users"
  ADD CONSTRAINT "users_anonymized_blank" CHECK (
    "anonymized_at" IS NULL OR (
      "email" = "id"::text || '@deleted.invalid'
      AND "birth_date" IS NULL
      AND "measurement_consent_version" IS NULL
      AND "measurement_consented_at" IS NULL
      AND "platform_role" IS NULL
    )
  ),
  ADD CONSTRAINT "users_placeholder_reserved" CHECK (
    "anonymized_at" IS NOT NULL OR "email" NOT LIKE '%@deleted.invalid'
  );

-- A deletion is final: the column is never cleared or moved, and the
-- placeholder stays.
CREATE FUNCTION "users_anonymized_final"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."anonymized_at" IS NOT NULL AND (
       NEW."anonymized_at" IS DISTINCT FROM OLD."anonymized_at"
       OR NEW."email" IS DISTINCT FROM OLD."email"
     ) THEN
    RAISE EXCEPTION 'a deleted account stays deleted (F-15)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "users_anonymized_final" BEFORE UPDATE OF "anonymized_at", "email" ON "users"
  FOR EACH ROW EXECUTE FUNCTION "users_anonymized_final"();
