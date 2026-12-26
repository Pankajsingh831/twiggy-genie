# Production Infrastructure & Horizontal Scaling — Twiggy + Genie

**Last updated:** 2026-12-26  
**Scope:** Multi-instance deployment architecture matching the actual codebase (`apps/api`, `apps/mcp-server`, `packages/database`, `packages/agent`, `apps/web/public`).

## 1. Architecture Diagram

```mermaid
flowchart TD
    U[Browser / Mobile Web] --> LB[Managed Load Balancer / Reverse Proxy]
    X[External MCP Clients] --> LB
    LB -->|/ & /api/*| API1[Twiggy API Replica 1]
    LB -->|/ & /api/*| API2[Twiggy API Replica 2]
    LB -->|/mcp| MCP1[MCP Server Replica 1]
    LB -->|/mcp| MCP2[MCP Server Replica 2]

    API1 --> PGB[PgBouncer / Managed Pool]
    API2 --> PGB
    MCP1 --> PGB
    MCP2 --> PGB
    W1[Background Worker / Simulator] --> PGB

    PGB --> PG[(PostgreSQL 16 Primary)]
    PG -.->|Read Replica optional| PGR[(PostgreSQL Read Replica)]

    API1 -.->|Optional REDIS_URL| R[(Redis Cache / Rate Limits)]
    API2 -.->|Optional REDIS_URL| R
    MCP1 -.->|Optional REDIS_URL| R
    MCP2 -.->|Optional REDIS_URL| R

    API1 --> LLM[Gemini API / Deterministic Fallback]
    API2 --> LLM
```

## 2. Core Flows

- **Request Flow:** Client → TLS-terminating LB → API (`GET /ready` checked before routing) → Helmet/CORS/RateLimit/Zod/Prototype-Pollution Guard → Shared Service → PostgreSQL → Structured redacted JSON log (`x-request-id`).
- **Authentication Flow:** `Authorization: Bearer <token>` → HMAC-SHA256 hash using mandatory `TOKEN_PEPPER` (≥32 chars in production) → indexed lookup in `auth_tokens` (`revoked_at IS NULL AND expires_at > now()`). Zero process-local session storage.
- **Order Placement Flow:** `preview_order` creates 10-min single-use snapshot-bound confirmation → `place_order` executes inside a single PostgreSQL transaction (`SELECT ... FOR UPDATE`), revalidates restaurant open status, dish availability, price snapshot, diet, Jain, allergens, budget, and `>₹2,000` approval flag → writes `orders`, immutable `order_items`, `order_status_history`, and `outbox_events` (`order.placed`) atomically → consumes confirmation & clears cart.
- **Background Job Flow:** `JobQueueService.flushOutbox()` promotes `outbox_events` into `background_jobs` → workers claim jobs via `FOR UPDATE SKIP LOCKED` → capped exponential backoff retry (`1s–60s`) → `DEAD_LETTER` on exhaustion.
- **Caching Flow:** `CacheService.getOrSet()` uses versioned keys (`v{n}:{namespace}:{key}`), TTL presets (`CACHE_TTLS`), single-flight request coalescing (stampede protection), and `256 KB` max entry guard. **Checkout, cart, pricing, and orders always read PostgreSQL directly.**

## 3. Health Checks

- **API Liveness:** `GET /health` (fast process check)
- **API Readiness:** `GET /ready` (verifies `SELECT 1` on PostgreSQL; returns `503` if disconnected so LB stops routing)
- **MCP Health:** `GET /health` on port `4001` (verifies DB connectivity and lists the exact 8 tools)

## 4. Connection Pool Sizing & Scaling Strategy

Let `C_max` be PostgreSQL `max_connections` (reserve ~20% for admin/migrations):

```text
Available connections ≈ 0.8 × C_max
Total app connections = (N_api + N_mcp + N_workers) × PG_POOL_MAX
```

Example with `C_max = 100` (80 usable):
- `2 API replicas` × `PG_POOL_MAX = 15` = 30
- `2 MCP replicas` × `PG_POOL_MAX = 10` = 20
- `1 Worker replica` × `PG_POOL_MAX = 10` = 10
- **Total = 60 ≤ 80** (safe headroom). Above ~150 total connections, place **PgBouncer (transaction pooling mode)** in front of PostgreSQL.

## 5. Graceful Shutdown & Rolling Deployments

- Both `apps/api/src/index.ts` and `apps/mcp-server/src/index.ts` listen for `SIGINT` / `SIGTERM`, stop the simulator timer, close the HTTP server, and call `closeSharedPool()`.
- **Rolling deploy steps:** run idempotent additive migrations (`npm run db:import` or `runMigrations()`) → start new replicas → wait for `GET /ready` returning `200` → drain old replicas → monitor `GET /api/metrics` (`dbPool`, `cache.hitRatio`, `jobs`).

## 6. Failure Handling Matrix

| Dependency | Failure Behavior |
| --- | --- |
| PostgreSQL down | `/ready` returns `503`; writes roll back cleanly; no partial orders |
| Gemini API timeout/5xx | `withTimeout(20s)` triggers graceful fallback to deterministic grounded orchestrator |
| Cache error / oversize entry | Fails open to PostgreSQL; increments `cache.errors` / `cache.skippedOversize` |
| Multiple simulator replicas | `pg_try_advisory_lock(74291001)` ensures at most one replica advances orders per tick |
| Transient job failure | Exponential backoff retry up to `max_attempts`, then `DEAD_LETTER` |

## 7. Honest Current State vs Future Production Additions

- **Implemented now:** Stateless bearer auth, advisory-locked simulator, PostgreSQL `FOR UPDATE SKIP LOCKED` queue + transactional outbox, `CacheService` with stampede protection (`MemoryCacheAdapter`), `/health` & `/ready` & `/api/metrics`, graceful shutdown, strict production `TOKEN_PEPPER` & CORS checks.
- **Deploy-time additions for multi-replica prod:** External Redis instance (`REDIS_URL`) for shared rate limits & cross-replica cache, managed PgBouncer, and load-balancer TLS termination.
