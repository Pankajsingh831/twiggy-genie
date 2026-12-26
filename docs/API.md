# REST API Reference

Base URL (local): `http://localhost:4000`

## Health & Readiness
- `GET /health` — process liveness
- `GET /ready` — database readiness (`200` connected, `503` degraded)

## Evaluation Token (Exact PRD Contract)
- `POST /api/eval/token`
  - Request: `{ "diet": "veg|jain|eggetarian|nonveg", "allergens": [], "city": "Bengaluru", "budget": 500 }`
  - Response (`201`): `{ "token": "twg_..." }`
  - Creates a fresh isolated user and returns a bearer token accepted by both REST and `/mcp`.

## Auth & Profile
- `POST /api/auth/signup` — create account & issue token
- `POST /api/auth/login` — verify password & issue token
- `POST /api/auth/logout` — revoke current bearer token
- `GET /api/auth/me` — authenticated user profile
- `GET /api/profile` — get profile
- `PATCH /api/profile` — update name, city, address, lat, lng, diet, allergens, default budget

## Discovery & Menus
- `GET /api/restaurants` — query params: `city`, `cuisine`, `query`/`q`, `diet`, `jain_friendly`, `price_band`, `max_price`, `min_rating`, `max_spice`, `exclude_allergens`, `is_open`, `max_eta_minutes`, `limit`, `offset`
- `GET /api/restaurants/:id` — restaurant detail with ETA and untrusted description metadata
- `GET /api/restaurants/:id/menu` — dishes annotated with `diet_compatible`, `allergen_status`, `safe_to_order`

## Cart
- `GET /api/cart` — current user's cart
- `POST /api/cart/items` — `{ dish_id, quantity, replace_cart }` (single-restaurant rule)
- `PATCH /api/cart/items/:itemId` — `{ quantity }` (`0` removes item)
- `DELETE /api/cart/items/:itemId` — remove item
- `DELETE /api/cart` — clear cart

## Orders
- `POST /api/orders/preview` — optional `{ budget }`; returns `confirmation_id`, pricing breakdown, ETA, warnings, `requires_high_value_approval`
- `POST /api/orders` — `{ confirmation_id, confirm_high_value?, idempotency_key?, delivery_address? }`
- `GET /api/orders` — list authenticated user's orders
- `GET /api/orders/:id` — track order with item snapshots & status history
- `POST /api/orders/:id/cancel` — cancel eligible order (`PLACED` or `ACCEPTED`)
- `POST /api/orders/:id/advance` — advance order one valid lifecycle transition (simulator)

## Genie Conversations
- `GET /api/conversations`
- `POST /api/conversations`
- `GET /api/conversations/:id`
- `POST /api/conversations/:id/messages` — supports JSON and SSE (`Accept: text/event-stream`) with real `tool` events, `delta`, and `done`
