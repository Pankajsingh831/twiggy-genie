import { describe, expect, it } from "vitest";
import {
  CacheService,
  RedisCacheAdapter,
  RedisClient,
} from "../packages/database/src/index.js";

const REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

describe("v0.5.0-rc.1 — Real Redis Multi-Instance Cache & Rate-Limit Verification", () => {
  it("connects to Redis 7.4, shares cache across two instances, invalidates, and shares rate limits", async () => {
    const client = new RedisClient({ url: REDIS_URL, timeoutMs: 2000 });
    const alive = await client.ping();
    expect(alive).toBe(true);

    // Two independent CacheService instances (simulating API Replica 1 & Replica 2)
    const cacheInstance1 = new CacheService(new RedisCacheAdapter(client), "redis");
    const cacheInstance2 = new CacheService(new RedisCacheAdapter(client), "redis");

    const key = `gate_${Date.now()}`;
    let loads = 0;

    // Replica 1 populates Redis cache
    const v1 = await cacheInstance1.getOrSet("restaurant", key, async () => {
      loads++;
      return { id: "R001", version: loads };
    }, 60);
    expect(v1.version).toBe(1);
    expect(loads).toBe(1);

    // Replica 2 MUST read from Redis (cache hit, NO loader call)
    const v2 = await cacheInstance2.getOrSet("restaurant", key, async () => {
      loads++;
      return { id: "R001", version: loads };
    }, 60);
    expect(v2.version).toBe(1);
    expect(loads).toBe(1);
    expect(cacheInstance2.getMetrics().hits).toBe(1);

    // Replica 1 invalidates the key -> Replica 2 sees miss and reloads fresh value
    await cacheInstance1.invalidateKey("restaurant", key);
    const v3 = await cacheInstance2.getOrSet("restaurant", key, async () => {
      loads++;
      return { id: "R001", version: loads };
    }, 60);
    expect(v3.version).toBe(2);
    expect(loads).toBe(2);

    // Shared distributed rate-limit counter across Replica 1 & Replica 2
    const rlKey = `rl:gate:${Date.now()}`;
    const r1 = await client.incrementWindow(rlKey, 10_000);
    const r2 = await client.incrementWindow(rlKey, 10_000);
    const r3 = await client.incrementWindow(rlKey, 10_000);
    expect(r1.count).toBe(1);
    expect(r2.count).toBe(2);
    expect(r3.count).toBe(3);

    // Clean up test keys
    await client.del(rlKey);
    await cacheInstance1.invalidateKey("restaurant", key);
  });

  it("fails gracefully when Redis is unreachable without throwing unhandled errors", async () => {
    const dead = new RedisClient({ url: "redis://127.0.0.1:6399", timeoutMs: 500 });
    expect(await dead.ping()).toBe(false);
    const fallbackCache = new CacheService(new RedisCacheAdapter(dead), "redis");
    const val = await fallbackCache.getOrSet("catalogue", "down_test", async () => ({ ok: true }), 30);
    expect(val.ok).toBe(true);
    expect(fallbackCache.getMetrics().errors).toBeGreaterThanOrEqual(1);
  });
});
