-- A guest's browser (F-55) finds what it bought by the hash of its purchase
-- key; the access check asks on every view of a page, within one creator.
CREATE INDEX "orders_claim_hash" ON "orders" ("claim_hash", "creator_id")
  WHERE "claim_hash" IS NOT NULL;
