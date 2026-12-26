# Remediation Plan — Twiggy + Genie

**Date:** 2026-12-26  
**Source:** [PRODUCTION_READINESS_AUDIT.md](./PRODUCTION_READINESS_AUDIT.md)

## Phase 1 — Critical & High Security Fixes
1. **`SEC-01` (`db.ts`):** Fail fast in `getTokenPepper()` when `NODE_ENV === "production"` and `TOKEN_PEPPER` is missing/placeholder/`<32` chars.
2. **`SEC-02` (`apps/mcp-server/src/server.ts`):** Add `helmet()` headers and `express-rate-limit` to `/mcp`.
3. **`SEC-03` (`apps/api/src/app.ts`):** Gate `POST /api/orders/:id/advance` so it is disabled in production unless `ENABLE_ORDER_SIMULATOR === "true"`.
4. **`SEC-04` (`package-lock.json`):** Run non-breaking `npm audit fix` for `uuid <11.1.1`.

## Phase 2 — Performance & Horizontal Scalability
5. **`PERF-01` (`commerce.ts`):** Eliminate N+1 queries in `OrderTrackingService.listOrders()` by batching `order_items` and `order_status_history` with `ANY($1::text[])`.
6. **`DB-01` (`db.ts`):** Update `runMigrations()` to skip already-applied versions tracked in `schema_migrations`.
7. **`PERF-02` (`db.ts`):** Add env-configurable `pg.Pool` bounds (`max`, `idleTimeoutMillis`, `connectionTimeoutMillis`, `statement_timeout`).
8. **`SCAL-01` (`commerce.ts`):** Guard `OrderSimulator.tickOnce()` with PostgreSQL advisory lock (`pg_try_advisory_lock`).
9. **`PERF-03` (`apps/api/src/app.ts`):** Add explicit `Cache-Control` headers for `/images/*` and `index.html`.

## Phase 3 — Production Containerization & Deployment Automation
10. **`OPS-01`:** Add multi-stage non-root `Dockerfile`, `docker-compose.prod.yml`, `.dockerignore`, and `scripts/rollback.md` / deployment guide updates.
11. **`OPS-02`:** Document Redis/edge rate limiting (`SCAL-02`) and SQL search pushdown threshold (`SCAL-03`).

## Phase 4 — Verification & Sign-Off
12. Add automated tests for `SEC-01`, `SEC-02`, `SEC-03`, `PERF-01`, `DB-01`, and `SCAL-01`.
13. Run `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test`, and `npm.cmd run eval` (`deterministic`).
14. Update `CHANGELOG.md`, `PROJECT_STATUS.md`, and mark fixed findings only after passing test evidence.
