import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  AuthService,
  BoundedWindowStore,
  LoginAttemptTracker,
  RedisClient,
  closeSharedPool,
  getPool,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";
import { createMcpExpressApp } from "../apps/mcp-server/src/index.js";

const REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const DEAD_REDIS_URL = "redis://127.0.0.1:6398";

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

describe("API-SEC-03 — Distributed Redis Rate Limiting & Login Protection", () => {
  const prevLimits = {
    AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX,
    ORDER_RATE_LIMIT_MAX: process.env.ORDER_RATE_LIMIT_MAX,
    MCP_RATE_LIMIT_MAX: process.env.MCP_RATE_LIMIT_MAX,
    SEARCH_RATE_LIMIT_MAX: process.env.SEARCH_RATE_LIMIT_MAX,
  };

  let api1: { server: Server; url: string };
  let api2: { server: Server; url: string };
  let mcp1: { server: Server; url: string };
  let mcp2: { server: Server; url: string };
  let deadApi: { server: Server; url: string };
  let deadMcp: { server: Server; url: string };

  beforeAll(async () => {
    expect(await redis.ping()).toBe(true);
    process.env.AUTH_RATE_LIMIT_MAX = "4";
    process.env.ORDER_RATE_LIMIT_MAX = "2";
    process.env.MCP_RATE_LIMIT_MAX = "2";
    process.env.SEARCH_RATE_LIMIT_MAX = "4";

    api1 = await startServer(createApiApp(pool, undefined, { redis }));
    api2 = await startServer(createApiApp(pool, undefined, { redis }));
    mcp1 = await startServer(createMcpExpressApp(pool, undefined, { redis }));
    mcp2 = await startServer(createMcpExpressApp(pool, undefined, { redis }));
    deadApi = await startServer(createApiApp(pool, undefined, { redis: deadRedis }));
    deadMcp = await startServer(createMcpExpressApp(pool, undefined, { redis: deadRedis }));
  });

  afterAll(async () => {
    await Promise.all([
      stopServer(api1.server),
      stopServer(api2.server),
      stopServer(mcp1.server),
      stopServer(mcp2.server),
      stopServer(deadApi.server),
      stopServer(deadMcp.server),
    ]);
    for (const [k, v] of Object.entries(prevLimits)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await closeSharedPool();
  });

  it("shares rate-limit counters across two API instances and isolates buckets per user", async () => {
    const userA = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    // ORDER_RATE_LIMIT_MAX=2: hit api1 once, api2 once -> 3rd hit on api1 must return 429.
    const callOrder = (url: string, token: string) =>
      fetch(`${url}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirmation_id: "cfm_invalid_placeholder_1234" }),
      });

    expect((await callOrder(api1.url, userA.token)).status).toBe(403); // passed limiter, failed confirmation
    expect((await callOrder(api2.url, userA.token)).status).toBe(403); // passed limiter, count=2
    expect((await callOrder(api1.url, userA.token)).status).toBe(429); // shared across replicas!

    // User B MUST have an independent bucket (not blocked by User A).
    expect((await callOrder(api2.url, userB.token)).status).toBe(403);
  });

  it("shares MCP rate-limit counters across two MCP instances", async () => {
    const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    const callMcp = (url: string) =>
      fetch(`${url}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });

    expect((await callMcp(mcp1.url)).status).not.toBe(429);
    expect((await callMcp(mcp2.url)).status).not.toBe(429);
    expect((await callMcp(mcp1.url)).status).toBe(429);
  });

  it("sets TTL on Redis rate-limit counters and resets after expiration", async () => {
    const key = `rl:expire_test:${Date.now()}`;
    const first = await redis.incrementWindow(key, 1000);
    expect(first.count).toBe(1);
    const pttl = await redis.pttl(key);
    expect(pttl).toBeGreaterThan(0);
    expect(pttl).toBeLessThanOrEqual(1000);

    await new Promise((r) => setTimeout(r, 1150));
    const afterExpiry = await redis.incrementWindow(key, 1000);
    expect(afterExpiry.count).toBe(1);
    await redis.del(key);
  });

  it("shares login failures across tracker instances, resets on success, and prevents victim DoS lockout across IPs", async () => {
    const tracker1 = new LoginAttemptTracker({ redis, pairMaxAttempts: 5, ipMaxAttempts: 20, windowMs: 60_000 });
    const tracker2 = new LoginAttemptTracker({ redis, pairMaxAttempts: 5, ipMaxAttempts: 20, windowMs: 60_000 });
    const victimEmail = `victim_${Date.now()}@twiggy.local`;
    const attackerIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const victimIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;

    for (let i = 0; i < 5; i++) {
      await (i % 2 === 0 ? tracker1 : tracker2).recordFailure(victimEmail, attackerIp);
    }

    // Attacker IP is locked out for victim email across BOTH instances.
    await expect(tracker1.checkAllowed(victimEmail, attackerIp)).rejects.toMatchObject({ status: 429 });
    await expect(tracker2.checkAllowed(victimEmail, attackerIp)).rejects.toMatchObject({ status: 429 });

    // Victim logging in from their own IP is NOT locked out (DoS protection).
    await expect(tracker1.checkAllowed(victimEmail, victimIp)).resolves.toBeUndefined();

    // Successful login clears only the matching pair key.
    await tracker1.recordSuccess(victimEmail, victimIp);
    await expect(tracker1.checkAllowed(victimEmail, victimIp)).resolves.toBeUndefined();
    await expect(tracker2.checkAllowed(victimEmail, attackerIp)).rejects.toMatchObject({ status: 429 });
  });

  it("bounds local storage size against arbitrary email flooding", () => {
    const store = new BoundedWindowStore(50);
    for (let i = 0; i < 200; i++) {
      store.increment(`login:fail:pair:random-${i}:1.2.3.4`, 60_000);
    }
    expect(store.size).toBeLessThanOrEqual(50);
  });

  it("fails closed (503) on auth/cart/orders/agent/MCP and uses bounded fallback only on search during Redis outage", async () => {
    const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });

    // Login MUST fail closed with 503.
    const authRes = await fetch(`${deadApi.url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody@twiggy.local", password: "Password123!" }),
    });
    expect(authRes.status).toBe(503);
    expect(((await authRes.json()) as { error: string }).error).toBe("RATE_LIMIT_UNAVAILABLE");

    // Cart mutation MUST fail closed with 503.
    const cartRes = await fetch(`${deadApi.url}/api/cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: "D0007", quantity: 1 }),
    });
    expect(cartRes.status).toBe(503);
    expect(((await cartRes.json()) as { error: string }).error).toBe("RATE_LIMIT_UNAVAILABLE");

    // Order placement MUST fail closed with 503.
    const orderRes = await fetch(`${deadApi.url}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_id: "cfm_invalid_placeholder_1234" }),
    });
    expect(orderRes.status).toBe(503);
    expect(((await orderRes.json()) as { error: string }).error).toBe("RATE_LIMIT_UNAVAILABLE");

    // Agent execution MUST fail closed with 503 (create conversation on healthy api1 first).
    const convCreate = await fetch(`${api1.url}/api/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: "outage test" }),
    });
    expect(convCreate.status).toBe(201);
    const { conversation } = (await convCreate.json()) as { conversation: { id: string } };
    const agentRes = await fetch(`${deadApi.url}/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ content: "Find spicy veg food" }),
    });
    expect(agentRes.status).toBe(503);
    expect(((await agentRes.json()) as { error: string }).error).toBe("RATE_LIMIT_UNAVAILABLE");

    // MCP POST /mcp MUST fail closed with 503 and NOT execute any tool.
    const callDeadMcp = () =>
      fetch(`${deadMcp.url}/mcp`, {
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
          params: { name: "add_to_cart", arguments: { dish_id: "D0007", quantity: 1 } },
        }),
      });
    const mcpRes = await callDeadMcp();
    expect(mcpRes.status).toBe(503);
    const mcpBody = (await mcpRes.json()) as { error: string };
    expect(mcpBody.error).toBe("RATE_LIMIT_UNAVAILABLE");

    // Verify no item was added to cart by the blocked MCP call.
    const cartCheck = await fetch(`${deadApi.url}/api/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(cartCheck.status).toBe(200);
    expect(((await cartCheck.json()) as { item_count: number }).item_count).toBe(0);

    // Read-only restaurant search (max=4, fallback cap=2) keeps bounded fallback.
    const s1 = await fetch(`${deadApi.url}/api/restaurants?city=Bengaluru`);
    const s2 = await fetch(`${deadApi.url}/api/restaurants?city=Bengaluru`);
    const s3 = await fetch(`${deadApi.url}/api/restaurants?city=Bengaluru`);
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s3.status).toBe(429);
  });

  it("fails closed (503) on Redis AUTH failure and recovers when Redis becomes available", async () => {
    const authUrl = new URL(process.env.REDIS_AUTH_URL ?? "redis://:s3cr3t_test_pass@127.0.0.1:6389");
    authUrl.password = "wrong_password_for_limiter";
    const badAuthRedis = new RedisClient({
      url: authUrl.toString(),
      timeoutMs: 1000,
    });
    const badAuthApi = await startServer(createApiApp(pool, undefined, { redis: badAuthRedis }));
    const badAuthMcp = await startServer(createMcpExpressApp(pool, undefined, { redis: badAuthRedis }));
    try {
      const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
      const cartRes = await fetch(`${badAuthApi.url}/api/cart/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dish_id: "D0007", quantity: 1 }),
      });
      expect(cartRes.status).toBe(503);
      expect(((await cartRes.json()) as { error: string }).error).toBe("RATE_LIMIT_UNAVAILABLE");

      const mcpRes = await fetch(`${badAuthMcp.url}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(mcpRes.status).toBe(503);
    } finally {
      await stopServer(badAuthApi.server);
      await stopServer(badAuthMcp.server);
    }

    // Recovery check: a temporary toggleable RESP2 server simulates Redis outage -> recovery on the same port.
    const { createServer } = await import("node:net");
    let healthy = false;
    let counter = 0;
    const toggleServer = createServer((socket) => {
      socket.on("error", () => socket.destroy());
      socket.on("data", (buf) => {
        if (!healthy) {
          socket.write("-ERR temporarily unavailable\r\n");
          return;
        }
        const cmd = buf.toString("utf8").toUpperCase();
        if (cmd.includes("INCR")) {
          counter += 1;
          socket.write(`:${counter}\r\n`);
        } else if (cmd.includes("PEXPIRE")) {
          socket.write(":1\r\n");
        } else if (cmd.includes("PTTL")) {
          socket.write(":60000\r\n");
        } else {
          socket.write("+OK\r\n");
        }
      });
    });
    await new Promise<void>((resolve) => toggleServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = toggleServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const flakyRedis = new RedisClient({ url: `redis://127.0.0.1:${port}`, timeoutMs: 1000 });
    const flakyApi = await startServer(createApiApp(pool, undefined, { redis: flakyRedis }));
    try {
      const { token } = await authSvc.createEvalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
      const callCart = () =>
        fetch(`${flakyApi.url}/api/cart/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ dish_id: "D0007", quantity: 1 }),
        });

      // Outage phase -> 503 fail closed
      expect((await callCart()).status).toBe(503);

      // Recovery phase -> succeeds immediately once Redis responds again
      healthy = true;
      expect((await callCart()).status).toBe(201);
    } finally {
      await stopServer(flakyApi.server);
      await new Promise<void>((resolve) => toggleServer.close(() => resolve()));
    }
  });
});
