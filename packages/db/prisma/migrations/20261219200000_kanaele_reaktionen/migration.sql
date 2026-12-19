-- BAUPLAN §31 part 7b, PRD C-2, F-98 point 3: the six reactions a message
-- can get, each at most once per message and person.

-- CreateEnum
CREATE TYPE "channel_reaction" AS ENUM ('thumbs_up', 'heart', 'laugh', 'wow', 'sad', 'fire');

-- CreateTable
CREATE TABLE "channel_reactions" (
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "reaction" "channel_reaction" NOT NULL,
    "channel_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_reactions_pkey" PRIMARY KEY ("message_id","user_id","reaction")
);

-- CreateIndex
CREATE INDEX "channel_reactions_user_id_idx" ON "channel_reactions"("user_id");

-- CreateIndex
CREATE INDEX "channel_reactions_creator_id_idx" ON "channel_reactions"("creator_id");

-- AddForeignKey
ALTER TABLE "channel_reactions" ADD CONSTRAINT "channel_reactions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reactions" ADD CONSTRAINT "channel_reactions_message_id_channel_id_creator_id_fkey" FOREIGN KEY ("message_id", "channel_id", "creator_id") REFERENCES "channel_messages"("id", "channel_id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "channel_reactions" ADD CONSTRAINT "channel_reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- A reaction is given or taken back, never changed, and only given to a
-- message that is not deleted.
--   AE040  a channel reaction against these rules
CREATE FUNCTION "aera_channel_reaction_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A reaction is given or taken back, never changed' USING ERRCODE = 'AE040';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "channel_messages"
        WHERE "id" = NEW."message_id" AND "channel_id" = NEW."channel_id"
          AND "creator_id" = NEW."creator_id" AND "removed_at" IS NULL
        FOR SHARE) THEN
    RAISE EXCEPTION 'Message % is deleted or not there', NEW."message_id" USING ERRCODE = 'AE040';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "channel_reactions_guard" BEFORE INSERT OR UPDATE ON "channel_reactions"
  FOR EACH ROW EXECUTE FUNCTION "aera_channel_reaction_guard"();
