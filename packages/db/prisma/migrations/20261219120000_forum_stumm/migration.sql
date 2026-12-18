-- CreateTable
CREATE TABLE "forum_mutes" (
    "creator_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "muted_by" UUID NOT NULL,
    "muted_until" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forum_mutes_pkey" PRIMARY KEY ("creator_id","user_id")
);

-- CreateIndex
CREATE INDEX "forum_mutes_user_id_idx" ON "forum_mutes"("user_id");

-- CreateIndex
CREATE INDEX "forum_mutes_muted_by_idx" ON "forum_mutes"("muted_by");

-- AddForeignKey
ALTER TABLE "forum_mutes" ADD CONSTRAINT "forum_mutes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_mutes" ADD CONSTRAINT "forum_mutes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "forum_mutes" ADD CONSTRAINT "forum_mutes_muted_by_fkey" FOREIGN KEY ("muted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Rules ───────────────────────────────────────────────────────────────

-- A mute ends after it began, at most 30 days later (FORUM_MUTE_DAYS).
ALTER TABLE "forum_mutes" ADD CONSTRAINT "forum_mutes_until_valid"
  CHECK ("muted_until" > "created_at" AND "muted_until" <= "created_at" + INTERVAL '30 days');

-- The team mutes fans, never itself; a mute is set by its team, and stays
-- with its page and person.
CREATE FUNCTION "aera_forum_mute_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW."creator_id" <> OLD."creator_id" OR NEW."user_id" <> OLD."user_id") THEN
    RAISE EXCEPTION 'A mute stays with its page and person' USING ERRCODE = 'AE039';
  END IF;
  IF EXISTS (SELECT 1 FROM "creator_members"
              WHERE "creator_id" = NEW."creator_id" AND "user_id" = NEW."user_id")
     OR NOT EXISTS (SELECT 1 FROM "creator_members"
              WHERE "creator_id" = NEW."creator_id" AND "user_id" = NEW."muted_by") THEN
    RAISE EXCEPTION 'The team mutes fans, never itself' USING ERRCODE = 'AE039';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "forum_mutes_check" BEFORE INSERT OR UPDATE ON "forum_mutes"
  FOR EACH ROW EXECUTE FUNCTION "aera_forum_mute_check"();
