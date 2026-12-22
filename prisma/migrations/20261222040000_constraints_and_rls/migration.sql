-- Domain integrity CHECK constraints
ALTER TABLE "restaurants"
  ADD CONSTRAINT "chk_restaurants_rating" CHECK ("rating" >= 0 AND "rating" <= 5),
  ADD CONSTRAINT "chk_restaurants_price_band" CHECK ("price_band" >= 1 AND "price_band" <= 4);

ALTER TABLE "dishes"
  ADD CONSTRAINT "chk_dishes_spice_level" CHECK ("spice_level" >= 0 AND "spice_level" <= 5),
  ADD CONSTRAINT "chk_dishes_price_inr" CHECK ("price_inr" > 0),
  ADD CONSTRAINT "chk_dishes_prep_minutes" CHECK ("prep_minutes" > 0),
  ADD CONSTRAINT "chk_dishes_rating" CHECK ("rating" >= 0 AND "rating" <= 5);

ALTER TABLE "cart_items"
  ADD CONSTRAINT "chk_cart_items_quantity" CHECK ("quantity" > 0);

ALTER TABLE "order_items"
  ADD CONSTRAINT "chk_order_items_quantity" CHECK ("quantity" > 0),
  ADD CONSTRAINT "chk_order_items_unit_price" CHECK ("unit_price_inr" > 0),
  ADD CONSTRAINT "chk_order_items_line_total" CHECK ("line_total_inr" > 0);

ALTER TABLE "orders"
  ADD CONSTRAINT "chk_orders_total_inr" CHECK ("total_inr" >= 0);

-- Row-Level Security (RLS) defense-in-depth for user-scoped tables
ALTER TABLE "user_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "carts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cart_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_confirmations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_status_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_preferences" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user_profiles_isolation" ON "user_profiles"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "carts_isolation" ON "carts"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "cart_items_isolation" ON "cart_items"
  USING (
    EXISTS (
      SELECT 1 FROM "carts" c
      WHERE c."id" = "cart_items"."cart_id"
        AND c."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "carts" c
      WHERE c."id" = "cart_items"."cart_id"
        AND c."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  );

CREATE POLICY "order_confirmations_isolation" ON "order_confirmations"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "orders_isolation" ON "orders"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "order_items_isolation" ON "order_items"
  USING (
    EXISTS (
      SELECT 1 FROM "orders" o
      WHERE o."id" = "order_items"."order_id"
        AND o."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "orders" o
      WHERE o."id" = "order_items"."order_id"
        AND o."user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  );

CREATE POLICY "order_status_events_isolation" ON "order_status_events"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "conversations_isolation" ON "conversations"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "conversation_messages_isolation" ON "conversation_messages"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY "user_preferences_isolation" ON "user_preferences"
  USING ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), '')::uuid);
