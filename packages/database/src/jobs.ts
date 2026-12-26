import type pg from "pg";
import { withTransaction } from "./db.js";

export type JobStatus = "PENDING" | "RUNNING" | "COMPLETED" | "DEAD_LETTER";

export interface BackgroundJobRow {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  priority: number;
  attempts: number;
  max_attempts: number;
  run_at: Date;
  locked_at: Date | null;
  locked_by: string | null;
  dedupe_key: string | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}

export interface EnqueueJobInput {
  type: string;
  payload?: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
  dedupeKey?: string;
  delayMs?: number;
}

export type JobHandler = (payload: Record<string, unknown>, job: BackgroundJobRow) => Promise<void>;

/**
 * Compute capped exponential backoff delay (1s, 2s, 4s, ..., max 60s).
 */
export function computeBackoffMs(attempts: number): number {
  return Math.min(60_000, 1000 * Math.pow(2, Math.max(0, attempts - 1)));
}

export class JobQueueService {
  constructor(private readonly pool: pg.Pool) {}

  async enqueue(input: EnqueueJobInput): Promise<{ id: string | null; deduplicated: boolean }> {
    const runAt = new Date(Date.now() + (input.delayMs ?? 0));
    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO background_jobs (type, payload, priority, max_attempts, dedupe_key, run_at)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('PENDING', 'RUNNING')
       DO NOTHING
       RETURNING id`,
      [
        input.type,
        JSON.stringify(input.payload ?? {}),
        input.priority ?? 0,
        input.maxAttempts ?? 3,
        input.dedupeKey ?? null,
        runAt,
      ],
    );
    if ((res.rowCount ?? 0) === 0) {
      return { id: null, deduplicated: true };
    }
    return { id: res.rows[0]!.id, deduplicated: false };
  }

  /**
   * Claim the highest-priority due job atomically using `FOR UPDATE SKIP LOCKED`
   * so multiple workers never process the same job simultaneously.
   */
  async claimNext(workerId: string): Promise<BackgroundJobRow | null> {
    return withTransaction(this.pool, async (client) => {
      const sel = await client.query<BackgroundJobRow>(
        `SELECT * FROM background_jobs
         WHERE status = 'PENDING' AND run_at <= now()
         ORDER BY priority DESC, run_at ASC, created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
      );
      const job = sel.rows[0];
      if (!job) return null;

      const upd = await client.query<BackgroundJobRow>(
        `UPDATE background_jobs
         SET status = 'RUNNING',
             attempts = attempts + 1,
             locked_at = now(),
             locked_by = $1,
             updated_at = now()
         WHERE id = $2
         RETURNING *`,
        [workerId, job.id],
      );
      return upd.rows[0]!;
    });
  }

  async processOne(
    workerId: string,
    handlers: Record<string, JobHandler>,
    timeoutMs = 15_000,
  ): Promise<{ processed: boolean; jobId?: string; status?: JobStatus }> {
    const job = await this.claimNext(workerId);
    if (!job) return { processed: false };

    const handler = handlers[job.type];
    try {
      if (!handler) {
        throw new Error(`No handler registered for job type '${job.type}'`);
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Job '${job.type}' timed out after ${timeoutMs}ms`)), timeoutMs);
        handler(job.payload, job)
          .then(() => {
            clearTimeout(timer);
            resolve();
          })
          .catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
      });

      await this.pool.query(
        `UPDATE background_jobs
         SET status = 'COMPLETED', completed_at = now(), updated_at = now(), locked_at = NULL, locked_by = NULL
         WHERE id = $1`,
        [job.id],
      );
      return { processed: true, jobId: job.id, status: "COMPLETED" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const exhausted = job.attempts >= job.max_attempts;
      if (exhausted) {
        await this.pool.query(
          `UPDATE background_jobs
           SET status = 'DEAD_LETTER', last_error = $1, updated_at = now(), locked_at = NULL, locked_by = NULL
           WHERE id = $2`,
          [msg.slice(0, 500), job.id],
        );
        return { processed: true, jobId: job.id, status: "DEAD_LETTER" };
      }

      const nextRunAt = new Date(Date.now() + computeBackoffMs(job.attempts));
      await this.pool.query(
        `UPDATE background_jobs
         SET status = 'PENDING', run_at = $1, last_error = $2, updated_at = now(), locked_at = NULL, locked_by = NULL
         WHERE id = $3`,
        [nextRunAt, msg.slice(0, 500), job.id],
      );
      return { processed: true, jobId: job.id, status: "PENDING" };
    }
  }

  /**
   * Promote pending transactional outbox events into durable background jobs atomically.
   */
  async flushOutbox(limit = 25): Promise<number> {
    return withTransaction(this.pool, async (client) => {
      const res = await client.query<{
        id: string;
        aggregate_type: string;
        aggregate_id: string;
        event_type: string;
        payload: Record<string, unknown>;
      }>(
        `SELECT id, aggregate_type, aggregate_id, event_type, payload
         FROM outbox_events
         WHERE status = 'PENDING'
         ORDER BY created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT $1`,
        [limit],
      );
      for (const ev of res.rows) {
        await client.query(
          `INSERT INTO background_jobs (type, payload, priority, dedupe_key)
           VALUES ($1, $2::jsonb, 1, $3)
           ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('PENDING', 'RUNNING')
           DO NOTHING`,
          [
            `outbox.${ev.event_type}`,
            JSON.stringify({
              outboxId: ev.id,
              aggregateType: ev.aggregate_type,
              aggregateId: ev.aggregate_id,
              ...ev.payload,
            }),
            `outbox:${ev.id}`,
          ],
        );
        await client.query(
          `UPDATE outbox_events SET status = 'PUBLISHED', published_at = now() WHERE id = $1`,
          [ev.id],
        );
      }
      return res.rowCount ?? 0;
    });
  }

  /** Scheduled cleanup job: remove expired/invalidated confirmations older than 24h. */
  async cleanupExpiredConfirmations(): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM order_confirmations
       WHERE consumed_at IS NULL
         AND (expires_at < now() - interval '24 hours' OR invalidated_at < now() - interval '24 hours')`,
    );
    return res.rowCount ?? 0;
  }

  async getStats(): Promise<Record<JobStatus, number>> {
    const res = await this.pool.query<{ status: JobStatus; count: string }>(
      `SELECT status, COUNT(*)::text AS count FROM background_jobs GROUP BY status`,
    );
    const stats: Record<JobStatus, number> = {
      PENDING: 0,
      RUNNING: 0,
      COMPLETED: 0,
      DEAD_LETTER: 0,
    };
    for (const r of res.rows) {
      stats[r.status] = Number(r.count);
    }
    return stats;
  }
}
