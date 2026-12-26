# Deployment Guide — Twiggy Genie

## Architecture Overview

Deployable components:
1. **PostgreSQL 16** (managed Postgres or `docker-compose.yml` for local).
2. **`apps/api` (`@twiggy/api`)** — Express REST API + Genie web UI (`apps/web/public`), default port `4000`.
3. **`apps/mcp-server` (`@twiggy/mcp-server`)** — Streamable HTTP MCP endpoint at `/mcp`, default port `4001`.

## Production Environment Variables

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `TOKEN_PEPPER` | Yes | Long random string (`>=32` bytes) used for HMAC-SHA256 token hashing |
| `API_PORT` | No | Default `4000` |
| `MCP_PORT` | No | Default `4001` |
| `ALLOWED_ORIGINS` | Recommended | Comma-separated CORS allowlist (e.g. `https://app.example.com`) |
| `ENABLE_ORDER_SIMULATOR` | No | Default `true`; set `false` to disable background tick |
| `SIMULATOR_INTERVAL_MS` | No | Default `20000` |
| `GEMINI_API_KEY` | Optional | Enables live Gemini tool-calling in Genie |
| `GEMINI_MODEL` | Optional | Default `gemini-2.5-flash` |

## Build & Start

```bash
npm ci
npm run build
npm run db:import
npm run dev:api   # or node dist/apps/api/src/index.js
npm run dev:mcp   # or node dist/apps/mcp-server/src/index.js
```

## Health Checks

- API Liveness: `GET /health`
- API Readiness (checks DB): `GET /ready`
- MCP Health (checks DB): `GET /health` on MCP port
