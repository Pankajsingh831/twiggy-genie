# Scalability Audit — Twiggy + Genie

**Audit Date:** 2026-12-26

## Findings

### `SCAL-01` — Uncoordinated `OrderSimulator` Across Multiple Replicas
- **Affected file:** `packages/database/src/commerce.ts`
- **Function:** `OrderSimulator.tickOnce()`
- **Category:** Confirmed defect
- **Severity:** **High**
- **Problem:** Every API replica runs its own `setInterval` calling `tickOnce()`. With 2+ replicas, multiple processes race to advance the same orders simultaneously.
- **Impact:** Duplicate simulator transitions or excessive lock contention in horizontal scaling.
- **Recommended solution:** Wrap `tickOnce()` in a PostgreSQL transaction-level/session advisory lock (`SELECT pg_try_advisory_lock(74291001)`), ensuring at most one replica executes each simulator tick even without external cron infrastructure.
- **Status:** Open
- **Test required:** Integration test verifying `tickOnce()` releases advisory lock cleanly in `finally`.

### `SCAL-02` — Per-Process Rate Limiter Store
- **Affected file:** `apps/api/src/app.ts`
- **Components:** `authLimiter`, `agentLimiter`
- **Category:** Architectural improvement
- **Severity:** **Medium**
- **Problem:** Default `express-rate-limit` memory store is local to each Node process. Behind a load balancer with `N` replicas, effective rate limit becomes `N × max`.
- **Impact:** Uneven throttling under horizontal scaling.
- **Recommended solution:** Document and configure edge/reverse-proxy rate limiting (Nginx/Cloudflare/API Gateway) or plug in a Redis store when scaling beyond 1 replica.
- **Status:** Open
- **Test required:** Architecture review & deployment config verification.

### `SCAL-03` — In-Memory Dish Filtering in `RestaurantSearchService.search()`
- **Affected file:** `packages/database/src/catalogue.ts`
- **Function:** `RestaurantSearchService.search()`
- **Category:** Architectural improvement
- **Severity:** **Medium**
- **Problem:** Loads all available dishes for matched restaurants into Node memory before applying diet/allergen/spice/price filters and pagination.
- **Impact:** Fast for current 120 restaurants / 3,000 dishes, but memory and latency grow linearly at 100k+ dishes.
- **Recommended solution:** Push diet, Jain, price, spice, and allergen (`NOT (allergens && $x::text[])`) filters into indexed SQL queries when dataset exceeds ~10,000 dishes.
- **Status:** Open (documented scaling threshold)
- **Test required:** Benchmark against larger synthetic dataset before scaling catalogue >10k rows.

### `OPS-01` — Missing Production `Dockerfile` & Rollback Automation
- **Affected files:** Repository root
- **Category:** Architectural improvement
- **Severity:** **High**
- **Problem:** Only `docker-compose.yml` for PostgreSQL exists; no multi-stage production `Dockerfile` for `api` and `mcp-server`, and no deployment/rollback script.
- **Impact:** Cannot reproduce containerized production deployments or perform fast rollbacks.
- **Recommended solution:** Add multi-stage `Dockerfile` (non-root user, compiled `dist/`, healthcheck), production compose overlay (`docker-compose.prod.yml`), and documented rollback procedure.
- **Status:** Open
- **Test required:** `docker build` & container healthcheck verification (when Docker daemon is available).
