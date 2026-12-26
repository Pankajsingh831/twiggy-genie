# Environment Variables — Twiggy + Genie

Copy [.env.example](../.env.example) to `.env` for local development. **Never commit `.env` or include it in release archives.**

| Variable | Default | Required in Prod | Description |
| --- | --- | :---: | --- |
| `DATABASE_URL` | `postgresql://twiggy:twiggy@localhost:5432/twiggy` | **Yes** | PostgreSQL 16 connection string |
| `TOKEN_PEPPER` | dev fallback (dev only) | **Yes (≥32 chars)** | HMAC-SHA256 secret for hashing bearer tokens & confirmations; production fails fast if missing/placeholder/weak |
| `NODE_ENV` | `development` | **Yes** | Set `production` in deployed environments |
| `API_PORT` | `4000` | No | Express REST API + Genie web UI port |
| `MCP_PORT` | `4001` | No | Streamable HTTP MCP server port (`/mcp`) |
| `ALLOWED_ORIGINS` | reflect (dev only) | **Yes** | Comma-separated CORS allowlist; production denies cross-origin requests unless listed |
| `ENABLE_ORDER_SIMULATOR` | `true` (dev) | No | In production, `POST /api/orders/:id/advance` is disabled unless set to `"true"` |
| `SIMULATOR_INTERVAL_MS` | `20000` | No | Background advisory-locked simulator tick interval |
| `PG_POOL_MAX` | `15` | No | Max PostgreSQL pool connections per instance |
| `PG_IDLE_TIMEOUT_MS` | `30000` | No | Idle connection release timeout |
| `PG_CONNECT_TIMEOUT_MS` | `5000` | No | New connection timeout |
| `PG_STATEMENT_TIMEOUT_MS` | `10000` | No | Per-statement query timeout |
| `AUTH_RATE_LIMIT_MAX` | `60` | No | Requests/min for auth endpoints |
| `AGENT_RATE_LIMIT_MAX` | `40` | No | Requests/min for Genie chat endpoint |
| `SEARCH_RATE_LIMIT_MAX` | `120` | No | Requests/min for restaurant search/detail |
| `CART_RATE_LIMIT_MAX` | `60` | No | Requests/min for cart mutations |
| `ORDER_RATE_LIMIT_MAX` | `20` | No | Requests/min for `POST /api/orders` |
| `MCP_RATE_LIMIT_MAX` | `120` | No | Requests/min for `/mcp` |
| `GEMINI_API_KEY` | unset | No | Optional server-side Gemini API key (never exposed to browser) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | No | Gemini model name |
| `EVAL_PROVIDER` | `auto` | No | Set `deterministic` for reproducible offline evaluation |
| `REDIS_URL` | unset | Multi-replica | Optional Redis URL when scaling beyond 1 instance |
