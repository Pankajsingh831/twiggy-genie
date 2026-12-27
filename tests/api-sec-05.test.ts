import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import {
  AuthService,
  CartService,
  OrderTrackingService,
  closeSharedPool,
  getPool,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";
import { createMcpExpressApp } from "../apps/mcp-server/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);

let apiServer: Server;
let apiUrl: string;
let mcpServer: Server;
let mcpUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    apiServer = createApiApp(pool).listen(0, "127.0.0.1", () => resolve());
  });
  const apiAddr = apiServer.address();
  apiUrl = `http://127.0.0.1:${typeof apiAddr === "object" && apiAddr ? apiAddr.port : 0}`;

  await new Promise<void>((resolve) => {
    mcpServer = createMcpExpressApp(pool).listen(0, "127.0.0.1", () => resolve());
  });
  const mcpAddr = mcpServer.address();
  mcpUrl = `http://127.0.0.1:${typeof mcpAddr === "object" && mcpAddr ? mcpAddr.port : 0}`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await Promise.all([
    new Promise<void>((resolve) => apiServer.close(() => resolve())),
    new Promise<void>((resolve) => mcpServer.close(() => resolve())),
  ]);
  await closeSharedPool();
});

async function callMcpTool(token: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${mcpUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const text = await res.text();
  return { status: res.status, text };
}

describe("API-SEC-05 — MCP error sanitization & consistent UUID validation", () => {
  it("sanitizes unexpected non-domain errors in MCP tools without leaking internal details", async () => {
    const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    vi.spyOn(CartService.prototype, "viewCart").mockRejectedValueOnce(
      new Error('pq: password authentication failed for user "twiggy_secret" at 10.0.0.42:5432'),
    );

    const { status, text } = await callMcpTool(token, "view_cart", {});
    expect(status).toBe(200);
    expect(text).toContain("INTERNAL_ERROR");
    expect(text).toContain("Unexpected tool error.");
    expect(text).not.toContain("twiggy_secret");
    expect(text).not.toContain("10.0.0.42");
    expect(text).not.toContain("password authentication failed");
  });

  it("preserves expected DomainError code and safe message in MCP tools", async () => {
    const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const spy = vi.spyOn(OrderTrackingService.prototype, "trackOrder");

    const { status, text } = await callMcpTool(token, "track_order", { order_id: "ORD-NOPE1234" });
    expect(status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(text).toContain("ORDER_NOT_FOUND");
    expect(text).toContain("ORD-NOPE1234");
  });

  it("returns generic 503 when MCP requireBearerAuth hits an unexpected DB error", async () => {
    vi.spyOn(AuthService.prototype, "authenticateToken").mockRejectedValueOnce(
      new Error("ECONNREFUSED 10.0.0.99:5432 pg_secret_host"),
    );

    const res = await fetch(`${mcpUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer twg_fake_token_1234567890",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("AUTH_SERVICE_UNAVAILABLE");
    expect(body.message).toBe("Authentication service unavailable.");
    expect(JSON.stringify(body)).not.toContain("pg_secret_host");
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
  });

  it("returns structured 400 and performs zero DB queries for malformed UUIDs on all 4 REST routes", async () => {
    const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

    const authSpy = vi.spyOn(AuthService.prototype, "authenticateToken");
    const querySpy = vi.spyOn(pool, "query");

    // Pre-resolve user so we can count only post-auth route DB queries cleanly.
    const authedUser = await authSvc.authenticateToken(token);
    authSpy.mockResolvedValue(authedUser);
    querySpy.mockClear();

    const cases: Array<[string, RequestInit, string]> = [
      ["/api/cart/items/not-a-uuid", { method: "PATCH", headers, body: JSON.stringify({ quantity: 2 }) }, "INVALID_CART_ITEM_ID"],
      ["/api/cart/items/not-a-uuid", { method: "DELETE", headers }, "INVALID_CART_ITEM_ID"],
      ["/api/conversations/not-a-uuid", { method: "GET", headers }, "INVALID_CONVERSATION_ID"],
      ["/api/conversations/not-a-uuid/messages", { method: "POST", headers, body: JSON.stringify({ content: "hi" }) }, "INVALID_CONVERSATION_ID"],
    ];

    for (const [path, init, expectedCode] of cases) {
      const res = await fetch(`${apiUrl}${path}`, init);
      expect(res.status, `${init.method} ${path}`).toBe(400);
      const body = (await res.json()) as { error: string; message: string };
      expect(body.error).toBe(expectedCode);
    }

    expect(querySpy).not.toHaveBeenCalled();
  });

  it("preserves existing behavior for valid UUIDs", async () => {
    const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const missingUuid = "00000000-0000-0000-0000-000000000001";

    expect(
      (await fetch(`${apiUrl}/api/cart/items/${missingUuid}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ quantity: 1 }),
      })).status,
    ).toBe(404);

    expect(
      (await fetch(`${apiUrl}/api/cart/items/${missingUuid}`, {
        method: "DELETE",
        headers,
      })).status,
    ).toBe(404);

    expect(
      (await fetch(`${apiUrl}/api/conversations/${missingUuid}`, {
        method: "GET",
        headers,
      })).status,
    ).toBe(404);

    expect(
      (await fetch(`${apiUrl}/api/conversations/${missingUuid}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify({ content: "hi" }),
      })).status,
    ).toBe(404);
  });
});
