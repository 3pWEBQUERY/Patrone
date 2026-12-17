-- F-92 point 4: «Gratis-Monat schenken» moves the next payment one month later.

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "gift_until" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "subscription_gifts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "given_by_user_id" UUID NOT NULL,
    "due_before" TIMESTAMPTZ(3) NOT NULL,
    "due_after" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_gifts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subscription_gifts_creator_id_subscription_id_created_at_idx" ON "subscription_gifts"("creator_id", "subscription_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_gifts_given_by_user_id_idx" ON "subscription_gifts"("given_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_gifts_subscription_id_due_before_key" ON "subscription_gifts"("subscription_id", "due_before");

-- AddForeignKey
ALTER TABLE "subscription_gifts" ADD CONSTRAINT "subscription_gifts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_gifts" ADD CONSTRAINT "subscription_gifts_subscription_id_creator_id_fkey" FOREIGN KEY ("subscription_id", "creator_id") REFERENCES "subscriptions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_gifts" ADD CONSTRAINT "subscription_gifts_given_by_user_id_fkey" FOREIGN KEY ("given_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- The new due date lies after the old one.
ALTER TABLE "subscription_gifts"
  ADD CONSTRAINT "subscription_gifts_span" CHECK ("due_after" > "due_before");

-- A gift stays as it was given: no change, no deletion.
CREATE TRIGGER "subscription_gifts_append_only" BEFORE UPDATE OR DELETE ON "subscription_gifts"
  FOR EACH ROW EXECUTE FUNCTION "aera_reject_change"();
CREATE TRIGGER "subscription_gifts_no_truncate" BEFORE TRUNCATE ON "subscription_gifts"
  FOR EACH STATEMENT EXECUTE FUNCTION "aera_reject_change"();
