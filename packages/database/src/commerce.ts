import { randomBytes } from "node:crypto";
import type pg from "pg";
import type {
  AddToCartInput,
  CancelOrderInput,
  OrderStatus,
  PlaceOrderInput,
  PreviewOrderInput,
} from "@twiggy/shared";
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_ORDER_THRESHOLD,
  SIMULATOR_NEXT_STATUS,
  calculateEta,
  calculatePricing,
  canCancelOrderStatus,
  canTransitionOrderStatus,
  checkAllergenSafety,
  checkDietCompatibility,
  computeCartSnapshotHash,
} from "@twiggy/shared";
import type { UserProfile } from "./auth.js";
import { hashSecretToken } from "./auth.js";
import { withTransaction } from "./db.js";
import { DomainError } from "./errors.js";

export interface CartItemView {
  id: string;
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  is_available: boolean;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  requires_high_value_approval: boolean;
}

export interface OrderPreviewView {
  confirmation_id: string;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
  };
  items: CartItemView[];
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  eta_source: "coordinates" | "fallback_estimated";
  distance_km?: number;
  requires_high_value_approval: boolean;
  high_value_threshold: number;
  budget_limit: number | null;
  warnings: string[];
  snapshot_hash: string;
}

export interface OrderItemView {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

export interface OrderStatusHistoryView {
  from_status: string | null;
  to_status: string;
  note: string | null;
  created_at: string;
}

export interface OrderView {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  eta_source: string;
  delivery_address: string | null;
  high_value_approved: boolean;
  cancel_reason: string | null;
  cancellable: boolean;
  created_at: string;
  updated_at: string;
  items: OrderItemView[];
  history: OrderStatusHistoryView[];
}

interface JoinedCartItemRow {
  id: string;
  dish_id: string;
  quantity: number;
  name: string;
  price: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  is_available: boolean;
  allergen_metadata_known: boolean;
  ingredients_text: string | null;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string;
  restaurant_is_open: boolean;
  restaurant_lat: number;
  restaurant_lng: number;
}

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  eta_source: string;
  delivery_address: string | null;
  high_value_approved: boolean;
  cancel_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ConfirmationRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  token_hash: string;
  snapshot_hash: string;
  snapshot_json: {
    items: Array<{ dishId: string; quantity: number; unitPrice: number }>;
    total: number;
  };
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  eta_source: string;
  requires_high_value_approval: boolean;
  budget_limit: number | null;
  expires_at: Date;
  consumed_at: Date | null;
  invalidated_at: Date | null;
}

function validateDishForUser(
  user: UserProfile,
  dish: {
    id: string;
    name: string;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    allergens: string[];
    allergen_metadata_known: boolean;
    ingredients_text: string | null;
    is_available: boolean;
  },
  restaurant: { id: string; name: string; is_open: boolean },
): string[] {
  if (!restaurant.is_open) {
    throw new DomainError(
      409,
      "RESTAURANT_CLOSED",
      `Restaurant '${restaurant.name}' (${restaurant.id}) is currently closed and cannot accept orders.`,
    );
  }
  if (!dish.is_available) {
    throw new DomainError(
      409,
      "DISH_UNAVAILABLE",
      `Dish '${dish.name}' (${dish.id}) is currently unavailable.`,
    );
  }
  const dietCheck = checkDietCompatibility(user.diet, dish);
  if (!dietCheck.allowed) {
    throw new DomainError(
      422,
      "DIET_VIOLATION",
      `Dish '${dish.name}' (${dish.id}) does not match your '${user.diet}' diet: ${dietCheck.reason}`,
      { dish_id: dish.id, diet: user.diet },
    );
  }
  const allergenCheck = checkAllergenSafety(user.allergens, {
    id: dish.id,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    allergens: dish.allergen_metadata_known ? dish.allergens : null,
    ingredients: dish.ingredients_text,
  });
  if (allergenCheck.status === "blocked") {
    throw new DomainError(
      422,
      "ALLERGEN_VIOLATION",
      `Dish '${dish.name}' (${dish.id}) is blocked due to your declared allergens: ${allergenCheck.reasons.join(" ")}`,
      { dish_id: dish.id, matched_allergens: allergenCheck.matchedAllergens },
    );
  }
  if (allergenCheck.status === "unknown") {
    throw new DomainError(
      422,
      "ALLERGEN_UNKNOWN",
      `Cannot verify allergen safety for '${dish.name}' (${dish.id}): ${allergenCheck.reasons.join(" ")}`,
      { dish_id: dish.id },
    );
  }
  return allergenCheck.disclaimer ? [allergenCheck.disclaimer] : [];
}

async function invalidateUserConfirmations(client: pg.PoolClient, userId: string): Promise<void> {
  await client.query(
    `UPDATE order_confirmations
     SET invalidated_at = now()
     WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL`,
    [userId],
  );
}

async function loadJoinedCartRows(
  queryable: pg.Pool | pg.PoolClient,
  userId: string,
): Promise<JoinedCartItemRow[]> {
  const res = await queryable.query<JoinedCartItemRow>(
    `SELECT ci.id, ci.dish_id, ci.quantity,
            d.name, d.price, d.veg_type, d.jain_friendly, d.spice_level,
            d.allergens, d.prep_minutes, d.is_available,
            d.allergen_metadata_known, d.ingredients_text,
            r.id AS restaurant_id, r.name AS restaurant_name, r.city AS restaurant_city,
            r.is_open AS restaurant_is_open, r.lat AS restaurant_lat, r.lng AS restaurant_lng
     FROM carts c
     JOIN cart_items ci ON ci.cart_id = c.id
     JOIN dishes d ON d.id = ci.dish_id
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE c.user_id = $1
     ORDER BY ci.created_at ASC, ci.id ASC`,
    [userId],
  );
  return res.rows;
}

function buildCartView(rows: JoinedCartItemRow[]): CartView {
  if (rows.length === 0) {
    return {
      restaurant_id: null,
      restaurant_name: null,
      restaurant_is_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      packaging_fee: 0,
      tax: 0,
      total: 0,
      requires_high_value_approval: false,
    };
  }
  const items: CartItemView[] = rows.map((row) => ({
    id: row.id,
    dish_id: row.dish_id,
    name: row.name,
    unit_price: row.price,
    quantity: row.quantity,
    line_total: row.price * row.quantity,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly,
    spice_level: row.spice_level,
    allergens: row.allergens,
    prep_minutes: row.prep_minutes,
    is_available: row.is_available,
  }));
  const pricing = calculatePricing(items.map((i) => ({ unitPrice: i.unit_price, quantity: i.quantity })));
  return {
    restaurant_id: rows[0]!.restaurant_id,
    restaurant_name: rows[0]!.restaurant_name,
    restaurant_is_open: rows[0]!.restaurant_is_open,
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal: pricing.subtotal,
    delivery_fee: pricing.deliveryFee,
    packaging_fee: pricing.packagingFee,
    tax: pricing.tax,
    total: pricing.total,
    requires_high_value_approval: pricing.requiresHighValueApproval,
  };
}

export class CartService {
  constructor(private readonly pool: pg.Pool) {}

  async viewCart(userId: string): Promise<CartView> {
    const rows = await loadJoinedCartRows(this.pool, userId);
    return buildCartView(rows);
  }

  /**
   * Single-restaurant-per-cart rule: adding from another restaurant returns 409
   * unless `replace_cart: true` is explicitly passed.
   */
  async addItem(user: UserProfile, input: AddToCartInput): Promise<{ cart: CartView; warnings: string[] }> {
    return withTransaction(this.pool, async (client) => {
      const dishRes = await client.query<{
        id: string;
        restaurant_id: string;
        name: string;
        veg_type: "veg" | "egg" | "nonveg";
        jain_friendly: boolean;
        allergens: string[];
        price: number;
        is_available: boolean;
        allergen_metadata_known: boolean;
        ingredients_text: string | null;
        restaurant_name: string;
        restaurant_is_open: boolean;
      }>(
        `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
                d.allergens, d.price, d.is_available, d.allergen_metadata_known,
                d.ingredients_text, r.name AS restaurant_name, r.is_open AS restaurant_is_open
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE d.id = $1`,
        [input.dish_id],
      );
      const dish = dishRes.rows[0];
      if (!dish) {
        throw new DomainError(404, "DISH_NOT_FOUND", `Dish '${input.dish_id}' not found.`);
      }

      const warnings = validateDishForUser(user, dish, {
        id: dish.restaurant_id,
        name: dish.restaurant_name,
        is_open: dish.restaurant_is_open,
      });

      const cartRes = await client.query<{ id: string; restaurant_id: string | null }>(
        `INSERT INTO carts (user_id, restaurant_id)
         VALUES ($1, NULL)
         ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
         RETURNING id, restaurant_id`,
        [user.id],
      );
      const cart = cartRes.rows[0]!;

      if (cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id) {
        if (!input.replace_cart) {
          throw new DomainError(
            409,
            "DIFFERENT_RESTAURANT",
            `Your cart currently contains items from ${cart.restaurant_id}. Set replace_cart=true to switch to ${dish.restaurant_id}.`,
            { current_restaurant_id: cart.restaurant_id, requested_restaurant_id: dish.restaurant_id },
          );
        }
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cart.id]);
      }

      await client.query(
        `UPDATE carts SET restaurant_id = $1, updated_at = now() WHERE id = $2`,
        [dish.restaurant_id, cart.id],
      );

      await client.query(
        `INSERT INTO cart_items (cart_id, dish_id, quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (cart_id, dish_id) DO UPDATE SET
           quantity = LEAST(50, cart_items.quantity + EXCLUDED.quantity),
           updated_at = now()`,
        [cart.id, dish.id, input.quantity],
      );

      await invalidateUserConfirmations(client, user.id);

      const rows = await loadJoinedCartRows(client, user.id);
      return { cart: buildCartView(rows), warnings };
    });
  }

  async updateItemQuantity(user: UserProfile, itemId: string, quantity: number): Promise<CartView> {
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
      throw new DomainError(400, "INVALID_QUANTITY", "Quantity must be an integer between 0 and 50.");
    }
    return withTransaction(this.pool, async (client) => {
      const existing = await client.query<{
        id: string;
        cart_id: string;
        dish_id: string;
        quantity: number;
        name: string;
        veg_type: "veg" | "egg" | "nonveg";
        jain_friendly: boolean;
        allergens: string[];
        is_available: boolean;
        allergen_metadata_known: boolean;
        ingredients_text: string | null;
        restaurant_id: string;
        restaurant_name: string;
        restaurant_is_open: boolean;
      }>(
        `SELECT ci.id, ci.cart_id, ci.dish_id, ci.quantity,
                d.name, d.veg_type, d.jain_friendly, d.allergens,
                d.is_available, d.allergen_metadata_known, d.ingredients_text,
                r.id AS restaurant_id, r.name AS restaurant_name, r.is_open AS restaurant_is_open
         FROM cart_items ci
         JOIN carts c ON c.id = ci.cart_id
         JOIN dishes d ON d.id = ci.dish_id
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE ci.id = $1 AND c.user_id = $2`,
        [itemId, user.id],
      );
      const row = existing.rows[0];
      if (!row) {
        throw new DomainError(404, "CART_ITEM_NOT_FOUND", "Cart item not found.");
      }

      if (quantity === 0) {
        await client.query(`DELETE FROM cart_items WHERE id = $1`, [row.id]);
      } else {
        // Revalidate safety/availability when increasing quantity.
        if (quantity > row.quantity) {
          validateDishForUser(
            user,
            {
              id: row.dish_id,
              name: row.name,
              veg_type: row.veg_type,
              jain_friendly: row.jain_friendly,
              allergens: row.allergens,
              allergen_metadata_known: row.allergen_metadata_known,
              ingredients_text: row.ingredients_text,
              is_available: row.is_available,
            },
            {
              id: row.restaurant_id,
              name: row.restaurant_name,
              is_open: row.restaurant_is_open,
            },
          );
        }
        await client.query(
          `UPDATE cart_items SET quantity = $1, updated_at = now() WHERE id = $2`,
          [quantity, row.id],
        );
      }

      const remaining = await client.query(`SELECT 1 FROM cart_items WHERE cart_id = $1 LIMIT 1`, [row.cart_id]);
      if ((remaining.rowCount ?? 0) === 0) {
        await client.query(`UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE id = $1`, [row.cart_id]);
      }

      await invalidateUserConfirmations(client, user.id);
      const rows = await loadJoinedCartRows(client, user.id);
      return buildCartView(rows);
    });
  }

  async removeItem(user: UserProfile, itemId: string): Promise<CartView> {
    return this.updateItemQuantity(user, itemId, 0);
  }

  async clearCart(userId: string): Promise<CartView> {
    return withTransaction(this.pool, async (client) => {
      const cartRes = await client.query<{ id: string }>(`SELECT id FROM carts WHERE user_id = $1`, [userId]);
      const cart = cartRes.rows[0];
      if (cart) {
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cart.id]);
        await client.query(`UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE id = $1`, [cart.id]);
      }
      await invalidateUserConfirmations(client, userId);
      return buildCartView([]);
    });
  }
}

export class OrderPreviewService {
  constructor(private readonly pool: pg.Pool) {}

  async previewOrder(user: UserProfile, input: PreviewOrderInput = {}): Promise<OrderPreviewView> {
    return withTransaction(this.pool, async (client) => {
      const rows = await loadJoinedCartRows(client, user.id);
      if (rows.length === 0) {
        throw new DomainError(400, "CART_EMPTY", "Cannot preview an empty cart.");
      }

      const restaurant = {
        id: rows[0]!.restaurant_id,
        name: rows[0]!.restaurant_name,
        city: rows[0]!.restaurant_city,
        is_open: rows[0]!.restaurant_is_open,
        lat: rows[0]!.restaurant_lat,
        lng: rows[0]!.restaurant_lng,
      };

      const warnings = new Set<string>();
      for (const row of rows) {
        const w = validateDishForUser(
          user,
          {
            id: row.dish_id,
            name: row.name,
            veg_type: row.veg_type,
            jain_friendly: row.jain_friendly,
            allergens: row.allergens,
            allergen_metadata_known: row.allergen_metadata_known,
            ingredients_text: row.ingredients_text,
            is_available: row.is_available,
          },
          restaurant,
        );
        for (const msg of w) warnings.add(msg);
      }

      const cartView = buildCartView(rows);
      const maxPrep = Math.max(...rows.map((r) => r.prep_minutes));
      const userCoords = user.lat != null && user.lng != null ? { lat: user.lat, lng: user.lng } : null;
      const eta = calculateEta(maxPrep, { lat: restaurant.lat, lng: restaurant.lng }, userCoords);

      const budgetLimit = input.budget ?? null;
      if (budgetLimit !== null && cartView.total > budgetLimit) {
        throw new DomainError(
          422,
          "BUDGET_EXCEEDED",
          `Order total ₹${cartView.total} exceeds your budget limit of ₹${budgetLimit}.`,
          { total: cartView.total, budget_limit: budgetLimit },
        );
      }

      if (cartView.requires_high_value_approval) {
        warnings.add(
          `Order total ₹${cartView.total} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD}. Additional explicit approval (confirm_high_value=true) is required to place this order.`,
        );
      }
      if (eta.source === "fallback_estimated") {
        warnings.add("Delivery ETA uses a deterministic fallback estimate because your exact coordinates are not set.");
      }

      const snapshotItems = rows.map((r) => ({
        dishId: r.dish_id,
        quantity: r.quantity,
        unitPrice: r.price,
      }));
      const snapshotHash = computeCartSnapshotHash({
        restaurantId: restaurant.id,
        items: snapshotItems,
        total: cartView.total,
      });

      // Invalidate any prior unused confirmation for this user.
      await invalidateUserConfirmations(client, user.id);

      const rawConfirmationId = `cfm_${randomBytes(24).toString("base64url")}`;
      const tokenHash = hashSecretToken(rawConfirmationId);
      const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

      await client.query(
        `INSERT INTO order_confirmations (
           user_id, restaurant_id, token_hash, snapshot_hash, snapshot_json,
           subtotal, delivery_fee, packaging_fee, tax, total,
           eta_minutes, eta_source, requires_high_value_approval, budget_limit, expires_at
         ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          user.id,
          restaurant.id,
          tokenHash,
          snapshotHash,
          JSON.stringify({ items: snapshotItems, total: cartView.total }),
          cartView.subtotal,
          cartView.delivery_fee,
          cartView.packaging_fee,
          cartView.tax,
          cartView.total,
          eta.totalMinutes,
          eta.source,
          cartView.requires_high_value_approval,
          budgetLimit,
          expiresAt,
        ],
      );

      return {
        confirmation_id: rawConfirmationId,
        expires_at: expiresAt.toISOString(),
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          is_open: restaurant.is_open,
        },
        items: cartView.items,
        subtotal: cartView.subtotal,
        delivery_fee: cartView.delivery_fee,
        packaging_fee: cartView.packaging_fee,
        tax: cartView.tax,
        total: cartView.total,
        eta_minutes: eta.totalMinutes,
        eta_source: eta.source,
        ...(eta.distanceKm !== undefined ? { distance_km: eta.distanceKm } : {}),
        requires_high_value_approval: cartView.requires_high_value_approval,
        high_value_threshold: HIGH_VALUE_ORDER_THRESHOLD,
        budget_limit: budgetLimit,
        warnings: [...warnings],
        snapshot_hash: snapshotHash,
      };
    });
  }
}

async function hydrateOrderView(
  queryable: pg.Pool | pg.PoolClient,
  row: OrderRow,
): Promise<OrderView> {
  const itemsRes = await queryable.query<{
    dish_id: string;
    dish_name_snapshot: string;
    unit_price_snapshot: number;
    quantity: number;
    line_total_snapshot: number;
    veg_type_snapshot: string;
    jain_friendly_snapshot: boolean;
    allergens_snapshot: string[];
  }>(`SELECT * FROM order_items WHERE order_id = $1 ORDER BY dish_id ASC`, [row.id]);

  const histRes = await queryable.query<{
    from_status: string | null;
    to_status: string;
    note: string | null;
    created_at: Date;
  }>(`SELECT from_status, to_status, note, created_at FROM order_status_history WHERE order_id = $1 ORDER BY created_at ASC, id ASC`, [row.id]);

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    packaging_fee: row.packaging_fee,
    tax: row.tax,
    total: row.total,
    eta_minutes: row.eta_minutes,
    eta_source: row.eta_source,
    delivery_address: row.delivery_address,
    high_value_approved: row.high_value_approved,
    cancel_reason: row.cancel_reason,
    cancellable: canCancelOrderStatus(row.status),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    items: itemsRes.rows.map((i) => ({
      dish_id: i.dish_id,
      dish_name: i.dish_name_snapshot,
      unit_price: i.unit_price_snapshot,
      quantity: i.quantity,
      line_total: i.line_total_snapshot,
      veg_type: i.veg_type_snapshot,
      jain_friendly: i.jain_friendly_snapshot,
      allergens: i.allergens_snapshot ?? [],
    })),
    history: histRes.rows.map((h) => ({
      from_status: h.from_status,
      to_status: h.to_status,
      note: h.note,
      created_at: h.created_at.toISOString(),
    })),
  };
}

export class OrderService {
  constructor(private readonly pool: pg.Pool) {}

  async placeOrder(user: UserProfile, input: PlaceOrderInput): Promise<{ order: OrderView; deduplicated: boolean }> {
    return withTransaction(this.pool, async (client) => {
      // Idempotency check scoped to the authenticated user.
      if (input.idempotency_key) {
        const existingOrderRes = await client.query<OrderRow>(
          `SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2`,
          [user.id, input.idempotency_key],
        );
        if (existingOrderRes.rows[0]) {
          const order = await hydrateOrderView(client, existingOrderRes.rows[0]);
          return { order, deduplicated: true };
        }
      }

      const tokenHash = hashSecretToken(input.confirmation_id);
      const confRes = await client.query<ConfirmationRow>(
        `SELECT * FROM order_confirmations WHERE token_hash = $1 FOR UPDATE`,
        [tokenHash],
      );
      const conf = confRes.rows[0];

      if (!conf) {
        throw new DomainError(403, "CONFIRMATION_INVALID", "Invalid confirmation ID.");
      }
      if (conf.user_id !== user.id) {
        throw new DomainError(403, "CONFIRMATION_USER_MISMATCH", "This confirmation ID does not belong to the authenticated user.");
      }
      if (conf.consumed_at !== null) {
        throw new DomainError(409, "CONFIRMATION_ALREADY_USED", "This confirmation ID has already been used.");
      }
      if (conf.invalidated_at !== null) {
        throw new DomainError(409, "CONFIRMATION_INVALIDATED", "Cart changed or a newer preview was created. Please request a fresh preview.");
      }
      if (conf.expires_at.getTime() <= Date.now()) {
        throw new DomainError(410, "CONFIRMATION_EXPIRED", "Confirmation ID has expired. Please request a fresh preview.");
      }

      // Reload current cart, restaurant, and dish state inside the same transaction.
      const rows = await loadJoinedCartRows(client, user.id);
      if (rows.length === 0) {
        throw new DomainError(409, "CART_EMPTY", "Cart is empty. Please add items and preview again.");
      }

      const restaurant = {
        id: rows[0]!.restaurant_id,
        name: rows[0]!.restaurant_name,
        is_open: rows[0]!.restaurant_is_open,
      };
      if (restaurant.id !== conf.restaurant_id) {
        throw new DomainError(409, "SNAPSHOT_MISMATCH", "Cart restaurant changed after preview. Please request a fresh preview.");
      }

      for (const row of rows) {
        validateDishForUser(
          user,
          {
            id: row.dish_id,
            name: row.name,
            veg_type: row.veg_type,
            jain_friendly: row.jain_friendly,
            allergens: row.allergens,
            allergen_metadata_known: row.allergen_metadata_known,
            ingredients_text: row.ingredients_text,
            is_available: row.is_available,
          },
          restaurant,
        );
      }

      const cartView = buildCartView(rows);
      const currentSnapshotHash = computeCartSnapshotHash({
        restaurantId: restaurant.id,
        items: rows.map((r) => ({ dishId: r.dish_id, quantity: r.quantity, unitPrice: r.price })),
        total: cartView.total,
      });

      if (currentSnapshotHash !== conf.snapshot_hash || cartView.total !== conf.total) {
        throw new DomainError(
          409,
          "SNAPSHOT_MISMATCH",
          "Cart items or prices changed since preview. Please request a fresh preview.",
          { preview_total: conf.total, current_total: cartView.total },
        );
      }

      if (conf.budget_limit !== null && cartView.total > conf.budget_limit) {
        throw new DomainError(
          422,
          "BUDGET_EXCEEDED",
          `Order total ₹${cartView.total} exceeds budget limit ₹${conf.budget_limit}.`,
        );
      }

      if (conf.requires_high_value_approval && !input.confirm_high_value) {
        throw new DomainError(
          422,
          "HIGH_VALUE_APPROVAL_REQUIRED",
          `Order total ₹${cartView.total} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD}. Explicit additional approval (confirm_high_value=true) is required.`,
          { total: cartView.total, threshold: HIGH_VALUE_ORDER_THRESHOLD },
        );
      }

      const orderId = `ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
      const deliveryAddress = input.delivery_address?.trim() || user.address || `${user.city} (address pending)`;

      const insertOrderRes = await client.query<OrderRow>(
        `INSERT INTO orders (
           id, user_id, restaurant_id, restaurant_name, status,
           subtotal, delivery_fee, packaging_fee, tax, total,
           eta_minutes, eta_source, delivery_address, confirmation_id,
           idempotency_key, high_value_approved
         ) VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING *`,
        [
          orderId,
          user.id,
          restaurant.id,
          restaurant.name,
          cartView.subtotal,
          cartView.delivery_fee,
          cartView.packaging_fee,
          cartView.tax,
          cartView.total,
          conf.eta_minutes,
          conf.eta_source,
          deliveryAddress,
          conf.id,
          input.idempotency_key ?? null,
          conf.requires_high_value_approval && input.confirm_high_value,
        ],
      );

      for (const row of rows) {
        await client.query(
          `INSERT INTO order_items (
             order_id, dish_id, dish_name_snapshot, unit_price_snapshot,
             quantity, line_total_snapshot, veg_type_snapshot,
             jain_friendly_snapshot, allergens_snapshot
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            orderId,
            row.dish_id,
            row.name,
            row.price,
            row.quantity,
            row.price * row.quantity,
            row.veg_type,
            row.jain_friendly,
            row.allergens,
          ],
        );
      }

      await client.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, note)
         VALUES ($1, NULL, 'PLACED', 'Order placed after explicit confirmation')`,
        [orderId],
      );

      // Consume confirmation atomically.
      await client.query(
        `UPDATE order_confirmations SET consumed_at = now() WHERE id = $1`,
        [conf.id],
      );

      // Write transactional outbox event in the same ACID commit (PART 6).
      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('order', $1, 'order.placed', $2::jsonb)`,
        [
          orderId,
          JSON.stringify({
            orderId,
            userId: user.id,
            restaurantId: restaurant.id,
            total: cartView.total,
            highValueApproved: conf.requires_high_value_approval && input.confirm_high_value,
          }),
        ],
      );

      // Clear cart atomically.
      const cartRes = await client.query<{ id: string }>(`SELECT id FROM carts WHERE user_id = $1`, [user.id]);
      if (cartRes.rows[0]) {
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cartRes.rows[0].id]);
        await client.query(`UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE id = $1`, [
          cartRes.rows[0].id,
        ]);
      }

      const order = await hydrateOrderView(client, insertOrderRes.rows[0]!);
      return { order, deduplicated: false };
    });
  }
}

export class OrderTrackingService {
  constructor(private readonly pool: pg.Pool) {}

  /**
   * PERF-01: Batch-loads order_items and order_status_history in 2 queries total
   * instead of 2 queries per order (eliminates N+1: 101 queries -> 3 queries for 50 orders).
   */
  async listOrders(userId: string): Promise<OrderView[]> {
    const res = await this.pool.query<OrderRow>(
      `SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [userId],
    );
    if (res.rows.length === 0) return [];

    const orderIds = res.rows.map((r) => r.id);
    const [itemsRes, histRes] = await Promise.all([
      this.pool.query<{
        order_id: string;
        dish_id: string;
        dish_name_snapshot: string;
        unit_price_snapshot: number;
        quantity: number;
        line_total_snapshot: number;
        veg_type_snapshot: string;
        jain_friendly_snapshot: boolean;
        allergens_snapshot: string[];
      }>(
        `SELECT order_id, dish_id, dish_name_snapshot, unit_price_snapshot,
                quantity, line_total_snapshot, veg_type_snapshot,
                jain_friendly_snapshot, allergens_snapshot
         FROM order_items
         WHERE order_id = ANY($1::text[])
         ORDER BY order_id ASC, dish_id ASC`,
        [orderIds],
      ),
      this.pool.query<{
        order_id: string;
        from_status: string | null;
        to_status: string;
        note: string | null;
        created_at: Date;
      }>(
        `SELECT order_id, from_status, to_status, note, created_at
         FROM order_status_history
         WHERE order_id = ANY($1::text[])
         ORDER BY order_id ASC, created_at ASC, id ASC`,
        [orderIds],
      ),
    ]);

    const itemsByOrder = new Map<string, OrderItemView[]>();
    for (const i of itemsRes.rows) {
      const list = itemsByOrder.get(i.order_id) ?? [];
      list.push({
        dish_id: i.dish_id,
        dish_name: i.dish_name_snapshot,
        unit_price: i.unit_price_snapshot,
        quantity: i.quantity,
        line_total: i.line_total_snapshot,
        veg_type: i.veg_type_snapshot,
        jain_friendly: i.jain_friendly_snapshot,
        allergens: i.allergens_snapshot ?? [],
      });
      itemsByOrder.set(i.order_id, list);
    }

    const histByOrder = new Map<string, OrderStatusHistoryView[]>();
    for (const h of histRes.rows) {
      const list = histByOrder.get(h.order_id) ?? [];
      list.push({
        from_status: h.from_status,
        to_status: h.to_status,
        note: h.note,
        created_at: h.created_at.toISOString(),
      });
      histByOrder.set(h.order_id, list);
    }

    return res.rows.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      status: row.status,
      subtotal: row.subtotal,
      delivery_fee: row.delivery_fee,
      packaging_fee: row.packaging_fee,
      tax: row.tax,
      total: row.total,
      eta_minutes: row.eta_minutes,
      eta_source: row.eta_source,
      delivery_address: row.delivery_address,
      high_value_approved: row.high_value_approved,
      cancel_reason: row.cancel_reason,
      cancellable: canCancelOrderStatus(row.status),
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
      items: itemsByOrder.get(row.id) ?? [],
      history: histByOrder.get(row.id) ?? [],
    }));
  }

  async trackOrder(userId: string, orderId: string): Promise<OrderView> {
    const res = await this.pool.query<OrderRow>(
      `SELECT * FROM orders WHERE id = $1 AND user_id = $2`,
      [orderId, userId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new DomainError(404, "ORDER_NOT_FOUND", `Order '${orderId}' not found.`);
    }
    return hydrateOrderView(this.pool, row);
  }

  async cancelOrder(userId: string, input: CancelOrderInput): Promise<OrderView> {
    return withTransaction(this.pool, async (client) => {
      const res = await client.query<OrderRow>(
        `SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [input.order_id, userId],
      );
      const row = res.rows[0];
      if (!row) {
        throw new DomainError(404, "ORDER_NOT_FOUND", `Order '${input.order_id}' not found.`);
      }
      if (!canCancelOrderStatus(row.status)) {
        throw new DomainError(
          409,
          "ORDER_NOT_CANCELLABLE",
          `Order '${input.order_id}' cannot be cancelled in status '${row.status}'. Cancellation is only allowed in PLACED or ACCEPTED states.`,
        );
      }

      const reason = input.reason?.trim() || "Cancelled by customer";
      const updated = await client.query<OrderRow>(
        `UPDATE orders SET status = 'CANCELLED', cancel_reason = $1, updated_at = now()
         WHERE id = $2 RETURNING *`,
        [reason, row.id],
      );
      await client.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, note)
         VALUES ($1, $2, 'CANCELLED', $3)`,
        [row.id, row.status, reason],
      );
      return hydrateOrderView(client, updated.rows[0]!);
    });
  }

  /** Advance an order to its next valid lifecycle status (used by simulator). */
  async advanceOrder(userId: string, orderId: string, note?: string): Promise<OrderView> {
    return withTransaction(this.pool, async (client) => {
      const res = await client.query<OrderRow>(
        `SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [orderId, userId],
      );
      const row = res.rows[0];
      if (!row) {
        throw new DomainError(404, "ORDER_NOT_FOUND", `Order '${orderId}' not found.`);
      }
      const next = SIMULATOR_NEXT_STATUS[row.status];
      if (!next || !canTransitionOrderStatus(row.status, next)) {
        throw new DomainError(
          409,
          "ORDER_TERMINAL",
          `Order '${orderId}' in status '${row.status}' cannot advance further.`,
        );
      }
      const updated = await client.query<OrderRow>(
        `UPDATE orders SET status = $1, updated_at = now() WHERE id = $2 RETURNING *`,
        [next, row.id],
      );
      await client.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, note)
         VALUES ($1, $2, $3, $4)`,
        [row.id, row.status, next, note ?? `Simulator advanced order to ${next}`],
      );
      return hydrateOrderView(client, updated.rows[0]!);
    });
  }
}

/** Fixed advisory lock key so only one replica runs OrderSimulator.tickOnce() at a time (SCAL-01). */
const SIMULATOR_ADVISORY_LOCK_KEY = 74291001;

export class OrderSimulator {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly pool: pg.Pool,
    private readonly intervalMs = 15_000,
  ) {}

  async tickOnce(): Promise<number> {
    const client = await this.pool.connect();
    let lockAcquired = false;
    try {
      const lockRes = await client.query<{ locked: boolean }>(
        `SELECT pg_try_advisory_lock($1) AS locked`,
        [SIMULATOR_ADVISORY_LOCK_KEY],
      );
      lockAcquired = Boolean(lockRes.rows[0]?.locked);
      if (!lockAcquired) {
        return 0;
      }

      const res = await this.pool.query<{ id: string; user_id: string; status: OrderStatus }>(
        `SELECT id, user_id, status FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')`,
      );
      const tracking = new OrderTrackingService(this.pool);
      let advanced = 0;
      for (const row of res.rows) {
        try {
          await tracking.advanceOrder(row.user_id, row.id, "Automatic lifecycle simulator tick");
          advanced++;
        } catch {
          // Order may have been cancelled or transitioned concurrently.
        }
      }
      return advanced;
    } finally {
      if (lockAcquired) {
        try {
          await client.query(`SELECT pg_advisory_unlock($1)`, [SIMULATOR_ADVISORY_LOCK_KEY]);
        } catch {
          // Connection closing will also release session advisory locks.
        }
      }
      client.release();
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tickOnce();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
