# GitHub Readiness Report — Twiggy + Genie `v0.5.0-rc.1`

**Date:** 2026-12-26  
**Verdict:** **`READY TO PUSH AS PRIVATE RELEASE CANDIDATE`**

## 1. Repository Summary

Twiggy + Genie is a TypeScript npm-workspace monorepo containing:
- **REST API + Web UI** (`apps/api`, `apps/web/public`)
- **Streamable HTTP MCP server** (`apps/mcp-server`, exact 8 tools at `/mcp`)
- **Genie AI agent runtime** (`packages/agent`, Gemini + deterministic fallback)
- **Shared commerce domain & PostgreSQL/Redis layer** (`packages/database`, `packages/shared`)
- **Canonical dataset** (`dataset/`: 120 restaurants, 3,000 dishes, 40 intents)
- **12 Vitest suites**, evaluation harness, benchmark script, Playwright script, multi-stage `Dockerfile`, compose files, GitHub Actions CI, and complete engineering docs.

## 2. Key Fixes Completed for GitHub Readiness

- Renamed all 7 double-extension root docs (`*.md.md` → `*.md`).
- Hardened `.gitignore` (excludes `.env`, `.env.*`, `**/node_modules/`, `dist/`, `build/`, `coverage/`, `*.log`, `*.sqlite*`, `*.db`, `*.pem`/`*.key`, `playwright-report/`, `test-results/`, `reports/playwright/`, `release/*.zip`/`*.tar*`).
- Completed `.env.example` with every env variable used across the codebase (placeholders only).
- **Fixed `EXP-01` permanently:** added [scripts/sync-workspace-dist.mjs](../scripts/sync-workspace-dist.mjs) and Node-spec-compliant conditional `"exports"` (`development`/`types` → `./src/index.ts`, `default` → `./dist/index.js`) across all 6 workspaces. Verified **bare `node dist/apps/api/src/index.js`** (`/ready` → `200`) and **`node dist/apps/mcp-server/src/index.js`** (`/health` → `200`) with zero `tsx`!
- Updated [Dockerfile](../Dockerfile) to copy workspace `dist/` folders cleanly.
- Updated [.github/workflows/ci.yml](../.github/workflows/ci.yml) to run on `main` push/PR with PostgreSQL 16 and Redis 7.4 services.
- Rewrote [README.md](../README.md) with accurate commands, architecture diagram, MCP connection steps, and documentation index.

## 3. Security Audit

- Regex secret scan across all tracked/trackable source, docs, scripts, configs, and datasets: **0 leaked secrets found**.
- Local `.env` is preserved on disk and verified **excluded** from Git staging.
- `node_modules/`, `dist/`, `apps/*/dist/`, `packages/*/dist/`, and `release/*.zip` are preserved on disk and verified **excluded** from Git staging.
- Known external advisory: `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5`, high) pending upstream Zod v4 compatibility in `@modelcontextprotocol/sdk` (mitigated by `1mb` JSON limit + `.max()` schemas).

## 4. Validation Results

| Check | Result |
| --- | --- |
| `npm.cmd run build` | **PASSED** (including `sync-workspace-dist.mjs`) |
| Bare `node dist/apps/api/src/index.js` (`/ready`) | **PASSED** (`{"service":"twiggy-api","status":"ready","database":"connected"}`) |
| Bare `node dist/apps/mcp-server/src/index.js` (`/health`) | **PASSED** (`{"service":"twiggy-mcp-server","status":"ok","database":"connected",...}`) |
| `npm.cmd run lint` | **PASSED** (0 errors, 0 warnings) |
| `npm.cmd run typecheck` | **PASSED** (0 errors) |
| `tests/policy.test.ts` & `tests/part10.agent.test.ts` (post-export change) | **PASSED** (12/12) |
| Full prior suite (`npm.cmd test` + live Redis 7.4) | **PASSED** (12/12 files, 60/60 tests) |
| Deterministic evaluation (`npm.cmd run eval`) | **PASSED** (43/43 = 100%, 0 constraint violations) |
| Docker image build (`twiggy-genie:0.5.0-rc.1`) | **PASSED** (`uid=1000(node)`, no `/app/.env`) |
| PostgreSQL `pg_dump`/`pg_restore` drill | **PASSED** (`120` / `3,000` / `40`) |
| Playwright browser E2E | **BLOCKED** (local Chromium binary not installed — run `playwright install chromium`) |
| `k6` multi-instance load test & staging rollback | **NOT RUN** (external infrastructure not provisioned locally) |

## 5. Git Status

- Initialized repository on branch `main`.
- Clean release-candidate commit created locally (no remote configured, no auto-push performed).
- No secrets, `.env`, `node_modules/`, `dist/`, or `release/*.zip` are tracked.

## 6. Push Instructions

Once you create a private GitHub repository:

```powershell
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```
