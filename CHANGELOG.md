# Changelog

## Unreleased (Post-`0.5.0-rc.1` Audit Remediation — 2026-12-27)

- **Issue #5 — Dependency security remediation:** Resolved all 10 historical `npm audit` findings (4 production, 6 dev) without `--force` or `overrides`: upgraded `zod` (`3.25.76` → `4.6.7`), `@google/genai` (`0.14.1` → `3.12.0`, removing its `zod` dependency), `gaxios` (`6.7.1` → `7.3.1`, removing `uuid@9.0.1` / `GHSA-w5hq-g745-h8pq`), `vitest` (`2.1.9` → `5.1.2`), and `vite` (`5.4.21` → `8.4.6`). Both `npm audit` and `npm audit --omit=dev` now report `0 vulnerabilities`.
- Updated `package.json` `engines.node` to `^22.12.0 || ^24.0.0 || >=26.0.0` (and README requirements) to match `vitest@5.1.2` and `vite@8.4.6`.

## 0.5.0-rc.1 — 2026-12-26 (Final Production Readiness & Release Gate)

- Added zero-dependency RESP2 `RedisClient`, `RedisCacheAdapter`, and distributed `incrementWindow()` rate-limit helper (`packages/database/src/redis.ts`).
- Verified real **Redis 7.4** multi-instance shared cache, cross-instance invalidation, shared rate-limit counter, and disconnect fallback (`tests/redis.multiinstance.test.ts`, 2/2 PASS).
- Fixed `isMain` entrypoint check in `apps/api/src/index.ts` and `apps/mcp-server/src/index.ts` to match both `.ts` and `.js`.
- Verified real production Docker image build (`twiggy-genie:0.5.0-rc.1`, non-root `uid=1000(node)`, no `.env` inside image).
- Documented critical finding **`EXP-01`** (workspace `"exports"` pointing to `./src/index.ts` breaks bare `node dist/apps/api/src/index.js`).
- Added reusable Python Playwright E2E script (`scripts/playwright_e2e.py`) and complete [docs/FINAL_RELEASE_AUDIT.md](docs/FINAL_RELEASE_AUDIT.md) with strict honest status codes.
- *(Historical — subsequently resolved in Unreleased on 2026-12-27)* Recorded dependency versions at audit time (`zod@3.25.76`, `@modelcontextprotocol/sdk@1.32.3`, `@google/genai@0.14.1`, `uuid@9.0.1`) and temporary `GHSA-mrhx-c7xc-m3w5` mitigation.

## 0.4.0 — 2026-12-26 (Production Readiness Audit Parts 1–12)

- **Audit docs (Part 1):** `PRODUCTION_READINESS_AUDIT.md`, `SECURITY_AUDIT.md`, `PERFORMANCE_AUDIT.md`, `FRONTEND_AUDIT.md`, `SCALABILITY_AUDIT.md`, `REMEDIATION_PLAN.md`.
- **Architecture & DB (Parts 2–3):** Fail-fast `TOKEN_PEPPER` in production (`SEC-01`), tuned `pg.Pool` config & metrics (`PERF-02`), version-skipping transactional `runMigrations()` (`DB-01`), composite indexes (`002_indexes.sql`), batched `listOrders()` eliminating N+1 (`PERF-01`: 101 → 3 queries), advisory-locked `OrderSimulator` (`SCAL-01`), `CacheService` with stampede coalescing & metrics, static image `Cache-Control` (`PERF-03`), `GET /api/metrics`.
- **Security (Part 4):** MCP `helmet` + rate limiting (`SEC-02`), production gating on `POST /api/orders/:id/advance` (`SEC-03`), strict production CORS allowlist, `HSTS`/`Referrer-Policy`/`Permissions-Policy`, prototype-pollution stripping, path-param validation, 30s timeout, progressive brute-force login lockout (`429 TOO_MANY_ATTEMPTS`), audit logs.
- **Reliability & Queue (Parts 5–6):** Migration `003_jobs_outbox.sql`, `JobQueueService` (`FOR UPDATE SKIP LOCKED`, dedupe keys, capped exponential backoff, DLQ, outbox flush, expired-confirmation cleanup), atomic `order.placed` outbox event inside `placeOrder()`, concurrent race test verifying 1 order per confirmation.
- **Scaling & Frontend (Parts 7–10):** `PRODUCTION_INFRASTRUCTURE.md`, `DESIGN_SYSTEM.md`, Home Dashboard, skeleton loaders, friendly tool execution labels, visual 5-step Order Timeline, `AbortController` search cancellation, `loading="lazy"`, `prefers-reduced-motion`, `ProviderCircuitBreaker`, retryable-only error backoff, Hinglish extraction.
- **Observability & CI/CD (Parts 11–12):** `OBSERVABILITY.md`, `ALERTING_RUNBOOK.md`, `ROLLBACK_STRATEGY.md`, `DISASTER_RECOVERY.md`, multi-stage non-root `Dockerfile`, `.dockerignore`, `docker-compose.prod.yml`, PostgreSQL-backed `.github/workflows/ci.yml`.

## 0.3.0 — 2026-12-26 (UI Overhaul, Local Food Photos, Ordering Audit & Conversation Delete)

- Upgraded deterministic agent (`packages/agent/src/runtime.ts`) for direct dish IDs (`D0011`), single-item natural-language ordering (`"Meda Vada 1"` / `"Add one Medu Vada to my cart"`), typo normalization (`meda → medu`), and bare restaurant names (`"Chaat Hub 1"`).
- Added real local food photography under `apps/web/public/images/` (9 cuisine/hero `.jpg` photos + custom `twiggy-logo.svg` emblem & favicon) served under strict `'self'` CSP.
- Added **Explore Restaurants** photo-card browser and interactive menu view with real DB data, safety/allergen badges, and one-click `+ Add`.
- Collapsed right-hand **Order Summary** panel when cart is empty; enhanced active Order Summary with restaurant banner photo, dish thumbnails, and line totals.
- Expanded Genie Chat cuisine strip edge-to-edge and in-chat food photo grids to fill the assistant bubble width.
- Redesigned **Profile & Safety** with hero summary card, diet picker pills, and interactive allergen safety shield chips.
- Added user-scoped `DELETE /api/conversations/:id` (`ConversationService.deleteConversation`) with sidebar `×` and chat-header `🗑 Delete` controls + cross-user isolation test.
- Added `tests/ordering.e2e.test.ts` covering real DB/REST/MCP ordering lifecycle (TEST 1–9).

## 0.2.0 — 2026-12-25 (Audit, Hardening & Release)

- Fixed XSS vulnerabilities in `apps/web/public/app.js` by replacing dynamic `innerHTML` with `document.createElement` + `textContent`.
- Added `401` session-expiry handling and loading/disabled UI states in Genie web app.
- Repaired `packages/agent/src/runtime.ts`:
  - Removed silent fallback dish substitution when a requested dish is unavailable.
  - Added strict requested-restaurant pinning and richer Indian cuisine/dish/city/spice extraction.
  - Added Gemini timeout protection and server-side high-value flag enforcement.
- Hardened `CartService.updateItemQuantity` to revalidate restaurant open status, availability, diet, and allergens on quantity increase.
- Enabled strict self-origin Helmet CSP in `apps/api/src/app.ts`.
- Repaired `scripts/eval.ts` to score Intent #5 honestly (Scenario A: unavailable Paneer Biryani in Pune) and added Scenario B verified bulk high-value cases (`101–103`).
- Added `tests/agent.regression.test.ts` covering intent extraction, exact ₹2,000 threshold, unavailable dish honesty, bulk high-value orders, and full REST E2E flow.
- Added `docs/TECHNICAL_AUDIT.md`, `docs/IMPLEMENTATION_REPORT.md`, `docs/DEPLOYMENT.md`, `docs/ENVIRONMENT_SETUP.md`, `docs/API_REFERENCE.md`, `docs/MCP_INTEGRATION.md`, `docs/TESTING.md`.

## 0.1.0 — 2026-12-25 (Initial MVP)

- Built workspace skeleton, PostgreSQL schema/import pipeline, REST API, Streamable HTTP MCP server (`/mcp`, 8 tools), Genie agent runtime, responsive web UI, evaluation harness, and core safety/integration/MCP tests.
