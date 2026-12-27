# REST API Reference

Base URL (local): `http://localhost:4000`

## Health, Readiness & Operations
- `GET /health` — process liveness (public)
- `GET /ready` — database readiness (`200` connected, `503` degraded; public)
- `GET /api/metrics` — DB pool, cache, job stats, and uptime. Requires `Authorization: Bearer <INTERNAL_METRICS_TOKEN>` (`401` missing/invalid/revoked, `403` customer token, `503` if `INTERNAL_METRICS_TOKEN` missing/weak in production).
- `GET /api/jobs/stats` — background job counts by status. Same `INTERNAL_METRICS_TOKEN` authorization boundary as `/api/metrics`.

## Evaluation Token (Non-Production Only)
- `POST /api/eval/token`
  - **Environment restriction:** Registered only when `NODE_ENV !== "production"`. In production this route is not registered and returns `404`.
  - Request: `{ "diet": "veg|jain|eggetarian|nonveg", "allergens": [], "city": "Bengaluru", "budget": 500 }`
  - Response (`201`): `{ "token": "twg_..." }`
  - Creates a fresh isolated user and returns a bearer token accepted by both REST and `/mcp`.

## Auth & Profile
- `POST /api/auth/signup` — create account & issue token
- `POST /api/auth/login` — verify password & issue token
- `POST /api/auth/logout` — revoke current bearer token
- `GET /api/auth/me` — authenticated user profile
- `GET /api/profile` — get profile
- `PATCH /api/profile` — update name, city, address, lat, lng, diet, allergens, default budget (`profileLimiter`: `30/60s`, `fail_closed`)

## Discovery & Menus
- `GET /api/restaurants` — query params: `city`, `cuisine`, `query`/`q`, `diet`, `jain_friendly`, `price_band`, `max_price`, `min_rating`, `max_spice`, `exclude_allergens`, `is_open`, `max_eta_minutes`, `limit`, `offset`
- `GET /api/restaurants/:id` — restaurant detail with ETA and untrusted description metadata
- `GET /api/restaurants/:id/menu` — dishes annotated with `diet_compatible`, `allergen_status`, `safe_to_order` (`searchLimiter`: `120/60s`, `bounded_fallback`)

## Cart
- `GET /api/cart` — current user's cart
- `POST /api/cart/items` — `{ dish_id, quantity, replace_cart }` (single-restaurant rule; `cartLimiter`: `60/60s`, `fail_closed`)
- `PATCH /api/cart/items/:itemId` — `{ quantity }` (`0` removes item; validates UUID → `400 INVALID_CART_ITEM_ID`; `cartLimiter`)
- `DELETE /api/cart/items/:itemId` — remove item (validates UUID → `400 INVALID_CART_ITEM_ID`; `cartLimiter`)
- `DELETE /api/cart` — clear cart (`cartLimiter`)

## Orders
- `POST /api/orders/preview` — optional `{ budget }`; returns `confirmation_id`, pricing breakdown, ETA, warnings, `requires_high_value_approval` (`orderPlaceLimiter`: `20/60s`, `fail_closed`)
- `POST /api/orders` — `{ confirmation_id, confirm_high_value?, idempotency_key?, delivery_address? }` (`orderPlaceLimiter`)
- `GET /api/orders` — list authenticated user's orders
- `GET /api/orders/:id` — track order with item snapshots & status history (`400 INVALID_ORDER_ID` on malformed ID)
- `POST /api/orders/:id/cancel` — cancel eligible order (`PLACED` or `ACCEPTED`; `orderPlaceLimiter`)
- `POST /api/orders/:id/advance` — advance order one valid lifecycle transition (simulator; `403 SIMULATOR_DISABLED` in production unless `ENABLE_ORDER_SIMULATOR=true`; `orderPlaceLimiter`)

## Genie Conversations
- `GET /api/conversations`
- `POST /api/conversations` (`agentLimiter`: `40/60s`, `fail_closed`)
- `GET /api/conversations/:id` (validates UUID → `400 INVALID_CONVERSATION_ID`)
- `DELETE /api/conversations/:id` (validates UUID → `400 INVALID_CONVERSATION_ID`; `agentLimiter`)
- `POST /api/conversations/:id/messages` — supports JSON and SSE (`Accept: text/event-stream`) with real `tool` events, `delta`, and `done` (validates UUID → `400 INVALID_CONVERSATION_ID`; `agentLimiter`)

## Correlation IDs
- Request header `x-request-id` is accepted only if it matches `/^[A-Za-z0-9._-]{1,64}$/`; missing, oversized, invalid, or duplicate headers are replaced with a server-generated UUID echoed in the response and structured logs.
