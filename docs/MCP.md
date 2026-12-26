# MCP Server Reference (`/mcp`)

The Twiggy MCP server (`apps/mcp-server`) uses the official `@modelcontextprotocol/sdk` with **Streamable HTTP** transport at `/mcp`.

## Authentication

Every request to `/mcp` must send:

```http
Authorization: Bearer <token>
```

Tokens can be obtained from:
- `POST /api/eval/token` (fresh isolated evaluation user)
- `POST /api/auth/signup`
- `POST /api/auth/login`

Unauthenticated or invalid/expired/revoked tokens receive HTTP `401`.

## Exact 8 Exposed Tools

All handlers invoke the shared commerce services in `@twiggy/database` with the authenticated server-side user.

| Tool | Purpose |
| --- | --- |
| `search_restaurants` | Search restaurants by city, cuisine, diet, Jain suitability, price, rating, spice, allergen exclusions, open status, and ETA |
| `get_menu` | Retrieve restaurant menu with unique `D0001`-style dish IDs and user-scoped diet/allergen safety annotations |
| `add_to_cart` | Add a dish by `dish_id` with full server-side validation |
| `view_cart` | View current cart items, totals, and high-value flag |
| `preview_order` | Revalidate cart and generate a short-lived, single-use, snapshot-bound `confirmation_id` |
| `place_order` | Atomically verify and consume `confirmation_id`, revalidating all constraints and requiring `confirm_high_value: true` above ₹2,000 |
| `track_order` | Fetch live status, immutable item snapshots, and transition history for an owned order |
| `cancel_order` | Cancel an owned order in `PLACED` or `ACCEPTED` status |

## Running locally

```bash
npm run dev:mcp
# Default: http://localhost:4001/mcp
# Health check: http://localhost:4001/health
```

## Connecting with MCP Inspector

1. Start PostgreSQL and run `npm run db:import`.
2. Start the API (`npm run dev:api`) and MCP server (`npm run dev:mcp`).
3. Mint a test bearer token:
   ```bash
   curl -X POST http://localhost:4000/api/eval/token \
     -H "Content-Type: application/json" \
     -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
   ```
4. Launch MCP Inspector:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
5. Select **Streamable HTTP**, URL `http://localhost:4001/mcp`, add header `Authorization: Bearer <token>`, connect, and verify all 8 tools.
