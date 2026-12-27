import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type pg from "pg";
import {
  AuthService,
  CacheService,
  CartService,
  MemoryCacheAdapter,
  OrderPreviewService,
  OrderService,
  OrderSimulator,
  OrderTrackingService,
  closeSharedPool,
  getPool,
  getPoolConfig,
  getTokenPepper,
  runMigrations,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";
import { createMcpExpressApp } from "../apps/mcp-server/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);
const cartSvc = new CartService(pool);
const previewSvc = new OrderPreviewService(pool);
const orderSvc = new OrderService(pool);

let apiServer: Server;
let apiUrl: string;
let mcpServer: Server;
let mcpUrl: string;

beforeAll(async () => {
  await runMigrations(pool);

  const apiApp = createApiApp(pool);
  await new Promise<void>((resolve) => {
    apiServer = apiApp.listen(0, () => resolve());
  });
  const apiAddr = apiServer.address();
  apiUrl = `http://127.0.0.1:${typeof apiAddr === "object" && apiAddr ? apiAddr.port : 0}`;

  const mcpApp = createMcpExpressApp(pool);
  await new Promise<void>((resolve) => {
    mcpServer = mcpApp.listen(0, () => resolve());
  });
  const mcpAddr = mcpServer.address();
  mcpUrl = `http://127.0.0.1:${typeof mcpAddr === "object" && mcpAddr ? mcpAddr.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => apiServer.close(() => resolve()));
  await new Promise<void>((resolve) => mcpServer.close(() => resolve()));
  await closeSharedPool();
});

describe("PART 2 & PART 3 — Security, Performance, Migrations & Cache", () => {
  it("SEC-01: getTokenPepper fails fast in production when missing or placeholder", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevPepper = process.env.TOKEN_PEPPER;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.TOKEN_PEPPER;
      expect(() => getTokenPepper()).toThrow(/TOKEN_PEPPER/);

      process.env.TOKEN_PEPPER = "replace-with-a-long-random-string";
      expect(() => getTokenPepper()).toThrow(/TOKEN_PEPPER/);

      process.env.TOKEN_PEPPER = "too-short";
      expect(() => getTokenPepper()).toThrow(/TOKEN_PEPPER/);

      const strong = "a".repeat(40);
      process.env.TOKEN_PEPPER = strong;
      expect(getTokenPepper()).toBe(strong);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevPepper === undefined) delete process.env.TOKEN_PEPPER;
      else process.env.TOKEN_PEPPER = prevPepper;
    }
  });

  it("PERF-02: getPoolConfig configures explicit bounds and timeouts", () => {
    const cfg = getPoolConfig("postgresql://example");
    expect(cfg.max).toBeGreaterThan(0);
    expect(cfg.idleTimeoutMillis).toBeGreaterThan(0);
    expect(cfg.connectionTimeoutMillis).toBeGreaterThan(0);
    expect(cfg.statement_timeout).toBeGreaterThan(0);
  });

  it("DB-01: runMigrations skips already-applied migrations on subsequent runs", async () => {
    const secondRun = await runMigrations(pool);
    expect(secondRun).toEqual([]);
  });

  it("PERF-01: listOrders eliminates N+1 queries (uses exactly 3 SQL queries for multiple orders)", async () => {
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    const user = await authSvc.authenticateToken(token);

    // Create 3 orders for this user (uses D0011 to avoid colliding with TEST 9's temporary D0007 toggle)
    for (let i = 0; i < 3; i++) {
      await cartSvc.addItem(user, { dish_id: "D0011", quantity: 1, replace_cart: true });
      const prev = await previewSvc.previewOrder(user);
      await orderSvc.placeOrder(user, { confirmation_id: prev.confirmation_id, confirm_high_value: false });
    }

    let queryCount = 0;
    const countingPool = {
      query: (...args: Parameters<pg.Pool["query"]>) => {
        queryCount++;
        return (pool.query as (...a: Parameters<pg.Pool["query"]>) => ReturnType<pg.Pool["query"]>)(...args);
      },
    } as unknown as pg.Pool;

    const tracking = new OrderTrackingService(countingPool);
    const orders = await tracking.listOrders(user.id);
    expect(orders).toHaveLength(3);
    expect(queryCount).toBe(3); // 1 orders + 1 batched order_items + 1 batched order_status_history
    for (const o of orders) {
      expect(o.items).toHaveLength(1);
      expect(o.history.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("SCAL-01: OrderSimulator acquires and releases PostgreSQL advisory lock cleanly", async () => {
    const sim = new OrderSimulator(pool);
    const count = await sim.tickOnce();
    expect(count).toBeGreaterThanOrEqual(0);
    // Lock must be released after tickOnce returns
    const checkLock = await pool.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(74291001) AS locked`,
    );
    expect(checkLock.rows[0]?.locked).toBe(true);
    await pool.query(`SELECT pg_advisory_unlock(74291001)`);
  });

  it("CacheService supports cache-aside, stampede coalescing, max size guard, and version invalidation", async () => {
    const cache = new CacheService(new MemoryCacheAdapter(50), "memory", 128);
    let loaderCalls = 0;
    const loader = async () => {
      loaderCalls++;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true, id: "R001" };
    };

    // 5 concurrent callers must coalesce into 1 loader call (stampede protection)
    const results = await Promise.all(
      Array.from({ length: 5 }, () => cache.getOrSet("restaurant", "R001", loader, 60)),
    );
    expect(results).toHaveLength(5);
    expect(loaderCalls).toBe(1);

    // Subsequent read is a cache hit
    await cache.getOrSet("restaurant", "R001", loader, 60);
    expect(loaderCalls).toBe(1);

    // Namespace version bump invalidates stale entries immediately
    cache.invalidateNamespace("restaurant");
    await cache.getOrSet("restaurant", "R001", loader, 60);
    expect(loaderCalls).toBe(2);

    // Oversized entry is returned safely but skipped from cache storage
    await cache.getOrSet("catalogue", "huge", async () => ({ payload: "x".repeat(500) }), 60);
    const metrics = cache.getMetrics();
    expect(metrics.hits).toBe(1);
    expect(metrics.coalesced).toBe(4);
    expect(metrics.skippedOversize).toBe(1);
  });

  it("SEC-02: MCP server sets helmet security headers on /health and /mcp", async () => {
    const res = await fetch(`${mcpUrl}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBeTruthy();
  });

  it("SEC-03 & PERF-03: API blocks simulator endpoint in production, sets image Cache-Control, and exposes /api/metrics", async () => {
    const prevMetricsToken = process.env.INTERNAL_METRICS_TOKEN;
    const metricsToken = "m".repeat(40);
    process.env.INTERNAL_METRICS_TOKEN = metricsToken;

    const imgRes = await fetch(`${apiUrl}/images/biryani.jpg`);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("cache-control")).toContain("max-age=3600");

    const metricsRes = await fetch(`${apiUrl}/api/metrics`, {
      headers: { Authorization: `Bearer ${metricsToken}` },
    });
    expect(metricsRes.status).toBe(200);
    const metricsBody = (await metricsRes.json()) as {
      dbPool: { maxConfigured: number };
      cache: { backend: string };
    };
    expect(metricsBody.dbPool.maxConfigured).toBeGreaterThan(0);
    expect(metricsBody.cache.backend).toBe("memory");
    if (prevMetricsToken === undefined) delete process.env.INTERNAL_METRICS_TOKEN;
    else process.env.INTERNAL_METRICS_TOKEN = prevMetricsToken;

    const prevEnv = process.env.NODE_ENV;
    const prevSim = process.env.ENABLE_ORDER_SIMULATOR;
    const prevPepper = process.env.TOKEN_PEPPER;
    try {
      const strongPepper = "p".repeat(40);
      process.env.TOKEN_PEPPER = strongPepper;
      const prodTokenRes = await authSvc.createEvalToken({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });
      process.env.NODE_ENV = "production";
      process.env.ENABLE_ORDER_SIMULATOR = "false";
      const simRes = await fetch(`${apiUrl}/api/orders/ORD-FAKE/advance`, {
        method: "POST",
        headers: { Authorization: `Bearer ${prodTokenRes.token}` },
      });
      expect(simRes.status).toBe(403);
      const body = (await simRes.json()) as { error: string };
      expect(body.error).toBe("SIMULATOR_DISABLED");
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevSim === undefined) delete process.env.ENABLE_ORDER_SIMULATOR;
      else process.env.ENABLE_ORDER_SIMULATOR = prevSim;
      if (prevPepper === undefined) delete process.env.TOKEN_PEPPER;
      else process.env.TOKEN_PEPPER = prevPepper;
    }
  });
});
