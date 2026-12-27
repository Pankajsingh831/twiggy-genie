# Final Release Audit — Twiggy + Genie `v0.5.0-rc.1`

**Audit Date:** 2026-12-26  
**Release Candidate:** `0.5.0-rc.1` (requires explicit human approval before publishing to production)  
**Allowed Statuses:** `VERIFIED` | `PARTIALLY VERIFIED` | `PENDING EXTERNAL INFRASTRUCTURE` | `FAILED` | `NOT APPLICABLE`

## Release Gate Matrix

| Gate Criterion | Status | Evidence | Command Executed | Remaining Issue / Production Impact |
| --- | --- | --- | --- | --- |
| **Static lint, typecheck, build** | `VERIFIED` | 0 ESLint errors, 0 TS errors, clean `tsc -p tsconfig.build.json` | `npm.cmd run lint`, `typecheck`, `build` | None |
| **Unit, integration, MCP, security, concurrency & matrix tests** | `VERIFIED` | **12/12 test files, 60/60 tests PASS** (including live Redis 2-instance test) | `npm.cmd test`, `npx.cmd vitest run tests/redis.multiinstance.test.ts` | None |
| **Deterministic AI agent evaluation** | `VERIFIED` | **43/43 PASS (100%)**, 0 constraint violations | `$env:EVAL_PROVIDER='deterministic'; npm.cmd run eval` | Live Gemini eval run separately when `EVAL_PROVIDER` unset |
| **Real Redis 7.4 multi-instance cache & invalidation** | `VERIFIED` | `redis:7.4-alpine` live container: Replica 2 cache hit (0 extra loads), Replica 1 invalidation propagated to Replica 2, shared `INCR`/`PEXPIRE` rate-limit counter `1→2→3`, graceful disconnect fallback | `npx.cmd vitest run tests/redis.multiinstance.test.ts` | Wire `RedisClient` into production Express API rate limiter when running ≥2 replicas |
| **Security: `GHSA-mrhx-c7xc-m3w5` (`zod`) & `GHSA-w5hq-g745-h8pq` (`uuid`)** | `VERIFIED` | **Historical advisories resolved (2026-12-27):** upgraded to `zod@4.6.7`, `@google/genai@3.12.0` (no longer depends on `zod`), `gaxios@7.3.1` (`uuid` removed), `vitest@5.1.2`, and `vite@8.4.6`. `@modelcontextprotocol/sdk@1.32.3` declares `peerDependencies.zod: "^3.25 \|\| ^4.0"`. | `npm.cmd audit`, `npm.cmd audit --omit=dev` | **0 vulnerabilities.** Run a live Gemini smoke test when `GEMINI_API_KEY` is configured (`@google/genai` jumped 3 major versions). |
| **Security: XSS, SQLi, secrets, headers, CORS, lockout** | `VERIFIED` | 0 `innerHTML`/`eval`/secrets in `apps/web/public/`; `CSP`/`HSTS`/`Referrer-Policy`/`Permissions-Policy`; brute-force `429` lockout; SQLi neutralized; `413` on >1 MB; `SEC-01` prod `TOKEN_PEPPER` fail-fast | `tests/part4.security.test.ts`, `tests/part14.matrix.test.ts` | Manual `GEMINI_API_KEY` rotation if ever exposed |
| **Production Docker image build** | `VERIFIED` | `twiggy-genie:0.5.0-rc.1` built cleanly (`exit 0`), confirmed `uid=1000(node)` (non-root) and **no `/app/.env`** inside image | `docker build -t twiggy-genie:0.5.0-rc.1 .`, `docker run ... id` | **CRITICAL FINDING `EXP-01`:** bare `node dist/apps/api/src/index.js` fails with `ERR_MODULE_NOT_FOUND` because workspace `package.json` `"exports"` points to `./src/index.ts`. Fixed `isMain` regex (`\.[tj]s$`), **must switch workspace exports to compiled JS or run via `tsx` in `Dockerfile` before prod container rollout.** |
| **Playwright browser E2E & screenshots** | `PARTIALLY VERIFIED` | Reusable script [scripts/playwright_e2e.py](../scripts/playwright_e2e.py) created and API passed `/ready`; Chromium headless browser binary not installed locally | `python scripts/playwright_e2e.py` | Run `playwright install chromium` then `python scripts/playwright_e2e.py` to capture the 6 screenshots |
| **Disaster recovery (PostgreSQL backup & restore)** | `VERIFIED` | Live `pg_dump` → clean `twiggy_dr_verify` → `pg_restore` → exact match (`120` restaurants, `3,000` dishes, `40` intents); temp DB & dump cleaned | `docker compose exec postgres pg_dump/pg_restore` | RPO ≤ 1h / RTO ≤ 30m targets require scheduled off-host backups in prod |
| **Local HTTP load benchmark** | `VERIFIED` | Menu p95 `65.63 ms`, Metrics p95 `69.63 ms`, Search p95 `292.99 ms`, `0%` errors | `npx.cmd tsx scripts/benchmark.ts` | Full `k6` multi-replica spike test not installed locally |
| **k6 multi-instance spike load test** | `PENDING EXTERNAL INFRASTRUCTURE` | `k6` CLI not installed on this machine | `Get-Command k6` | Run in CI/staging with 2+ API replicas and Redis |
| **Staging deployment & automated rollback drill** | `PENDING EXTERNAL INFRASTRUCTURE` | No cloud/staging credentials available in local environment | Not executed | Run CI workflow, deploy to staging, test forced-unhealthy rollback |

## Blockers Preventing Immediate Public Launch

1. **`EXP-01` (Fix before Docker prod deploy):** Workspace `package.json` `"exports"` currently points to `./src/index.ts`, causing bare `node dist/apps/api/src/index.js` to fail (`ERR_MODULE_NOT_FOUND`). Either switch runtime `exports` to compiled `./dist/.../index.js` or keep `tsx` in the Docker runtime image.
2. **External staging & cloud setup:** Provision managed PostgreSQL 16 + Redis 7, inject strong `TOKEN_PEPPER` (≥32 chars) and `ALLOWED_ORIGINS`, run `k6` multi-replica tests, and perform a live staging rollback drill.
3. **Browser binary for Playwright E2E:** Run `playwright install chromium && python scripts/playwright_e2e.py`.
4. **Dependency advisories (resolved 2026-12-27):** Historical `GHSA-mrhx-c7xc-m3w5` (`zod@3.25.76`) and `GHSA-w5hq-g745-h8pq` (`uuid@9.0.1`) findings are resolved (`zod@4.6.7`, `@google/genai@3.12.0`, `gaxios@7.3.1`, `vitest@5.1.2`, `vite@8.4.6`; `0 vulnerabilities`). Run a live Gemini smoke test on `@google/genai@3.12.0`.
