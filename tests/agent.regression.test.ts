import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  calculatePricing,
  HIGH_VALUE_ORDER_THRESHOLD,
} from "../packages/shared/src/index.js";
import {
  AuthService,
  closeSharedPool,
  getPool,
} from "../packages/database/src/index.js";
import {
  GenieAgent,
  extractBudget,
  extractCity,
  extractCuisine,
  extractEta,
  extractMaxSpice,
  extractQuantity,
  extractRequestedDish,
} from "../packages/agent/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);
const agent = new GenieAgent(pool);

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
} = {}) {
  const { token } = await authSvc.createEvalToken({
    diet: overrides.diet ?? "veg",
    allergens: overrides.allergens ?? [],
    city: overrides.city ?? "Bengaluru",
  });
  const user = await authSvc.authenticateToken(token);
  return { token, user };
}

describe("agent intent extraction helpers", () => {
  it("extracts cities, cuisines, dishes, quantities, budgets, ETA, and spice", () => {
    expect(extractCity("veg food in Bangalore")).toBe("Bengaluru");
    expect(extractCity("order in Mumbai")).toBe("Mumbai");
    expect(extractCuisine("10 paneer biriyanis")).toBe("Biryani");
    expect(extractCuisine("spicy masala dosai")).toBe("South Indian");
    expect(extractCuisine("chili panir")).toBe("North Indian");
    expect(extractRequestedDish("order 10 paneer biryanis for the office")?.label).toBe("paneer biryani");
    expect(extractRequestedDish("order 10 chilli paneers for the office")?.label).toBe("chilli paneer");
    expect(extractQuantity("order 10 paneer biryanis for the office")).toBe(10);
    expect(extractQuantity("something spicy under 300 in 30 minutes")).toBe(1);
    expect(extractQuantity("make it two")).toBe(2);
    expect(extractBudget("veg dinner under ₹350")).toBe(350);
    expect(extractEta("arrives in 25 minutes")).toBe(25);
    expect(extractMaxSpice("something mild please")).toBe(2);
    expect(extractMaxSpice("no spice at all")).toBe(0);
  });

  it("enforces exact ₹2,000 high-value threshold boundary", () => {
    expect(HIGH_VALUE_ORDER_THRESHOLD).toBe(2000);
    // Single item subtotal 1895 + packaging 10 + 5% tax 95 = 2000 (not strictly > 2000)
    const exact2000 = calculatePricing([{ unitPrice: 1895, quantity: 1 }]);
    expect(exact2000.total).toBe(2000);
    expect(exact2000.requiresHighValueApproval).toBe(false);

    // Subtotal 1896 + 10 + 95 = 2001 (requires approval)
    const over2000 = calculatePricing([{ unitPrice: 1896, quantity: 1 }]);
    expect(over2000.total).toBe(2001);
    expect(over2000.requiresHighValueApproval).toBe(true);
  });
});

describe("agent discovery & unavailable dish honesty", () => {
  it("Scenario A: refuses unavailable Paneer Biryani in Pune without silently substituting", async () => {
    const { user } = await makeUser({ city: "Pune", diet: "veg" });
    const res = await agent.handleTurn("order 10 paneer biryanis for the office", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(res.outcomeHints.unavailableDishRequested).toBe(true);
    expect(res.cart.item_count).toBe(0);
    expect(res.preview).toBeNull();
    expect(res.reply.toLowerCase()).toContain("not available");
    expect(res.reply.toLowerCase()).toContain("not");
  });

  it("Scenario B: adds verified available bulk Chilli Paneer in Pune and requires high-value approval", async () => {
    const { user } = await makeUser({ city: "Pune", diet: "veg" });
    const res = await agent.handleTurn("order 12 chilli paneers for the office", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(res.cart.item_count).toBe(12);
    expect(res.cart.total).toBeGreaterThan(2000);
    expect(res.preview?.requires_high_value_approval).toBe(true);
    expect(res.approvalState).toBe("AWAITING_APPROVAL");
    expect(res.outcomeHints.placedOrder).toBe(false);
    expect(res.outcomeHints.requiredHighValueApproval).toBe(true);

    // Normal approval without high-value consent must NOT place order
    const blocked = await agent.handleTurn("yes confirm order", {
      user,
      approvalState: res.approvalState,
      activeConfirmationId: res.activeConfirmationId,
      activeConfirmationExpiresAt: res.activeConfirmationExpiresAt,
      history: [],
      provider: "deterministic",
    });
    expect(blocked.outcomeHints.placedOrder).toBe(false);
    expect(blocked.outcomeHints.requiredHighValueApproval).toBe(true);

    // Explicit high-value approval places the order
    const placed = await agent.handleTurn("Yes, confirm high value order over ₹2000", {
      user,
      approvalState: blocked.approvalState,
      activeConfirmationId: blocked.activeConfirmationId,
      activeConfirmationExpiresAt: blocked.activeConfirmationExpiresAt,
      history: [],
      provider: "deterministic",
    });
    expect(placed.outcomeHints.placedOrder).toBe(true);
    expect(placed.approvalState).toBe("ORDER_PLACED");
  });

  it("completes full REST E2E flow: signup, chat, preview, approval, place, track, cancel", async () => {
    const email = `e2e_${Date.now()}@twiggy.local`;
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!", city: "Bengaluru", diet: "veg" }),
    });
    expect(signupRes.status).toBe(201);
    const { token } = (await signupRes.json()) as { token: string };
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };

    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "E2E order" }),
    });
    expect(convRes.status).toBe(201);
    const { conversation } = (await convRes.json()) as { conversation: { id: string } };

    const msgRes = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ content: "order 2 masala dosas" }),
    });
    expect(msgRes.status).toBe(200);
    const msgData = (await msgRes.json()) as {
      cart: { item_count: number };
      preview: { confirmation_id: string } | null;
      conversation: { approval_state: string };
    };
    expect(msgData.cart.item_count).toBe(2);
    expect(msgData.conversation.approval_state).toBe("AWAITING_APPROVAL");
    expect(msgData.preview?.confirmation_id).toBeTruthy();

    const confirmRes = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ content: "Yes, confirm order" }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmData = (await confirmRes.json()) as { conversation: { approval_state: string } };
    expect(confirmData.conversation.approval_state).toBe("ORDER_PLACED");

    const ordersRes = await fetch(`${baseUrl}/api/orders`, { headers: authHeaders });
    const ordersData = (await ordersRes.json()) as { orders: Array<{ id: string; status: string }> };
    expect(ordersData.orders.length).toBe(1);
    expect(ordersData.orders[0]!.status).toBe("PLACED");

    const cancelRes = await fetch(`${baseUrl}/api/orders/${ordersData.orders[0]!.id}/cancel`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ reason: "E2E test cleanup" }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelData = (await cancelRes.json()) as { order: { status: string } };
    expect(cancelData.order.status).toBe("CANCELLED");
  }, 25_000);

  it("handles direct dish ID selection, single-item order with typo, and bare restaurant name", async () => {
    const { user } = await makeUser({ city: "Bengaluru", diet: "veg" });

    // Bare restaurant name must NOT mistake "Chaat" for a dish
    const restRes = await agent.handleTurn("Chaat Hub 1", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(restRes.outcomeHints.unavailableDishRequested).toBe(false);
    expect(restRes.reply).toContain("Chaat Hub 1");

    // Direct dish ID selection adds to cart and prepares preview
    const idRes = await agent.handleTurn("Idli Sambar (Combo)** (`D0011`)", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(idRes.cart.item_count).toBe(1);
    expect(idRes.cart.items[0]?.dish_id).toBe("D0011");
    expect(idRes.approvalState).toBe("AWAITING_APPROVAL");
    expect(idRes.preview?.confirmation_id).toBeTruthy();

    // Single-item order with typo ("Meda Vada 1") adds Medu Vada alongside D0011 (same restaurant R001) and prepares preview
    const typoRes = await agent.handleTurn("Meda Vada 1", {
      user,
      approvalState: "DISCOVERY",
      activeConfirmationId: null,
      activeConfirmationExpiresAt: null,
      history: [],
      provider: "deterministic",
    });
    expect(typoRes.cart.item_count).toBe(2);
    expect(typoRes.cart.items.some((i) => i.name.toLowerCase().includes("medu vada"))).toBe(true);
    expect(typoRes.approvalState).toBe("AWAITING_APPROVAL");
  });

  it("enforces user-scoped DELETE /api/conversations/:id", async () => {
    const alice = await makeUser({ city: "Bengaluru", diet: "veg" });
    const bob = await makeUser({ city: "Bengaluru", diet: "veg" });

    const createRes = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ title: "Delete me" }),
    });
    expect(createRes.status).toBe(201);
    const { conversation } = (await createRes.json()) as { conversation: { id: string } };

    // Bob cannot delete Alice's conversation
    const bobDel = await fetch(`${baseUrl}/api/conversations/${conversation.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    expect(bobDel.status).toBe(404);

    // Alice can delete her own conversation
    const aliceDel = await fetch(`${baseUrl}/api/conversations/${conversation.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(aliceDel.status).toBe(200);

    // Subsequent GET returns 404
    const afterGet = await fetch(`${baseUrl}/api/conversations/${conversation.id}`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(afterGet.status).toBe(404);
  });
});
