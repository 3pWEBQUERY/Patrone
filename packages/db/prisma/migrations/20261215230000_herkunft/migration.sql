-- CreateEnum
CREATE TYPE "channel_kind" AS ENUM ('direct', 'search', 'named');

-- CreateTable
CREATE TABLE "short_links" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "short_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "short_link_click_days" (
    "link_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "clicks" INTEGER NOT NULL,

    CONSTRAINT "short_link_click_days_pkey" PRIMARY KEY ("link_id","day")
);

-- CreateTable
CREATE TABLE "sale_origins" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "order_id" UUID,
    "subscription_id" UUID,
    "channel_kind" "channel_kind" NOT NULL,
    "channel_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_origins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "short_links_creator_id_code_key" ON "short_links"("creator_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "short_links_id_creator_id_key" ON "short_links"("id", "creator_id");

-- CreateIndex
CREATE INDEX "short_link_click_days_creator_id_link_id_idx" ON "short_link_click_days"("creator_id", "link_id");

-- CreateIndex
CREATE INDEX "sale_origins_creator_id_channel_kind_idx" ON "sale_origins"("creator_id", "channel_kind");

-- CreateIndex
CREATE INDEX "sale_origins_user_id_idx" ON "sale_origins"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_origins_order_id_creator_id_key" ON "sale_origins"("order_id", "creator_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_origins_subscription_id_creator_id_key" ON "sale_origins"("subscription_id", "creator_id");

-- AddForeignKey
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "short_link_click_days" ADD CONSTRAINT "short_link_click_days_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "short_link_click_days" ADD CONSTRAINT "short_link_click_days_link_id_creator_id_fkey" FOREIGN KEY ("link_id", "creator_id") REFERENCES "short_links"("id", "creator_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_origins" ADD CONSTRAINT "sale_origins_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_origins" ADD CONSTRAINT "sale_origins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_origins" ADD CONSTRAINT "sale_origins_order_id_creator_id_fkey" FOREIGN KEY ("order_id", "creator_id") REFERENCES "orders"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sale_origins" ADD CONSTRAINT "sale_origins_subscription_id_creator_id_fkey" FOREIGN KEY ("subscription_id", "creator_id") REFERENCES "subscriptions"("id", "creator_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Hand-written rules (F-48) ─────────────────────────────────────────────
--   AE036  a channel of a purchase against its rules (without the consent to
--          the measurement, for another person's purchase, or changed).

-- A short link's code is seven of the letters and digits that are not easily
-- confused; its name is the channel's, trimmed and without control characters.
ALTER TABLE "short_links"
  ADD CONSTRAINT "short_links_code" CHECK ("code" ~ '^[a-hjkmnp-z2-9]{7}$'),
  ADD CONSTRAINT "short_links_name" CHECK (
    btrim("name") = "name" AND char_length("name") BETWEEN 1 AND 40
    AND "name" !~ '[[:cntrl:]]'
  );

ALTER TABLE "short_link_click_days"
  ADD CONSTRAINT "short_link_click_days_clicks" CHECK ("clicks" >= 1);

-- A channel belongs to exactly one purchase or membership, and only a named
-- channel has a name.
ALTER TABLE "sale_origins"
  ADD CONSTRAINT "sale_origins_target" CHECK (num_nonnulls("order_id", "subscription_id") = 1),
  ADD CONSTRAINT "sale_origins_name" CHECK (
    ("channel_kind" = 'named') = ("channel_name" IS NOT NULL)
    AND ("channel_name" IS NULL OR (
      btrim("channel_name") = "channel_name" AND char_length("channel_name") BETWEEN 1 AND 40
      AND "channel_name" !~ '[[:cntrl:]]'
    ))
  );

-- Kept only for a person who consents to the measurement (F-08) and whose
-- account is not deleted, and only for that person's own purchase or
-- membership on the same page.
CREATE FUNCTION "sale_origins_consented"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "users"
     WHERE "id" = NEW."user_id"
       AND "measurement_consented_at" IS NOT NULL
       AND "anonymized_at" IS NULL
     FOR SHARE
  ) THEN
    RAISE EXCEPTION 'The channel of a purchase needs the consent to the measurement (F-48)'
      USING ERRCODE = 'AE036';
  END IF;
  IF NEW."order_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "orders"
     WHERE "id" = NEW."order_id" AND "creator_id" = NEW."creator_id"
       AND "buyer_id" = NEW."user_id"
  ) THEN
    RAISE EXCEPTION 'The channel belongs to the buyer''s own order (F-48)' USING ERRCODE = 'AE036';
  END IF;
  IF NEW."subscription_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "subscriptions"
     WHERE "id" = NEW."subscription_id" AND "creator_id" = NEW."creator_id"
       AND "user_id" = NEW."user_id"
  ) THEN
    RAISE EXCEPTION 'The channel belongs to the member''s own membership (F-48)'
      USING ERRCODE = 'AE036';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sale_origins_consented" BEFORE INSERT ON "sale_origins"
  FOR EACH ROW EXECUTE FUNCTION "sale_origins_consented"();

CREATE FUNCTION "sale_origins_unchanged"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The channel of a purchase is not changed, only deleted (F-48)'
    USING ERRCODE = 'AE036';
END;
$$;

CREATE TRIGGER "sale_origins_unchanged" BEFORE UPDATE ON "sale_origins"
  FOR EACH ROW EXECUTE FUNCTION "sale_origins_unchanged"();

-- Withdrawing the consent, also by deleting the account, deletes the
-- channels of the person's purchases, in the same transaction.
CREATE FUNCTION "sale_origins_forget"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."measurement_consented_at" IS NOT NULL AND NEW."measurement_consented_at" IS NULL THEN
    DELETE FROM "sale_origins" WHERE "user_id" = NEW."id";
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "sale_origins_forget" AFTER UPDATE OF "measurement_consented_at" ON "users"
  FOR EACH ROW EXECUTE FUNCTION "sale_origins_forget"();
