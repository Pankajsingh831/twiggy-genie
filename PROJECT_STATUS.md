# Twiggy + Genie — Project Status

**Overall status:** Release Candidate **`0.5.0-rc.1`** (requires explicit human approval & `EXP-01` fix before public prod launch)
**Last updated:** 2026-12-26

See [docs/FINAL_RELEASE_AUDIT.md](./docs/FINAL_RELEASE_AUDIT.md) for the complete status matrix using strict release-gate statuses.

## Verified Evidence

- `npm.cmd run lint` / `typecheck` / `build`: **PASS** (0 errors)
- `npm.cmd test` + `tests/redis.multiinstance.test.ts`: **12/12 files, 60/60 tests PASS**
- `npm.cmd run eval` (`deterministic`): **43/43 PASS (100%)**, 0 constraint violations
- Real **Redis 7.4** multi-instance cache/invalidation/rate-limit test: **PASS**
- Real **PostgreSQL 16** `pg_dump`/`pg_restore` drill: **PASS** (`120` / `3,000` / `40`)
- Real production **Docker build** (`twiggy-genie:0.5.0-rc.1`): **PASS** (`uid=1000(node)`, no `.env` inside image)
- Local HTTP benchmark (`scripts/benchmark.ts`): Menu p95 `65.63 ms`, Metrics p95 `69.63 ms`, Search p95 `292.99 ms`, `0%` errors

## Open Release Blockers (Honest List)

- **`EXP-01`:** Workspace `package.json` `"exports"` points to `./src/index.ts`, so bare `node dist/apps/api/src/index.js` throws `ERR_MODULE_NOT_FOUND`.
- **Playwright browser binary:** Run `playwright install chromium && python scripts/playwright_e2e.py`.
- **`k6` & staging rollback drill:** `PENDING EXTERNAL INFRASTRUCTURE`.
- **`GHSA-mrhx-c7xc-m3w5` (`zod@3.25.76`):** Tracked pending upstream Zod v4 compatibility in `@modelcontextprotocol/sdk`.
