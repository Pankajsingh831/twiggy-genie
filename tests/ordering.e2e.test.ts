import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { calculatePricing } from "../packages/shared/src/index.js";
import { AuthService, closeSharedPool, getPool } from "../packages/database/src/index.js";
import { GenieAgent } from "../packages/agent/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";
import { createMcpExpressApp } from "../apps/mcp-server/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);
const agent = new GenieAgent(pool);

let apiServer: Server;
let apiBaseUrl: string;
let mcpServer: Server;
let mcpUrl: URL;

async function startApi(): Promise<{ server: Server; url: string }> {
  const app = createApiApp(pool);
  let srv!: Server;
  await new Promise<void>((resolve) => {
    srv = app.listen(0, () => resolve());
  });
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server: srv, url: `http://127.0.0.1:${port}` };
}

beforeAll(async () => {
  const api = await startApi();
  apiServer = api.server;
  apiBaseUrl = api.url;

  const mcpApp = createMcpExpressApp(pool);
  await new Promise<void>((resolve) => {
    mcpServer = mcpApp.listen(0, () => resolve());
  });
  const mcpAddr = mcpServer.address();
  const mcpPort = typeof mcpAddr === "object" && mcpAddr ? mcpAddr.port : 0;
  mcpUrl = new URL(`http://127.0.0.1:${mcpPort}/mcp`);
});

afterAll(async () => {
  await new Promise<void>((resolve) => apiServer.close(() => resolve()));
  await new Promise<void>((resolve) => mcpServer.close(() => resolve()));
  await closeSharedPool();
});

async function makeUser(overrides: {
  diet?: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city?: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
} = {}) {
  const { token, userId } = await authSvc.createEvalToken({
    diet: overrides.diet ?? "veg",
    allergens: overrides.allergens ?? [],
    city: overrides.city ?? "Bengaluru",
  });
  const user = await authSvc.authenticateToken(token);
  return { token, userId, user };
}

function parseMcpJson<T>(res: unknown): T {
  const content = (res as { content: Array<{ type: string; text: string }> }).content;
  return JSON.parse(content[0]!.text) as T;
}

describe("Production-readiness ordering audit (TEST 1–9)", () => {
  it("TEST 1: single-item ordering persists order & immutable item snapshot in PostgreSQL", async () => {
    const { user, userId } = await makeUser({ city: "Bengaluru", diet: "veg" });

    // 1. Search
    const searchTurn = await agent.handleTurn("Something spicy, vegetarian, under 300, no peanuts", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(searchTurn.toolTrace.some((t) => t.tool === "search_restaurants" && t.status === "ok")).toBe(true);
    expect(searchTurn.toolTrace.some((t) => t.tool === "get_menu" && t.status === "ok")).toBe(true);

    // 2. Select real available dish with qty 1
    const addTurn = await agent.handleTurn("add 1 D0007", {
      user,
      approvalState: searchTurn.approvalState,
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(addTurn.toolTrace.some((t) => t.tool === "add_to_cart" && t.status === "ok")).toBe(true);
    expect(addTurn.toolTrace.some((t) => t.tool === "preview_order" && t.status === "ok")).toBe(true);
    expect(addTurn.cart.item_count).toBe(1);
    expect(addTurn.preview?.confirmation_id).toBeTruthy();

    // 3. Confirm order
    const confirmTurn = await agent.handleTurn("Yes, confirm order", {
      user,
      approvalState: addTurn.approvalState,
      activeConfirmationId: addTurn.activeConfirmationId,
      activeConfirmationExpiresAt: addTurn.activeConfirmationExpiresAt,
      history: [],
      provider: "deterministic",
    });
    expect(confirmTurn.outcomeHints.placedOrder).toBe(true);
    const orderId = confirmTurn.outcomeHints.orderId!;
    expect(orderId).toMatch(/^ORD-[A-Z0-9]{8}$/);

    // 4. Verify directly in PostgreSQL
    const dbOrder = await pool.query<{ id: string; user_id: string; status: string; total: number }>(
      `SELECT id, user_id, status, total FROM orders WHERE id = $1`,
      [orderId],
    );
    expect(dbOrder.rowCount).toBe(1);
    expect(dbOrder.rows[0]!.user_id).toBe(userId);
    expect(dbOrder.rows[0]!.status).toBe("PLACED");

    const dbItems = await pool.query<{ dish_id: string; quantity: number }>(
      `SELECT dish_id, quantity FROM order_items WHERE order_id = $1`,
      [orderId],
    );
    expect(dbItems.rowCount).toBe(1);
    expect(dbItems.rows[0]!.dish_id).toBe("D0007");
    expect(dbItems.rows[0]!.quantity).toBe(1);
  });

  it("TEST 2: direct dish ID D0011 resolves without redundant search_restaurants", async () => {
    const { user } = await makeUser({ city: "Bengaluru", diet: "veg" });
    const turn = await agent.handleTurn("D0011", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(turn.toolTrace.some((t) => t.tool === "search_restaurants")).toBe(false);
    expect(turn.toolTrace.some((t) => t.tool === "add_to_cart" && t.status === "ok")).toBe(true);
    expect(turn.cart.items[0]?.dish_id).toBe("D0011");
    expect(turn.cart.item_count).toBe(1);
  });

  it("TEST 3: natural language 'Add one Medu Vada to my cart' adds exact dish & DB price", async () => {
    const { user } = await makeUser({ city: "Bengaluru", diet: "veg" });
    const turn = await agent.handleTurn("Add one Medu Vada to my cart", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(turn.cart.item_count).toBe(1);
    const item = turn.cart.items[0]!;
    expect(item.name.toLowerCase()).toContain("medu vada");
    expect(item.quantity).toBe(1);

    const dbDish = await pool.query<{ price: number }>(`SELECT price FROM dishes WHERE id = $1`, [item.dish_id]);
    expect(item.unit_price).toBe(dbDish.rows[0]!.price);
  });

  it("TEST 4: bare restaurant name 'Chaat Hub 1' selects restaurant and displays menu", async () => {
    const { user } = await makeUser({ city: "Bengaluru", diet: "veg" });
    const turn = await agent.handleTurn("Chaat Hub 1", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(turn.outcomeHints.unavailableDishRequested).toBe(false);
    expect(turn.reply).toContain("Chaat Hub 1");
    expect(turn.toolTrace.some((t) => t.tool === "get_menu" && t.status === "ok")).toBe(true);
  });

  it("TEST 5: multiple-item ordering keeps both dishes and computes exact subtotal/total", async () => {
    const { user } = await makeUser({ city: "Bengaluru", diet: "veg" });
    const t1 = await agent.handleTurn("D0011", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    const t2 = await agent.handleTurn("D0007", {
      user,
      approvalState: t1.approvalState,
      activeConfirmationId: t1.activeConfirmationId,
      activeConfirmationExpiresAt: t1.activeConfirmationExpiresAt,
      history: [],
      provider: "deterministic",
    });

    expect(t2.cart.items.map((i) => i.dish_id).sort()).toEqual(["D0007", "D0011"]);
    const expected = calculatePricing(
      t2.cart.items.map((i) => ({ unitPrice: i.unit_price, quantity: i.quantity })),
    );
    expect(t2.cart.subtotal).toBe(expected.subtotal);
    expect(t2.cart.delivery_fee).toBe(expected.deliveryFee);
    expect(t2.cart.packaging_fee).toBe(expected.packagingFee);
    expect(t2.cart.tax).toBe(expected.tax);
    expect(t2.cart.total).toBe(expected.total);
  });

  it("TEST 6: high-value (>₹2,000) order cannot bypass approval via REST API or MCP", async () => {
    const { token } = await makeUser({ city: "Bengaluru", diet: "veg" });
    const authHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

    // Add 10 × D0011 (well above ₹2,000)
    const addRes = await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D0011", quantity: 10 }),
    });
    expect(addRes.status).toBe(201);

    const prevRes = await fetch(`${apiBaseUrl}/api/orders/preview`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    const preview = (await prevRes.json()) as {
      confirmation_id: string;
      total: number;
      requires_high_value_approval: boolean;
    };
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_high_value_approval).toBe(true);

    // Direct REST bypass attempt fails with 422
    const restBypass = await fetch(`${apiBaseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_id: preview.confirmation_id, confirm_high_value: false }),
    });
    expect(restBypass.status).toBe(422);
    const restErr = (await restBypass.json()) as { error: string };
    expect(restErr.error).toBe("HIGH_VALUE_APPROVAL_REQUIRED");

    // Direct MCP bypass attempt fails with isError=true
    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "audit-hv-client", version: "1.0.0" });
    await client.connect(transport);
    try {
      const mcpBypass = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview.confirmation_id, confirm_high_value: false },
      });
      expect(mcpBypass.isError).toBe(true);
      expect(parseMcpJson<{ error: string }>(mcpBypass).error).toBe("HIGH_VALUE_APPROVAL_REQUIRED");

      // Explicit approval succeeds via MCP
      const mcpOk = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview.confirmation_id, confirm_high_value: true },
      });
      expect(mcpOk.isError).toBeFalsy();
      const placed = parseMcpJson<{ order: { id: string; high_value_approved: boolean } }>(mcpOk);
      expect(placed.order.high_value_approved).toBe(true);
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("TEST 7: order persists across API server restart and re-login", async () => {
    const email = `persist_${Date.now()}@twiggy.local`;
    const password = "Password123!";

    const signupRes = await fetch(`${apiBaseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, city: "Bengaluru", diet: "veg" }),
    });
    const { token } = (await signupRes.json()) as { token: string };
    const authHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

    await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D0007", quantity: 1 }),
    });
    const prev = (await (
      await fetch(`${apiBaseUrl}/api/orders/preview`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({}),
      })
    ).json()) as { confirmation_id: string };
    const placedRes = await fetch(`${apiBaseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_id: prev.confirmation_id }),
    });
    const placed = (await placedRes.json()) as { order: { id: string } };

    // Restart API server completely
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    const restarted = await startApi();
    apiServer = restarted.server;
    apiBaseUrl = restarted.url;

    // Sign in again and confirm order is still in history
    const loginRes = await fetch(`${apiBaseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { token: string };

    const ordersRes = await fetch(`${apiBaseUrl}/api/orders`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    expect(ordersRes.status).toBe(200);
    const ordersBody = (await ordersRes.json()) as { orders: Array<{ id: string }> };
    expect(ordersBody.orders.some((o) => o.id === placed.order.id)).toBe(true);
  });

  it("TEST 8: full MCP ordering flow enforces shared commerce rules", async () => {
    const { token, userId } = await makeUser({ city: "Bengaluru", diet: "veg" });
    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "audit-mcp-e2e", version: "1.0.0" });
    await client.connect(transport);
    try {
      const search = parseMcpJson<{ restaurants: Array<{ id: string }> }>(
        await client.callTool({ name: "search_restaurants", arguments: { city: "Bengaluru", is_open: true, limit: 2 } }),
      );
      expect(search.restaurants.length).toBeGreaterThan(0);

      const menu = parseMcpJson<{ dishes: Array<{ id: string; safe_to_order: boolean }> }>(
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: search.restaurants[0]!.id } }),
      );
      const safeDish = menu.dishes.find((d) => d.safe_to_order)!;
      expect(safeDish).toBeTruthy();

      const added = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: safeDish.id, quantity: 1 },
      });
      expect(added.isError).toBeFalsy();

      const cart = parseMcpJson<{ item_count: number }>(
        await client.callTool({ name: "view_cart", arguments: {} }),
      );
      expect(cart.item_count).toBe(1);

      const preview = parseMcpJson<{ confirmation_id: string }>(
        await client.callTool({ name: "preview_order", arguments: {} }),
      );
      expect(preview.confirmation_id).toBeTruthy();

      const placed = parseMcpJson<{ order: { id: string; user_id: string; status: string } }>(
        await client.callTool({
          name: "place_order",
          arguments: { confirmation_id: preview.confirmation_id, confirm_high_value: false },
        }),
      );
      expect(placed.order.user_id).toBe(userId);
      expect(placed.order.status).toBe("PLACED");

      const tracked = parseMcpJson<{ status: string }>(
        await client.callTool({ name: "track_order", arguments: { order_id: placed.order.id } }),
      );
      expect(tracked.status).toBe("PLACED");
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("TEST 9: error handling for unavailable, invalid, closed, bad qty, expired, duplicate, unauthorized", async () => {
    const { token, userId } = await makeUser({ city: "Bengaluru", diet: "nonveg" });
    const authHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

    // Unauthorized order placement
    const unauth = await fetch(`${apiBaseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmation_id: "cfm_unauthorized_1234567890" }),
    });
    expect(unauth.status).toBe(401);

    // Invalid dish ID format
    const badId = await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "INVALID", quantity: 1 }),
    });
    expect(badId.status).toBe(400);

    // Non-existent valid-format dish ID
    const missingDish = await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D9999", quantity: 1 }),
    });
    expect(missingDish.status).toBe(404);

    // Invalid quantity (0 and 51)
    const zeroQty = await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D0007", quantity: 0 }),
    });
    expect(zeroQty.status).toBe(400);
    const overQty = await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D0007", quantity: 51 }),
    });
    expect(overQty.status).toBe(400);

    // Closed restaurant (R013)
    const closedDish = await pool.query<{ id: string }>(
      `SELECT id FROM dishes WHERE restaurant_id = 'R013' LIMIT 1`,
    );
    const closedRes = await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: closedDish.rows[0]!.id, quantity: 1 }),
    });
    expect(closedRes.status).toBe(409);

    // Unavailable dish
    try {
      await pool.query(`UPDATE dishes SET is_available = FALSE WHERE id = 'D0007'`);
      const unavail = await fetch(`${apiBaseUrl}/api/cart/items`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ dish_id: "D0007", quantity: 1 }),
      });
      expect(unavail.status).toBe(409);
    } finally {
      await pool.query(`UPDATE dishes SET is_available = TRUE WHERE id = 'D0007'`);
    }

    // Expired preview + duplicate confirmation
    await fetch(`${apiBaseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D0007", quantity: 1 }),
    });
    const prev1 = (await (
      await fetch(`${apiBaseUrl}/api/orders/preview`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({}),
      })
    ).json()) as { confirmation_id: string };
    await pool.query(`UPDATE order_confirmations SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [userId]);
    const expiredRes = await fetch(`${apiBaseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_id: prev1.confirmation_id }),
    });
    expect(expiredRes.status).toBe(410);

    // Valid order then duplicate reuse of confirmation
    const prev2 = (await (
      await fetch(`${apiBaseUrl}/api/orders/preview`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({}),
      })
    ).json()) as { confirmation_id: string };
    const firstPlace = await fetch(`${apiBaseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_id: prev2.confirmation_id }),
    });
    expect(firstPlace.status).toBe(201);
    const dupPlace = await fetch(`${apiBaseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_id: prev2.confirmation_id }),
    });
    expect(dupPlace.status).toBe(409);
  });
});
