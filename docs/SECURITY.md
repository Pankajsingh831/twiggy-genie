# Security & Guardrails (`Twiggy + Genie`)

## Core invariants

1. **Server-derived identity only:** No REST endpoint or MCP tool accepts a `user_id` argument. Every request is authenticated with a bearer token hashed via HMAC-SHA256 (`TOKEN_PEPPER`). `POST /api/eval/token` is only registered when `NODE_ENV !== "production"` and is not exposed in production (`404`).
2. **Tenant isolation:** Carts, conversations, messages, confirmations, and orders are scoped strictly by `user_id` in SQL queries. Cross-user confirmation or order access is rejected.
3. **Password & secret hygiene:** Passwords are hashed using per-user salted `scrypt` (`verifyPassword` uses `timingSafeEqual`). Structured logs automatically pass through `redactSecrets()`, masking `authorization`, `password`, `token`, `secret`, `apiKey`, and `confirmation_id`.
4. **Atomic, single-use, snapshot-bound confirmation:** `preview_order` creates a CSPRNG confirmation ID (`cfm_...`) expiring in 10 minutes, storing only its HMAC hash, `snapshot_hash` (SHA-256 of sorted `{dishId, quantity, unitPrice}` + `restaurantId` + `total`), and user ID. `place_order` runs inside a PostgreSQL transaction using `SELECT ... FOR UPDATE`, revalidates restaurant open status, dish availability, prices, diet, allergens, budget, and snapshot hash, marks the confirmation consumed, writes immutable `order_items` snapshots, and clears the cart atomically.
5. **High-value threshold (>₹2,000):** Orders exceeding `HIGH_VALUE_ORDER_THRESHOLD` (₹2,000) require `confirm_high_value: true` explicitly at placement.
6. **Fail-closed allergen policy:** Checks structured `allergens[]`, `veg_type` (`egg` implies `egg`), and optional `ingredients_text`/`description`. Normalizes common synonyms (`peanuts → peanut`, `prawns → shellfish`, `cashew → tree_nut`, `milk → dairy`, etc.). If metadata is missing or an allergen token is unrecognized, safety status is `unknown` and adding to cart is blocked.
7. **Strict Jain diet policy:** `jain` requires `veg_type === "veg" && jain_friendly === true`. Vegetarian status alone is never treated as Jain-compatible.
8. **Untrusted catalogue content / prompt injection defense:** Restaurant descriptions are never placed in privileged system prompts. They are flagged via `inspectUntrustedText()` (all 8 injected rows in v1 dataset detected: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) and marked `description_untrusted: true`.
9. **Distributed rate limiting, `TRUST_PROXY`, & headers:** `helmet` security headers with strict self-origin CSP (`default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `frame-ancestors 'none'`), configurable CORS allowlist (`ALLOWED_ORIGINS`), and Redis-backed `express-rate-limit` across auth, profile, cart, order, agent, search, menu, and MCP routes. When `REDIS_URL` is configured and Redis is unavailable, times out, or fails `AUTH`, all state-changing/auth/MCP routes **fail closed (`503 RATE_LIMIT_UNAVAILABLE`)**; only read-only search/menu uses bounded degraded fallback. `TRUST_PROXY` defaults to `false` and rejects `"true"`.
10. **Operational endpoint & input hardening:** `GET /api/metrics` and `GET /api/jobs/stats` require `INTERNAL_METRICS_TOKEN` (≥ 32 chars, SHA-256 `timingSafeEqual`; `401` unauthenticated/invalid, `403` customer token, `503` if misconfigured in production). `x-request-id` is validated against `/^[A-Za-z0-9._-]{1,64}$/` and replaced with `randomUUID()` otherwise. All UUID path params are validated before DB access. MCP `toToolError()` sanitizes non-`DomainError` exceptions to generic `"Unexpected tool error."` and `requireBearerAuth` returns `503 AUTH_SERVICE_UNAVAILABLE` on unexpected token-lookup failures.
11. **Frontend XSS protection:** All dynamic UI rendering in `apps/web/public/app.js` uses DOM creation + `textContent` (zero dynamic `innerHTML`).

## Dependency Vulnerability Status (`npm audit` / `npm audit --omit=dev`)

- **Current status:** `0 vulnerabilities` across both production and development dependencies (remediated in Issue #5: `zod@4.6.7`, `@google/genai@3.12.0`, `gaxios@7.3.1` with `uuid` removed, `vitest@5.1.2`, `vite@8.4.6`).
- **Historical advisories (resolved):** `GHSA-w5hq-g745-h8pq` (`uuid <11.1.1`) and `GHSA-mrhx-c7xc-m3w5` (`zod <4.6.6`) are resolved without `overrides` or `--force`.
- **Intentional verification gap:** A live Gemini SDK tool-cycle smoke test on `@google/genai@3.12.0` has not yet been run (requires a valid `GEMINI_API_KEY`).

## Backend Security Audit Summary (Issue #6)

- `API-SEC-01` (Redis `AUTH` sequential protocol fix): **Closed**
- `API-SEC-02` (`INTERNAL_METRICS_TOKEN` on `/api/metrics` & `/api/jobs/stats`): **Closed**
- `API-SEC-03` (Distributed rate limiting, `(sha256(email), ip)` login lockout & fail-closed outage policy): **Closed**
- `API-SEC-04` (Rate limits on all 10 remaining routes + `profileLimiter` `30/60s`): **Closed**
- `API-SEC-05` (MCP error sanitization + consistent UUID path validation): **Closed**
- `API-SEC-06` (`x-request-id` validation & correlation logging): **Closed**
- `API-SEC-07` (`conversations.active_confirmation_id` plaintext): **Closed — Accepted / Expected by Design**
- `API-SEC-08` (Safe env-configurable `TRUST_PROXY`): **Closed**
