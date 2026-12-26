-- Additive non-destructive composite indexes for hot query paths (PART 3.2)

CREATE INDEX IF NOT EXISTS idx_orders_user_created_desc
  ON orders(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_status_history_order_created
  ON order_status_history(order_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_cart_items_cart_created
  ON cart_items(cart_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated_desc
  ON conversations(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages(conversation_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_restaurants_city_open_rating
  ON restaurants(city, is_open, rating DESC);

CREATE INDEX IF NOT EXISTS idx_dishes_rest_avail_rating
  ON dishes(restaurant_id, is_available, rating DESC);

CREATE INDEX IF NOT EXISTS idx_order_confirmations_user_active
  ON order_confirmations(user_id, expires_at DESC)
  WHERE consumed_at IS NULL AND invalidated_at IS NULL;
