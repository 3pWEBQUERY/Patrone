-- Section 19: an order may fail before it has a checkout session.
--
-- The API opens the order (and holds a licence key) before it asks the
-- payment provider for the checkout. When the provider refuses or does not
-- answer, the order fails at once and lets go of the key; it never had a
-- session. Orders are never deleted (orders_guard), so the rule that only
-- an open order is without a session widens to failed ones.
ALTER TABLE "orders"
  DROP CONSTRAINT "orders_session",
  ADD CONSTRAINT "orders_session"
    CHECK ("status" IN ('open', 'failed') OR "provider_session_id" IS NOT NULL);
