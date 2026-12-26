# Performance Audit — Twiggy + Genie

**Audit Date:** 2026-12-26

## Findings

### `PERF-01` — N+1 Queries in `OrderTrackingService.listOrders()`
- **Affected file:** `packages/database/src/commerce.ts`
- **Function:** `OrderTrackingService.listOrders(userId)`
- **Category:** Confirmed defect
- **Severity:** **High**
- **Problem:** Fetches up to 50 orders with 1 query, then loops sequentially calling `hydrateOrderView()`, issuing 2 extra queries per order (`SELECT * FROM order_items` and `SELECT * FROM order_status_history`) — up to **101 sequential round-trips** per `GET /api/orders`.
- **Impact:** High p95 latency and DB pool contention under concurrent load.
- **Recommended solution:** Batch-load items and history using `WHERE order_id = ANY($1::text[])`, group in memory by `order_id` (`Map`), reducing **101 queries → 3 queries** regardless of order count.
- **Status:** Open
- **Test required:** Integration test verifying multi-order listing returns identical items/history sorted chronologically.

### `PERF-02` — Unbounded / Untuned `pg.Pool` Defaults
- **Affected file:** `packages/database/src/db.ts`
- **Function:** `getPool()`
- **Category:** Architectural improvement
- **Severity:** **Medium**
- **Problem:** `new Pool({ connectionString })` leaves `max`, `idleTimeoutMillis`, `connectionTimeoutMillis`, and `statement_timeout` unset.
- **Impact:** Slow or hung queries can hold pool connections indefinitely; horizontal replicas may exhaust PostgreSQL `max_connections`.
- **Recommended solution:** Configure via env vars (`PG_POOL_MAX=15`, `PG_IDLE_TIMEOUT_MS=30000`, `PG_CONNECT_TIMEOUT_MS=5000`, `PG_STATEMENT_TIMEOUT_MS=10000`).
- **Status:** Open
- **Test required:** Pool config unit test & live health/readiness check.

### `PERF-03` — Missing Cache Headers on Static Web Assets
- **Affected file:** `apps/api/src/app.ts`
- **Component:** `express.static(webPublic)`
- **Category:** Architectural improvement
- **Severity:** **Low**
- **Problem:** Local food photography (`80–243 KB` each, ~1.2 MB total) is served with default Express cache headers.
- **Impact:** Repeat page loads unnecessarily revalidate static images.
- **Recommended solution:** Set `maxAge: "1h"` on `/images` and `no-cache` on `index.html` so updates propagate immediately while photos load instantaneously from browser cache.
- **Status:** Open
- **Test required:** HTTP response header check for `/images/biryani.jpg` and `/`.

### `DB-01` — `runMigrations()` Re-executes Already-Applied Files
- **Affected file:** `packages/database/src/db.ts`
- **Function:** `runMigrations()`
- **Category:** Confirmed defect
- **Severity:** **Medium**
- **Problem:** Runs every `.sql` file in `migrations/` on every invocation rather than checking `schema_migrations` first to skip already-applied versions.
- **Impact:** Prevents adding non-idempotent future migrations cleanly and adds unnecessary startup work.
- **Recommended solution:** Ensure `schema_migrations` table exists, query applied versions into a `Set`, and execute only unapplied migration files inside a transaction.
- **Status:** Open
- **Test required:** Run `runMigrations()` twice and verify second run returns `[]` (0 newly applied).
