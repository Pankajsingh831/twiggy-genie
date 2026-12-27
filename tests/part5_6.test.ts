import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AuthService,
  CartService,
  JobQueueService,
  OrderPreviewService,
  OrderService,
  closeSharedPool,
  computeBackoffMs,
  getPool,
  runMigrations,
} from "../packages/database/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);
const cartSvc = new CartService(pool);
const previewSvc = new OrderPreviewService(pool);
const orderSvc = new OrderService(pool);
const jobSvc = new JobQueueService(pool);

beforeAll(async () => {
  await runMigrations(pool);
});

afterAll(async () => {
  await closeSharedPool();
});

describe("PART 5 & PART 6 — Concurrency, Transactional Outbox & Job Queue", () => {
  it("PART 5: two simultaneous placeOrder calls with same confirmation create exactly ONE order", async () => {
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    const user = await authSvc.authenticateToken(token);

    await cartSvc.addItem(user, { dish_id: "D0007", quantity: 1, replace_cart: true });
    const preview = await previewSvc.previewOrder(user);

    const results = await Promise.allSettled([
      orderSvc.placeOrder(user, { confirmation_id: preview.confirmation_id, confirm_high_value: false }),
      orderSvc.placeOrder(user, { confirmation_id: preview.confirmation_id, confirm_high_value: false }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "CONFIRMATION_ALREADY_USED",
    });

    const placedOrderId = (fulfilled[0] as PromiseFulfilledResult<{ order: { id: string } }>).value.order.id;

    // Transactional outbox event must exist for the placed order
    const outboxRes = await pool.query<{ event_type: string; status: string }>(
      `SELECT event_type, status FROM outbox_events WHERE aggregate_id = $1`,
      [placedOrderId],
    );
    expect(outboxRes.rowCount).toBe(1);
    expect(outboxRes.rows[0]!.event_type).toBe("order.placed");
  });

  it("PART 6: computes capped exponential backoff correctly", () => {
    expect(computeBackoffMs(1)).toBe(1000);
    expect(computeBackoffMs(2)).toBe(2000);
    expect(computeBackoffMs(3)).toBe(4000);
    expect(computeBackoffMs(10)).toBe(60_000);
  });

  it("PART 6: enqueue deduplication, outbox flush, retry backoff, DLQ, and cleanup work end-to-end", async () => {
    const dedupe = `dedupe-${Date.now()}`;
    const first = await jobSvc.enqueue({ type: "test.noop", dedupeKey: dedupe, priority: 5 });
    const second = await jobSvc.enqueue({ type: "test.noop", dedupeKey: dedupe, priority: 5 });
    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);

    let enqFailId: string | null = null;
    try {
      // Flush outbox events into background jobs
      const flushed = await jobSvc.flushOutbox(10);
      expect(flushed).toBeGreaterThanOrEqual(0);

      // Failing job retries with backoff and enters DEAD_LETTER once maxAttempts exhausted.
      // Use a high isolated priority so parallel test suites (e.g. part14 priority 999999) cannot preempt it.
      const failType = `test.fail.${Date.now()}`;
      const enqFail = await jobSvc.enqueue({
        type: failType,
        maxAttempts: 2,
        priority: 1_000_001,
      });
      enqFailId = enqFail.id;
      expect(enqFailId).toBeTruthy();

      const failHandler = async () => {
        throw new Error("Simulated transient downstream failure");
      };

      const attempt1 = await jobSvc.processOne("worker-1", { [failType]: failHandler });
      expect(attempt1.processed).toBe(true);
      expect(attempt1.jobId).toBe(enqFailId);
      expect(attempt1.status).toBe("PENDING");

      // Force immediate retry eligibility to test DLQ transition deterministically
      await pool.query(`UPDATE background_jobs SET run_at = now() - interval '1 second' WHERE id = $1`, [enqFailId]);
      const attempt2 = await jobSvc.processOne("worker-1", { [failType]: failHandler });
      expect(attempt2.processed).toBe(true);
      expect(attempt2.jobId).toBe(enqFailId);
      expect(attempt2.status).toBe("DEAD_LETTER");

      const stats = await jobSvc.getStats();
      expect(stats.DEAD_LETTER).toBeGreaterThanOrEqual(1);

      // Cleanup expired confirmations runs cleanly
      const cleaned = await jobSvc.cleanupExpiredConfirmations();
      expect(cleaned).toBeGreaterThanOrEqual(0);
    } finally {
      // Always remove synthetic test job rows so failed assertions cannot leak state into subsequent runs.
      const idsToClean = [first.id, enqFailId].filter((id): id is string => Boolean(id));
      if (idsToClean.length > 0) {
        await pool.query(`DELETE FROM background_jobs WHERE id = ANY($1::uuid[])`, [idsToClean]);
      }
    }
  });
});
