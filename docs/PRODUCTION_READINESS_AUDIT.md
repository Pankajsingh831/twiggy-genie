# Production Readiness Audit — Twiggy + Genie

**Audit Date:** 2026-12-26  
**Repository Version:** `0.3.0`  
**Method:** Direct source-code inspection across `apps/`, `packages/`, `scripts/`, `tests/`, `docker-compose.yml`, and `npm audit --omit=dev`. Zero unverified assumptions.

## 1. Current Verified Baseline

- `npm.cmd run lint`: PASS (0 errors, 0 warnings)
- `npm.cmd run typecheck`: PASS (0 errors)
- `npm.cmd run build`: PASS (0 errors)
- `npm.cmd test`: PASS (6/6 files, 35/35 tests)
- `npm.cmd run eval` (`deterministic`): PASS (43/43 = 100%, 0 constraint violations)
- `apps/web/public/` XSS/secret scan: PASS (0 hits for `innerHTML`, `outerHTML`, `document.write`, `eval(`, or secrets)

## 2. Finding Classification Summary

| Category | IDs | Count |
| --- | --- | ---: |
| **Confirmed Defects** | `SEC-01`, `SEC-02`, `SEC-03`, `PERF-01`, `DB-01`, `SCAL-01` | 6 |
| **Potential Vulnerabilities / Hardening** | `SEC-04`, `SEC-05`, `DEP-01`, `DEP-02` | 4 |
| **Architectural Improvements** | `PERF-02`, `PERF-03`, `SCAL-02`, `SCAL-03`, `FE-01`, `OPS-01` | 6 |
| **Future Enhancements** | `AI-01`, `FE-02`, `OPS-02` | 3 |

## 3. Master Finding Register

| Finding ID | Category | Affected File | Function / Component | Problem | Severity | Status | Test Required |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `SEC-01` | Confirmed Defect | `packages/database/src/db.ts` | `getTokenPepper()` | Falls back to hardcoded `"dev-insecure-pepper-change-in-production"` even when `NODE_ENV=production` | **Critical** | Open | Unit test verifying startup throw in production when missing/placeholder |
| `SEC-02` | Confirmed Defect | `apps/mcp-server/src/server.ts` | `createMcpExpressApp()` | Missing `helmet` security headers and rate limiting on `/mcp` | **High** | Open | MCP HTTP header + rate-limit test |
| `SEC-03` | Confirmed Defect | `apps/api/src/app.ts` | `POST /api/orders/:id/advance` | Any authenticated user can self-advance their own order status (`PLACED → DELIVERED`) even in production | **High** | Open | Integration test verifying 403/404 when simulator route is disabled in production |
| `SEC-04` | Potential Vulnerability | `package-lock.json` | `uuid <11.1.1` (via `gaxios`) | GHSA-w5hq-g745-h8pq moderate bounds-check advisory | **Medium** | Open | `npm audit --omit=dev` |
| `SEC-05` | Potential Vulnerability | `package-lock.json` | `zod <4.6.6` | GHSA-mrhx-c7xc-m3w5 high memory-exhaustion advisory; breaking v4 upgrade blocked by MCP SDK v1 | **High** | Mitigated | Input size limit (`1mb`) + `.max()` schema checks |
| `PERF-01` | Confirmed Defect | `packages/database/src/commerce.ts` | `OrderTrackingService.listOrders()` | N+1 query pattern: calls `hydrateOrderView()` per order (`1 + 2N` queries for up to 50 orders) | **High** | Open | Query-count assertion / integration test |
| `PERF-02` | Architectural | `packages/database/src/db.ts` | `getPool()` | Uses default `pg.Pool` without explicit `max`, `idleTimeoutMillis`, `connectionTimeoutMillis`, or `statement_timeout` | **Medium** | Open | Config unit test + load smoke test |
| `PERF-03` | Architectural | `apps/api/src/app.ts` | `express.static(webPublic)` | Static images/CSS/JS lack explicit `Cache-Control` / `ETag` policy | **Low** | Open | HTTP header test |
| `DB-01` | Confirmed Defect | `packages/database/src/db.ts` | `runMigrations()` | Re-executes every `.sql` file on every call instead of skipping versions already recorded in `schema_migrations` | **Medium** | Open | Idempotent migration skip test |
| `SCAL-01` | Confirmed Defect | `packages/database/src/commerce.ts` | `OrderSimulator.tickOnce()` | In-process `setInterval` runs on every API replica with no leader election / advisory lock | **High** | Open | Concurrent tick test with `pg_try_advisory_lock` |
| `SCAL-02` | Architectural | `apps/api/src/app.ts` | `authLimiter`, `agentLimiter` | In-memory `express-rate-limit` store is per-process, not shared across replicas | **Medium** | Open | Documented Redis-backed adapter / edge rate-limit strategy |
| `SCAL-03` | Architectural | `packages/database/src/catalogue.ts` | `RestaurantSearchService.search()` | Filters/paginates matched dishes in JS memory; fine for 3,000 rows, needs SQL pushdown/caching for large catalogues | **Medium** | Open | Benchmark & SQL pagination plan |
| `FE-01` | Architectural | `apps/web/public/app.js` | `deleteConversation`, `btn-clear-cart` | Destructive actions execute immediately without optional inline confirmation | **Low** | Open | Manual / E2E UX test |
| `AI-01` | Future Enhancement | `packages/agent/src/runtime.ts` | `runDeterministic()` | Parses one dish ID per message; multi-dish single-message (`"add D0011 and D0007"`) not yet implemented | **Low** | Open | Agent regression test |
| `OPS-01` | Architectural | Repository root | Containerization | No production multi-stage `Dockerfile`, healthcheck-wired compose service, or rollback script yet | **High** | Open | Docker build + smoke test |
| `OPS-02` | Future Enhancement | `.github/workflows/ci.yml` | CI/CD pipeline | Runs lint/typecheck/test/build without Postgres service or container build/deploy stages | **Medium** | Open | CI workflow validation |

## 4. Detailed Cross-References

- Security details: [SECURITY_AUDIT.md](./SECURITY_AUDIT.md)
- Performance details: [PERFORMANCE_AUDIT.md](./PERFORMANCE_AUDIT.md)
- Frontend details: [FRONTEND_AUDIT.md](./FRONTEND_AUDIT.md)
- Scalability details: [SCALABILITY_AUDIT.md](./SCALABILITY_AUDIT.md)
- Execution order: [REMEDIATION_PLAN.md](./REMEDIATION_PLAN.md)
