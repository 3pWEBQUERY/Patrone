-- F-91 (Bild 3): a product shows a picture on its card.

-- AlterEnum
ALTER TYPE "media_purpose" ADD VALUE 'product_image';

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "image_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "products_image_id_key" ON "products"("image_id");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE RESTRICT;



-- ── Rules Prisma cannot express ─────────────────────────────────────────

-- The picture of a product is an upload of the same creator, made as a
-- product picture. The unique index keeps it in one product only.
CREATE FUNCTION "aera_product_image_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."image_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "media"
    WHERE "id" = NEW."image_id" AND "creator_id" = NEW."creator_id"
      AND "purpose"::text = 'product_image'
  ) THEN
    RAISE EXCEPTION 'Product % can only show a product picture of its own creator', NEW."id"
      USING ERRCODE = 'AE008';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "products_image_guard"
  BEFORE INSERT OR UPDATE OF "image_id", "creator_id" ON "products"
  FOR EACH ROW EXECUTE FUNCTION "aera_product_image_guard"();
