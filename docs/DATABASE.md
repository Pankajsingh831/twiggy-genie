# Database Schema & Import Pipeline

## Engine & Migrations

- PostgreSQL 16 (configured in `docker-compose.yml`).
- Schema DDL lives in `packages/database/migrations/001_init.sql`.
- Migrations are idempotent and tracked in `schema_migrations`.

## Core Tables

- `users` — customer and isolated eval accounts (`is_eval`), `diet`, `allergens[]`, `city`, `address`, `lat`, `lng`, `default_budget`.
- `auth_tokens` — HMAC-SHA256 hashed bearer tokens with `expires_at` and `revoked_at`.
- `restaurants` — preserves source IDs (`R001`–`R120`), coordinates, `is_open`, `open_hours`, and `suspicious_content`.
- `dishes` — preserves source IDs (`D0001`–`D3000`), `allergens[]` (GIN-indexed), `spice_level` (including `0`), `jain_friendly`, `is_available`, `allergen_metadata_known`, and optional `ingredients_text`.
- `intents` — preserves all 40 evaluation intents with `profile` and `expect` as `JSONB`.
- `carts` & `cart_items` — one active cart per user, single-restaurant-per-cart rule (override with `replace_cart: true`).
- `order_confirmations` — HMAC-hashed confirmation ID, `snapshot_hash`, `snapshot_json`, pricing, ETA, `requires_high_value_approval`, `expires_at`, `consumed_at`, `invalidated_at`.
- `orders`, `order_items`, `order_status_history` — immutable item price/name/diet/allergen snapshots and persisted lifecycle transition history.
- `conversations` & `messages` — persistent Genie chat history, approval state machine, and tool trace arrays.
- `evaluation_runs` — stored summary metrics from `npm run eval`.

## Idempotent Import

```bash
npm run db:up
npm run db:import
```

Reads canonical JSON (`dataset/restaurants.json`, `dataset/dishes.json`, `dataset/intents.json`), runs migrations, upserts only changed rows (`IS DISTINCT FROM`), flags prompt-injected descriptions, and writes `reports/import-report.json`.
