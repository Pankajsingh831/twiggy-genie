# Observability & Monitoring — Twiggy + Genie

**Last updated:** 2026-12-26

## 1. Structured JSON Logging (Implemented)

Every service (`@twiggy/api`, `@twiggy/mcp-server`) emits single-line JSON logs via `logEvent()` in [packages/shared/src/policy.ts](../packages/shared/src/policy.ts) with automatic `redactSecrets()`:
- Fields: `ts`, `level`, `event`, `requestId` (`x-request-id`), `method`, `path`, `status`, `durationMs`, `userId` (when authenticated).
- Audit events: `audit.cart.add`, `audit.order.placed`, `audit.conversation.deleted`, `mcp.tool.ok`, `mcp.tool.error`.
- **Never logged:** passwords, raw bearer tokens, `TOKEN_PEPPER`, `GEMINI_API_KEY`, full confirmation IDs, or payment details.

## 2. Live Metrics & Health Endpoints (Implemented)

| Endpoint | Auth | Output |
| --- | --- | --- |
| `GET /health` (API `:4000`) | Public | Process liveness & timestamp |
| `GET /ready` (API `:4000`) | Public | PostgreSQL connectivity (`200` / `503`) |
| `GET /health` (MCP `:4001`) | Public | PostgreSQL connectivity & exact 8 tools |
| `GET /api/metrics` (API `:4000`) | Bearer | `dbPool` (`totalCount`, `idleCount`, `waitingCount`, `maxConfigured`), `cache` (`hits`, `misses`, `coalesced`, `hitRatio`, `skippedOversize`, `errors`, `backend`), `jobs` (`PENDING`, `RUNNING`, `COMPLETED`, `DEAD_LETTER`), `uptimeSeconds` |
| `GET /api/jobs/stats` (API `:4000`) | Bearer | Background job queue counts by status |

## 3. Recommended Production Telemetry Stack (Next Step)

- **Metrics Scraping:** Export `/api/metrics` in Prometheus format or attach `@opentelemetry/sdk-node` with auto-instrumentation for `http`, `pg`, and `express`.
- **Dashboards:**
  1. **API SLO:** request rate, p50/p95/p99 latency, 4xx/5xx error rate, `429` rate-limit hits.
  2. **PostgreSQL:** `dbPool.waitingCount`, slow queries (`statement_timeout` breaches), deadlocks, transaction rollbacks.
  3. **Queue & Outbox:** `PENDING` age, `DEAD_LETTER` count, retry spikes.
  4. **AI / Genie:** Gemini latency, circuit-breaker `OPEN` events, deterministic fallback rate, provider-reported token usage.
