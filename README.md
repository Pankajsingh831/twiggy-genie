# Twiggy + Genie

**AI-powered conversational food ordering platform with a shared Commerce REST API, authenticated Streamable HTTP MCP server, Genie agent runtime, and responsive web UI.**

> **Current release candidate:** `v0.5.0-rc.1` (see [docs/FINAL_RELEASE_AUDIT.md](./docs/FINAL_RELEASE_AUDIT.md) and [PROJECT_STATUS.md](./PROJECT_STATUS.md)).

## Overview

Standalone LLMs cannot safely read live menus, availability, prices, carts, or order states. **Twiggy + Genie** solves this by placing a single authoritative **Commerce Domain (`@twiggy/database` + `@twiggy/shared`)** behind three interfaces:

1. **Twiggy REST API (`apps/api`)** — auth, profile, restaurant discovery, menus, cart, preview, order placement, tracking, cancellation, SSE chat, health/readiness, metrics, and static web UI.
2. **Remote MCP Server (`apps/mcp-server`)** — authenticated Streamable HTTP endpoint at `/mcp` exposing the exact 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
3. **Genie Agent (`packages/agent`) + Web UI (`apps/web/public`)** — grounded multi-turn ordering assistant supporting optional Gemini (`@google/genai`) and a deterministic offline fallback.

## Architecture

```mermaid
flowchart TD
    U[Browser / Mobile Web] --> API[REST API & Web UI :4000]
    X[External MCP Clients] --> MCP[MCP Server :4001 /mcp]
    API --> AG[Genie Agent]
    AG --> SVC[Shared Commerce Services]
    API --> SVC
    MCP --> SVC
    SVC --> PG[(PostgreSQL 16)]
    SVC -.->|Optional REDIS_URL| R[(Redis 7 Cache & Rate Limits)]
```

## Key Features

- **120 restaurants, 3,000 dishes, 40 evaluation intents** across 6 Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`).
- **Strict safety guardrails** enforced server-side:
  - Fail-closed allergen checks (metadata + synonyms + optional ingredients + unknown metadata blocking).
  - Strict Jain diet policy (`veg_type === "veg" && jain_friendly === true`).
  - Prompt-injection detection on all 8 injected catalogue descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
  - Explicit short-lived, single-use, user-bound, snapshot-bound confirmation IDs (`FOR UPDATE` atomic consumption).
  - Mandatory additional explicit approval when order total exceeds **₹2,000** (`HIGH_VALUE_APPROVAL_REQUIRED`).
- **Durable reliability:** PostgreSQL-backed job queue (`FOR UPDATE SKIP LOCKED`), capped exponential backoff, DLQ, transactional `outbox_events`, advisory-locked order lifecycle simulator, and zero-dependency RESP2 Redis client (`CacheService` with stampede coalescing).
- **Security:** Salted `scrypt` passwords, HMAC-SHA256 hashed bearer tokens, fail-fast production `TOKEN_PEPPER`, strict production CORS allowlist, Helmet CSP/HSTS/Referrer/Permissions headers, per-route rate limits, prototype-pollution stripping, brute-force login lockout, and XSS-safe DOM rendering.
- **Polished Web UI:** Split editorial auth screen, Home dashboard, Explore Restaurants photo-card grid, interactive menu with safety badges, full-width chat food photos, collapsible Order Summary with photos, visual 5-step order timeline, Profile & Safety shield chips, conversation delete, and custom SVG logo.

## Repository Structure

```text
.
├── .github/workflows/ci.yml   # CI: lint, typecheck, build, import, tests, eval, docker build
├── apps/
│   ├── api/                   # Express REST API + Genie web UI server (:4000)
│   ├── mcp-server/            # Streamable HTTP MCP server (:4001/mcp)
│   └── web/public/            # Responsive UI + local food photography & logo
├── packages/
│   ├── agent/                 # Genie runtime, circuit breaker, Hinglish NLP
│   ├── database/              # PostgreSQL migrations, importer, shared services, Redis client, job queue
│   └── shared/                # Zod contracts, safety policies, pricing, ETA, redaction
├── dataset/                   # Canonical JSON + CSV source dataset (120 / 3,000 / 40)
├── docs/                      # Audit, security, API, MCP, DB, scaling, DR, design system
├── scripts/                   # eval.ts, benchmark.ts, playwright_e2e.py
├── tests/                     # 12 Vitest suites (unit, integration, MCP, E2E, security, Redis)
├── Dockerfile                 # Multi-stage non-root production image
├── docker-compose.yml         # Local PostgreSQL 16
└── docker-compose.prod.yml    # Production-like compose (Postgres, Redis, API, MCP)
```

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+**
- **Docker Desktop** (for PostgreSQL 16 and optional Redis 7)

### Setup

```powershell
# 1. Copy environment template (never commit .env)
Copy-Item .env.example .env

# 2. Install dependencies
npm install

# 3. Start PostgreSQL 16
npm run db:up

# 4. Run migrations & idempotent dataset import
npm run db:import
```

### Run Locally

```powershell
# Terminal 1 — REST API + Genie Web UI (http://localhost:4000)
npm run dev:api

# Terminal 2 — Remote MCP Server (http://localhost:4001/mcp, health: /health)
npm run dev:mcp
```

*(On Windows PowerShell, if `npm.ps1` is blocked by execution policy, use `npm.cmd`.)*

### Production Build & Direct Node Run

```powershell
npm run build
node dist/apps/api/src/index.js
node dist/apps/mcp-server/src/index.js
```

### Docker

```bash
docker build -t twiggy-genie:0.5.0-rc.1 .
```

## Verification Commands

Actual scripts from [package.json](./package.json):

```powershell
npm run lint
npm run typecheck
npm run build
npm test
$env:EVAL_PROVIDER = "deterministic"; npm run eval
npx tsx scripts/benchmark.ts
```

## Connecting to MCP (`/mcp`)

```powershell
# 1. Mint a per-user bearer token (exact PRD contract)
curl.exe -X POST http://localhost:4000/api/eval/token `
  -H "Content-Type: application/json" `
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'

# 2. Connect with MCP Inspector (Streamable HTTP, URL http://localhost:4001/mcp)
npx @modelcontextprotocol/inspector
```

## Known Limitations

- Single-message multi-dish parsing in deterministic mode works across consecutive turns (e.g., `D0011` then `D0007`) or via **Explore Restaurants**.
- `zod@3.25.76` carries advisory `GHSA-mrhx-c7xc-m3w5` (major v4 upgrade blocked by `@modelcontextprotocol/sdk` v1 compatibility; mitigated via `1mb` JSON limit and `.max()` schema bounds).
- Staging deployment, `k6` multi-replica load tests, and Chromium Playwright binary download are pending external/local setup.

## Documentation Index

- **Product & Architecture:** [PRD.md](./PRD.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [DESIGN.md](./DESIGN.md) · [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) · [AGENTS.md](./AGENTS.md)
- **Status & Releases:** [PROJECT_STATUS.md](./PROJECT_STATUS.md) · [CHANGELOG.md](./CHANGELOG.md) · [FINAL_RELEASE_AUDIT.md](./docs/FINAL_RELEASE_AUDIT.md) · [GITHUB_READINESS_AUDIT.md](./docs/GITHUB_READINESS_AUDIT.md)
- **Guides:** [API.md](./docs/API.md) · [MCP.md](./docs/MCP.md) · [DATABASE.md](./docs/DATABASE.md) · [ENVIRONMENT_VARIABLES.md](./docs/ENVIRONMENT_VARIABLES.md) · [DESIGN_SYSTEM.md](./docs/DESIGN_SYSTEM.md) · [TESTING_STRATEGY.md](./docs/TESTING_STRATEGY.md) · [EVALUATION.md](./docs/EVALUATION.md)
- **Operations & Security:** [SECURITY.md](./docs/SECURITY.md) · [OBSERVABILITY.md](./docs/OBSERVABILITY.md) · [ALERTING_RUNBOOK.md](./docs/ALERTING_RUNBOOK.md) · [DEPLOYMENT.md](./docs/DEPLOYMENT.md) · [ROLLBACK_STRATEGY.md](./docs/ROLLBACK_STRATEGY.md) · [DISASTER_RECOVERY.md](./docs/DISASTER_RECOVERY.md) · [PRODUCTION_INFRASTRUCTURE.md](./docs/PRODUCTION_INFRASTRUCTURE.md) · [INFRASTRUCTURE_RECOMMENDATIONS.md](./docs/INFRASTRUCTURE_RECOMMENDATIONS.md) · [PERFORMANCE_BENCHMARK.md](./docs/PERFORMANCE_BENCHMARK.md)

## License

Private repository — add an explicit license file before public distribution.
