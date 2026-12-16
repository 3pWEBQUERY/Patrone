-- CreateEnum
CREATE TYPE "follow_end" AS ENUM ('fan', 'link', 'account', 'tier');

-- CreateTable
CREATE TABLE "follows" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "tier_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "ended_by" "follow_end",

    CONSTRAINT "follows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "follows_creator_id_user_id_idx" ON "follows"("creator_id", "user_id");

-- CreateIndex
CREATE INDEX "follows_user_id_idx" ON "follows"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "follows_creator_id_id_key" ON "follows"("creator_id", "id");

-- AddForeignKey
ALTER TABLE "follows" ADD CONSTRAINT "follows_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "follows" ADD CONSTRAINT "follows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "follows" ADD CONSTRAINT "follows_tier_id_creator_id_fkey" FOREIGN KEY ("tier_id", "creator_id") REFERENCES "tiers"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ── Following the free tier (E-2, F-41) ───────────────────────────────

-- An end has its reason, and lies after the start.
ALTER TABLE "follows"
  ADD CONSTRAINT "follows_end_whole" CHECK (("ended_at" IS NULL) = ("ended_by" IS NULL)),
  ADD CONSTRAINT "follows_period" CHECK ("ended_at" IS NULL OR "ended_at" > "started_at");

-- One running follow per fan and page; a second request at the same time
-- finds the first.
CREATE UNIQUE INDEX "follows_one_running" ON "follows"("creator_id", "user_id")
  WHERE "ended_at" IS NULL;

-- A follow is of the free tier, starts running and ends once; nothing else
-- of it changes, and no row goes.
--   AE033  a follow, or an entitlement from one, against these rules
CREATE FUNCTION "aera_follow_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Follow % cannot be deleted', OLD."id" USING ERRCODE = 'AE033';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."ended_at" IS NOT NULL THEN
      RAISE EXCEPTION 'A new follow runs' USING ERRCODE = 'AE033';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "tiers"
       WHERE "id" = NEW."tier_id" AND "creator_id" = NEW."creator_id"
         AND "kind" = 'free' AND "deleted_at" IS NULL
    ) THEN
      RAISE EXCEPTION 'Follow % is not of the free tier', NEW."id" USING ERRCODE = 'AE033';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."creator_id" IS DISTINCT FROM OLD."creator_id"
     OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
     OR NEW."tier_id" IS DISTINCT FROM OLD."tier_id"
     OR NEW."started_at" IS DISTINCT FROM OLD."started_at"
     OR OLD."ended_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Follow % only ends, once', OLD."id" USING ERRCODE = 'AE033';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "follows_guard" BEFORE INSERT OR UPDATE OR DELETE ON "follows"
  FOR EACH ROW EXECUTE FUNCTION "aera_follow_guard"();
CREATE TRIGGER "follows_no_truncate" BEFORE TRUNCATE ON "follows"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();

-- The entitlement of a follow is the running follow's: for its fan, at its
-- page, of its tier, from its start; one per follow.
CREATE UNIQUE INDEX "entitlements_one_per_follow" ON "entitlements"("source_id")
  WHERE "source_type" = 'follow';

CREATE FUNCTION "aera_entitlement_follow_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."source_type" <> 'follow' THEN
    RETURN NEW;
  END IF;
  IF NEW."resource_type" <> 'tier' OR NEW."ends_at" IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM "follows" f
     WHERE f."id" = NEW."source_id" AND f."creator_id" = NEW."creator_id"
       AND f."user_id" = NEW."user_id" AND f."tier_id" = NEW."resource_id"
       AND f."started_at" = NEW."starts_at" AND f."ended_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'An entitlement from a follow is the running follow''s, of its tier'
      USING ERRCODE = 'AE033';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "entitlements_follow_check" BEFORE INSERT ON "entitlements"
  FOR EACH ROW EXECUTE FUNCTION "aera_entitlement_follow_check"();
