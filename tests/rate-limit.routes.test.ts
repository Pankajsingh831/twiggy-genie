import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  AuthService,
  RedisClient,
  closeSharedPool,
  getPool,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const DEAD_REDIS_URL = "redis://127.0.0.1:6397";

const pool = getPool();
const redis = new RedisClient({ url: REDIS_URL, timeoutMs: 2000 });
const deadRedis = new RedisClient({ url: DEAD_REDIS_URL, timeoutMs: 300 });
const authSvc = new AuthService(pool);

async function startServer(app: { listen(port: number, host: string, cb: () => void): Server }): Promise<{ server: Server; url: string }> {
  let server!: Server;
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, url: `http://127.0.0.1:${port}` };
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe("API-SEC-04 — Rate limits on all 10 previously unprotected routes", () => {
  const prevEnv = {
    SEARCH_RATE_LIMIT_MAX: process.env.SEARCH_RATE_LIMIT_MAX,
    CART_RATE_LIMIT_MAX: process.env.CART_RATE_LIMIT_MAX,
    ORDER_RATE_LIMIT_MAX: process.env.ORDER_RATE_LIMIT_MAX,
    AGENT_RATE_LIMIT_MAX: process.env.AGENT_RATE_LIMIT_MAX,
    PROFILE_RATE_LIMIT_MAX: process.env.PROFILE_RATE_LIMIT_MAX,
    NODE_ENV: process.env.NODE_ENV,
    ENABLE_ORDER_SIMULATOR: process.env.ENABLE_ORDER_SIMULATOR,
    TOKEN_PEPPER: process.env.TOKEN_PEPPER,
  };

  let api: { server: Server; url: string };
  let deadApi: { server: Server; url: string };

  beforeAll(async () => {
    expect(await redis.ping()).toBe(true);
    process.env.SEARCH_RATE_LIMIT_MAX = "2";
    process.env.CART_RATE_LIMIT_MAX = "3";
    process.env.ORDER_RATE_LIMIT_MAX = "3";
    process.env.AGENT_RATE_LIMIT_MAX = "2";
    process.env.PROFILE_RATE_LIMIT_MAX = "2";

    api = await startServer(createApiApp(pool, undefined, { redis }));
    deadApi = await startServer(createApiApp(pool, undefined, { redis: deadRedis }));
  });

  afterAll(async () => {
    await Promise.all([stopServer(api.server), stopServer(deadApi.server)]);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await closeSharedPool();
  });

  it("enforces searchLimiter on GET /api/restaurants/:id/menu with per-user isolation", async () => {
    const userA = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const callMenu = (token: string) =>
      fetch(`${api.url}/api/restaurants/R001/menu`, {
        headers: { Authorization: `Bearer ${token}` },
      });

    expect((await callMenu(userA.token)).status).toBe(200);
    expect((await callMenu(userA.token)).status).toBe(200);
    expect((await callMenu(userA.token)).status).toBe(429);

    // Separate user bucket is unaffected.
    expect((await callMenu(userB.token)).status).toBe(200);
  });

  it("enforces cartLimiter across PATCH/DELETE /api/cart/items/:itemId and DELETE /api/cart", async () => {
    const userA = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const fakeId = "00000000-0000-0000-0000-000000000001";

    // 3 allowed cart mutations across all 3 endpoints -> 4th returns 429.
    const r1 = await fetch(`${api.url}/api/cart/items/${fakeId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ quantity: 2 }),
    });
    const r2 = await fetch(`${api.url}/api/cart/items/${fakeId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const r3 = await fetch(`${api.url}/api/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const r4 = await fetch(`${api.url}/api/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userA.token}` },
    });

    expect(r1.status).toBe(404); // passed limiter
    expect(r2.status).toBe(404); // passed limiter
    expect(r3.status).toBe(200); // passed limiter
    expect(r4.status).toBe(429); // exceeded shared cartLimiter

    // Separate user bucket is unaffected.
    const bRes = await fetch(`${api.url}/api/cart`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(bRes.status).toBe(200);
  });

  it("enforces orderPlaceLimiter across POST /api/orders/preview, /cancel, and /advance", async () => {
    const userA = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const r1 = await fetch(`${api.url}/api/orders/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({}),
    });
    const r2 = await fetch(`${api.url}/api/orders/ORD-ABCDEF12/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({}),
    });
    const r3 = await fetch(`${api.url}/api/orders/ORD-ABCDEF12/advance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({}),
    });
    const r4 = await fetch(`${api.url}/api/orders/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({}),
    });

    expect(r1.status).toBe(400); // CART_EMPTY (passed limiter)
    expect(r2.status).toBe(404); // ORDER_NOT_FOUND (passed limiter)
    expect(r3.status).toBe(404); // ORDER_NOT_FOUND (passed limiter)
    expect(r4.status).toBe(429); // exceeded shared orderPlaceLimiter

    // Separate user bucket is unaffected.
    const bRes = await fetch(`${api.url}/api/orders/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userB.token}` },
      body: JSON.stringify({}),
    });
    expect(bRes.status).toBe(400);
  });

  it("enforces profileLimiter on PATCH /api/profile with per-user isolation", async () => {
    const userA = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const callProfile = (token: string, name: string) =>
      fetch(`${api.url}/api/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name }),
      });

    expect((await callProfile(userA.token, "Alice 1")).status).toBe(200);
    expect((await callProfile(userA.token, "Alice 2")).status).toBe(200);
    expect((await callProfile(userA.token, "Alice 3")).status).toBe(429);

    expect((await callProfile(userB.token, "Bob 1")).status).toBe(200);
  });

  it("enforces agentLimiter across POST /api/conversations and DELETE /api/conversations/:id", async () => {
    const userA = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    const createA = await fetch(`${api.url}/api/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ title: "c1" }),
    });
    expect(createA.status).toBe(201);
    const { conversation } = (await createA.json()) as { conversation: { id: string } };

    const delA = await fetch(`${api.url}/api/conversations/${conversation.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(delA.status).toBe(200);

    const overA = await fetch(`${api.url}/api/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userA.token}` },
      body: JSON.stringify({ title: "c2" }),
    });
    expect(overA.status).toBe(429);

    const createB = await fetch(`${api.url}/api/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userB.token}` },
      body: JSON.stringify({ title: "b1" }),
    });
    expect(createB.status).toBe(201);
  });

  it("keeps POST /api/orders/:id/advance disabled (403) in production unless explicitly enabled", async () => {
    process.env.TOKEN_PEPPER = "p".repeat(40);
    const user = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    process.env.NODE_ENV = "production";
    process.env.ENABLE_ORDER_SIMULATOR = "false";

    try {
      const res = await fetch(`${api.url}/api/orders/ORD-ABCDEF12/advance`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}` },
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("SIMULATOR_DISABLED");
    } finally {
      if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv.NODE_ENV;
      if (prevEnv.ENABLE_ORDER_SIMULATOR === undefined) delete process.env.ENABLE_ORDER_SIMULATOR;
      else process.env.ENABLE_ORDER_SIMULATOR = prevEnv.ENABLE_ORDER_SIMULATOR;
      if (prevEnv.TOKEN_PEPPER === undefined) delete process.env.TOKEN_PEPPER;
      else process.env.TOKEN_PEPPER = prevEnv.TOKEN_PEPPER;
    }
  });

  it("fails closed (503) on all newly protected state-changing routes and keeps bounded fallback on menu during Redis outage", async () => {
    const user = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const fakeId = "00000000-0000-0000-0000-000000000001";
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` };

    const failClosedChecks: Array<[string, RequestInit]> = [
      [`/api/cart/items/${fakeId}`, { method: "PATCH", headers, body: JSON.stringify({ quantity: 1 }) }],
      [`/api/cart/items/${fakeId}`, { method: "DELETE", headers }],
      ["/api/cart", { method: "DELETE", headers }],
      ["/api/orders/preview", { method: "POST", headers, body: JSON.stringify({}) }],
      ["/api/orders/ORD-ABCDEF12/cancel", { method: "POST", headers, body: JSON.stringify({}) }],
      ["/api/orders/ORD-ABCDEF12/advance", { method: "POST", headers, body: JSON.stringify({}) }],
      ["/api/profile", { method: "PATCH", headers, body: JSON.stringify({ name: "X" }) }],
      ["/api/conversations", { method: "POST", headers, body: JSON.stringify({ title: "x" }) }],
      [`/api/conversations/${fakeId}`, { method: "DELETE", headers }],
    ];

    for (const [path, init] of failClosedChecks) {
      const res = await fetch(`${deadApi.url}${path}`, init);
      expect(res.status, `${init.method} ${path} should fail closed`).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe("RATE_LIMIT_UNAVAILABLE");
    }

    // Read-only menu keeps bounded fallback (SEARCH_RATE_LIMIT_MAX=2 -> fallbackLimit=1).
    const m1 = await fetch(`${deadApi.url}/api/restaurants/R001/menu`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const m2 = await fetch(`${deadApi.url}/api/restaurants/R001/menu`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    expect(m1.status).toBe(200);
    expect(m2.status).toBe(429);
  });
});
