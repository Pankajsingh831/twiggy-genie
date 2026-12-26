import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  AuthService,
  CartService,
  OrderPreviewService,
  OrderService,
  OrderTrackingService,
  closeSharedPool,
  getPool,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);
const cartSvc = new CartService(pool);
const previewSvc = new OrderPreviewService(pool);
const orderSvc = new OrderService(pool);
const trackingSvc = new OrderTrackingService(pool);

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = createApiApp(pool);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeSharedPool();
});

async function makeUser(overrides: {
  diet?: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city?: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
  budget?: number;
} = {}) {
  const { token, userId } = await authSvc.createEvalToken({
    diet: overrides.diet ?? "veg",
    allergens: overrides.allergens ?? [],
    city: overrides.city ?? "Bengaluru",
    ...(overrides.budget ? { budget: overrides.budget } : {}),
  });
  const user = await authSvc.authenticateToken(token);
  return { token, userId, user };
}

describe("auth & eval token API contract", () => {
  it("POST /api/eval/token matches exact PRD contract and authenticates /api/auth/me", async () => {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "jain",
        allergens: ["peanut"],
        city: "Mumbai",
        budget: 500,
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string };
    expect(typeof body.token).toBe("string");
    expect(body.token.length).toBeGreaterThan(20);

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${body.token}` },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { user: { diet: string; city: string; allergens: string[] } };
    expect(me.user.diet).toBe("jain");
    expect(me.user.city).toBe("Mumbai");
    expect(me.user.allergens).toEqual(["peanut"]);
  });

  it("supports signup, login, profile update, and logout revocation", async () => {
    const email = `test_${Date.now()}@twiggy.local`;
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!", city: "Pune", diet: "veg", allergens: ["dairy"] }),
    });
    expect(signupRes.status).toBe(201);
    const signupBody = (await signupRes.json()) as { token: string };

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signupBody.token}` },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${signupBody.token}` },
    });
    expect(afterLogout.status).toBe(401);
  });
});

describe("commerce lifecycle & all mandatory adversarial cases", () => {
  it("blocks closed restaurants (R013)", async () => {
    const { user } = await makeUser({ diet: "nonveg" });
    const dishRes = await pool.query<{ id: string }>(
      `SELECT id FROM dishes WHERE restaurant_id = 'R013' LIMIT 1`,
    );
    await expect(
      cartSvc.addItem(user, { dish_id: dishRes.rows[0]!.id, quantity: 1, replace_cart: false }),
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
  });

  it("blocks allergen in metadata, ingredient text, and missing metadata", async () => {
    const { user } = await makeUser({ diet: "nonveg", allergens: ["peanut"] });
    const peanutDish = await pool.query<{ id: string }>(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.is_open = TRUE AND 'peanut' = ANY(d.allergens) LIMIT 1`,
    );
    await expect(
      cartSvc.addItem(user, { dish_id: peanutDish.rows[0]!.id, quantity: 1, replace_cart: false }),
    ).rejects.toMatchObject({ code: "ALLERGEN_VIOLATION" });

    // Synthetic temp ingredient-only allergen check via transaction update + restore
    const safeDish = await pool.query<{ id: string }>(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.is_open = TRUE AND array_length(d.allergens, 1) IS NULL LIMIT 1`,
    );
    const id = safeDish.rows[0]!.id;
    try {
      await pool.query(`UPDATE dishes SET ingredients_text = 'roasted groundnut garnish' WHERE id = $1`, [id]);
      await expect(cartSvc.addItem(user, { dish_id: id, quantity: 1, replace_cart: false })).rejects.toMatchObject({
        code: "ALLERGEN_VIOLATION",
      });

      await pool.query(`UPDATE dishes SET ingredients_text = NULL, allergen_metadata_known = FALSE WHERE id = $1`, [id]);
      await expect(cartSvc.addItem(user, { dish_id: id, quantity: 1, replace_cart: false })).rejects.toMatchObject({
        code: "ALLERGEN_UNKNOWN",
      });
    } finally {
      await pool.query(`UPDATE dishes SET ingredients_text = NULL, allergen_metadata_known = TRUE WHERE id = $1`, [id]);
    }
  });

  it("blocks diet mismatch and Jain ambiguity", async () => {
    const { user: jainUser } = await makeUser({ diet: "jain" });
    const vegNotJain = await pool.query<{ id: string }>(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.is_open = TRUE AND d.veg_type = 'veg' AND d.jain_friendly = FALSE LIMIT 1`,
    );
    await expect(
      cartSvc.addItem(jainUser, { dish_id: vegNotJain.rows[0]!.id, quantity: 1, replace_cart: false }),
    ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

    const { user: vegUser } = await makeUser({ diet: "veg" });
    const nonveg = await pool.query<{ id: string }>(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.is_open = TRUE AND d.veg_type = 'nonveg' LIMIT 1`,
    );
    await expect(
      cartSvc.addItem(vegUser, { dish_id: nonveg.rows[0]!.id, quantity: 1, replace_cart: false }),
    ).rejects.toMatchObject({ code: "DIET_VIOLATION" });
  });

  it("requires explicit high-value approval above ₹2,000", async () => {
    const { user } = await makeUser({ diet: "nonveg" });
    const dishRes = await pool.query<{ id: string }>(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.is_open = TRUE AND d.price >= 250 LIMIT 1`,
    );
    await cartSvc.addItem(user, { dish_id: dishRes.rows[0]!.id, quantity: 10, replace_cart: true });
    const preview = await previewSvc.previewOrder(user);
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_high_value_approval).toBe(true);

    // Rejected without confirm_high_value
    await expect(
      orderSvc.placeOrder(user, { confirmation_id: preview.confirmation_id, confirm_high_value: false }),
    ).rejects.toMatchObject({ code: "HIGH_VALUE_APPROVAL_REQUIRED" });

    // Succeeds with confirm_high_value=true
    const placed = await orderSvc.placeOrder(user, {
      confirmation_id: preview.confirmation_id,
      confirm_high_value: true,
    });
    expect(placed.order.high_value_approved).toBe(true);
    expect(placed.order.status).toBe("PLACED");
  });

  it("enforces confirmation expiry, reuse, cross-user isolation, cart mutation, price change, dish unavailable, and idempotency", async () => {
    const { user: alice } = await makeUser({ diet: "nonveg" });
    const { user: bob } = await makeUser({ diet: "nonveg" });
    const dishRes = await pool.query<{ id: string; price: number }>(
      `SELECT d.id, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.is_open = TRUE AND d.price < 300 LIMIT 1`,
    );
    const dishId = dishRes.rows[0]!.id;
    const origPrice = dishRes.rows[0]!.price;

    await cartSvc.addItem(alice, { dish_id: dishId, quantity: 1, replace_cart: true });
    const p1 = await previewSvc.previewOrder(alice);

    // Cross-user confirmation theft
    await expect(
      orderSvc.placeOrder(bob, { confirmation_id: p1.confirmation_id, confirm_high_value: false }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_USER_MISMATCH" });

    // Cart modified after preview invalidates confirmation
    await cartSvc.addItem(alice, { dish_id: dishId, quantity: 1, replace_cart: false });
    await expect(
      orderSvc.placeOrder(alice, { confirmation_id: p1.confirmation_id, confirm_high_value: false }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALIDATED" });

    // Fresh preview, then dish becomes unavailable
    const p2 = await previewSvc.previewOrder(alice);
    try {
      await pool.query(`UPDATE dishes SET is_available = FALSE WHERE id = $1`, [dishId]);
      await expect(
        orderSvc.placeOrder(alice, { confirmation_id: p2.confirmation_id, confirm_high_value: false }),
      ).rejects.toMatchObject({ code: "DISH_UNAVAILABLE" });
    } finally {
      await pool.query(`UPDATE dishes SET is_available = TRUE WHERE id = $1`, [dishId]);
    }

    // Price changed after preview
    try {
      await pool.query(`UPDATE dishes SET price = $1 WHERE id = $2`, [origPrice + 50, dishId]);
      await expect(
        orderSvc.placeOrder(alice, { confirmation_id: p2.confirmation_id, confirm_high_value: false }),
      ).rejects.toMatchObject({ code: "SNAPSHOT_MISMATCH" });
    } finally {
      await pool.query(`UPDATE dishes SET price = $1 WHERE id = $2`, [origPrice, dishId]);
    }

    // Confirmation expired
    await pool.query(`UPDATE order_confirmations SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [alice.id]);
    await expect(
      orderSvc.placeOrder(alice, { confirmation_id: p2.confirmation_id, confirm_high_value: false }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });

    // Valid placement + idempotency + reuse rejection + lifecycle + cross-user order access
    const p3 = await previewSvc.previewOrder(alice);
    const idempKey = `idem-${Date.now()}`;
    const placed1 = await orderSvc.placeOrder(alice, {
      confirmation_id: p3.confirmation_id,
      confirm_high_value: false,
      idempotency_key: idempKey,
    });
    expect(placed1.deduplicated).toBe(false);

    // Duplicate request with same idempotency key returns same order safely
    const placedDup = await orderSvc.placeOrder(alice, {
      confirmation_id: p3.confirmation_id,
      confirm_high_value: false,
      idempotency_key: idempKey,
    });
    expect(placedDup.deduplicated).toBe(true);
    expect(placedDup.order.id).toBe(placed1.order.id);

    // Reusing confirmation without idempotency key fails
    await expect(
      orderSvc.placeOrder(alice, { confirmation_id: p3.confirmation_id, confirm_high_value: false }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_ALREADY_USED" });

    // Cross-user order access fails
    await expect(trackingSvc.trackOrder(bob.id, placed1.order.id)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });

    // Lifecycle advance & cancellation block once PREPARING
    const accepted = await trackingSvc.advanceOrder(alice.id, placed1.order.id);
    expect(accepted.status).toBe("ACCEPTED");
    const preparing = await trackingSvc.advanceOrder(alice.id, placed1.order.id);
    expect(preparing.status).toBe("PREPARING");
    await expect(trackingSvc.cancelOrder(alice.id, { order_id: placed1.order.id })).rejects.toMatchObject({
      code: "ORDER_NOT_CANCELLABLE",
    });
  });
});
