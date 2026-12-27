# GitHub Readiness Audit — Twiggy + Genie `v0.5.0-rc.1`

**Audit Date:** 2026-12-26  
**Initial Git State:** Not initialized (`NOT_A_GIT_REPO`)

## Historical Findings (Pre-Remediation Snapshot — 2026-12-26)

1. **[Resolved]** **Double `.md.md` extensions on 7 root docs:** `AGENTS.md.md`, `ARCHITECTURE.md.md`, `CHANGELOG.md.md`, `DESIGN.md.md`, `IMPLEMENTATION_PLAN.md.md`, `PRD.md.md`, `PROJECT_STATUS.md.md` — renamed to single `.md` extensions (the root `PROJECT_STATUS.md` was later intentionally removed).
2. **Incomplete `.gitignore` (7 lines only):** Missing `.env.*` (`!.env.example`), `build/`, `logs/`, `*.sqlite*`, `*.db`, `*.pem`/`*.key`/`*.p12`/`*.pfx`, `playwright-report/`, `test-results/`, `reports/playwright/`, `release/*.zip`/`*.tar*`, `Thumbs.db`, `.idea/`.
3. **Incomplete `.env.example`:** Only listed 3 variables (`DATABASE_URL`, `TOKEN_PEPPER`, `GEMINI_API_KEY`); missing the remaining optional/production variables actually read in code (`NODE_ENV`, `API_PORT`, `MCP_PORT`, `ALLOWED_ORIGINS`, `REDIS_URL`, `PG_POOL_*`, `*_RATE_LIMIT_MAX`, `ENABLE_ORDER_SIMULATOR`, `SIMULATOR_INTERVAL_MS`, `GEMINI_MODEL`, `EVAL_PROVIDER`).
4. **`EXP-01` workspace package exports:** All 6 workspace `package.json` files exported `"./src/index.ts"`, breaking bare `node dist/apps/api/src/index.js` (`ERR_MODULE_NOT_FOUND`). Must use conditional exports pointing `default` to compiled `../../dist/.../src/index.js` (and `development`/`types` to `./src/index.ts`) and verify both `tsx`/`vitest` and bare `node dist/.../index.js`.
5. **Secret scan:** Ran regex scan across all non-excluded files (excluding `.env`, `node_modules/`, `dist/`, `release/`, binary images/archives): **0 leaked secrets found.** Local `.env` is preserved untouched and ignored by `.gitignore`.
6. **Generated/local directories to exclude (preserved locally):** `node_modules/`, `dist/`, `release/*.zip`, `reports/playwright/`, `.env`.
7. **GitHub Actions CI:** Update `.github/workflows/ci.yml` to run on `main` push/PR and include Redis 7 service alongside PostgreSQL 16.
8. **Git repository:** Initialize with `git init -b main`, verify staged files contain zero secrets/`node_modules`/`dist`/`.env`, and create a clean release-candidate commit (no automatic remote push).
