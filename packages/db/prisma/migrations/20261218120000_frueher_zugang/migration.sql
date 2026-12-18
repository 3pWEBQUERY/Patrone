-- §31 part 5a: early access for tiers (PRD V-10, image 6 of 16.12.2026).
-- A rule can apply some hours after the post went live: the tiers with
-- early access read it at once, the audience of the delayed rule after
-- these hours. The hours count from posts.published_at, so a post put live
-- again starts its early access anew.

ALTER TABLE "post_access_rules" ADD COLUMN "after_hours" SMALLINT;

ALTER TABLE "post_access_rules"
  ADD CONSTRAINT "post_access_rules_after_hours"
    CHECK ("after_hours" IS NULL
           OR ("after_hours" BETWEEN 1 AND 8760
               AND "available_from" IS NULL
               AND "kind" IN ('followers', 'members', 'tiers')));

-- A rule never changes, its hours included.
CREATE OR REPLACE FUNCTION "aera_post_rule_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Depth 1: a DELETE on this table; deeper: the cascade from the post.
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'Access rule % is kept; supersede it instead', OLD."id" USING ERRCODE = 'AE016';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW."id", NEW."creator_id", NEW."post_id", NEW."kind", NEW."available_from",
      NEW."after_hours", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."creator_id", OLD."post_id", OLD."kind", OLD."available_from",
      OLD."after_hours", OLD."created_at")
     OR (OLD."superseded_at" IS NOT NULL AND NEW."superseded_at" IS DISTINCT FROM OLD."superseded_at") THEN
    RAISE EXCEPTION 'Access rule % cannot change; add new rules instead', OLD."id" USING ERRCODE = 'AE016';
  END IF;
  RETURN NEW;
END;
$$;
