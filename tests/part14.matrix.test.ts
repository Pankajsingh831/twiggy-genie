import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  AuthService,
  CartService,
  JobQueueService,
  OrderPreviewService,
  OrderService,
  RestaurantSearchService,
  closeSharedPool,
  getPool,
  runMigrations,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);
const searchSvc = new RestaurantSearchService(pool);
const cartSvc = new CartService(pool);
const previewSvc = new OrderPreviewService(pool);
const orderSvc = new OrderService(pool);
const jobSvc = new JobQueueService(pool);

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await runMigrations(pool);
  const app = createApiApp(pool);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeSharedPool();
});

describe("PART 14 — Security, Concurrency & Payload Abuse Matrix", () => {
  it("neutralizes SQL injection attempts in restaurant search cleanly", async () => {
    const res = await searchSvc.search(
      {
        city: "Bengaluru",
        query: "' OR 1=1; DROP TABLE restaurants; --",
        limit: 10,
        offset: 0,
      },
      null,
    );
    expect(res.restaurants).toHaveLength(0);

    // Table must remain completely intact
    const countRes = await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM restaurants`);
    expect(Number(countRes.rows[0]!.c)).toBe(120);
  });

  it("rejects oversized JSON request payloads (> 1 MB) with 413", async () => {
    const huge = JSON.stringify({ text: "a".repeat(1_150_000) });
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: huge,
    });
    expect(res.status).toBe(413);
  });

  it("prevents duplicate worker execution via FOR UPDATE SKIP LOCKED", async () => {
    // Isolate test with a high-priority unique job
    const jobType = `skip.lock.${Date.now()}`;
    const enq = await jobSvc.enqueue({ type: jobType, priority: 999999 });
    expect(enq.id).toBeTruthy();

    const [claimA, claimB] = await Promise.all([
      jobSvc.claimNext("worker-A"),
      jobSvc.claimNext("worker-B"),
    ]);

    const claimed = [claimA, claimB].filter((c) => c !== null && c.id === enq.id);
    expect(claimed).toHaveLength(1);

    // Cleanup synthetic jobs
    for (const c of [claimA, claimB]) {
      if (c) {
        await pool.query(`DELETE FROM background_jobs WHERE id = $1`, [c.id]);
      }
    }
  });

  it("deduplicates concurrent placeOrder calls with the same idempotency_key", async () => {
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    const user = await authSvc.authenticateToken(token);

    await cartSvc.addItem(user, { dish_id: "D0007", quantity: 1, replace_cart: true });
    const preview = await previewSvc.previewOrder(user);
    const idempKey = `concurrent-idem-${Date.now()}`;

    const results = await Promise.allSettled([
      orderSvc.placeOrder(user, {
        confirmation_id: preview.confirmation_id,
        confirm_high_value: false,
        idempotency_key: idempKey,
      }),
      orderSvc.placeOrder(user, {
        confirmation_id: preview.confirmation_id,
        confirm_high_value: false,
        idempotency_key: idempKey,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled") as Array<
      PromiseFulfilledResult<{ order: { id: string }; deduplicated: boolean }>
    >;
    // Regardless of exact serialization interleaving, at most ONE order row may exist in DB for this idempotency key.
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    const countRes = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM orders WHERE user_id = $1 AND idempotency_key = $2`,
      [user.id, idempKey],
    );
    expect(Number(countRes.rows[0]!.c)).toBe(1);
  });
});
