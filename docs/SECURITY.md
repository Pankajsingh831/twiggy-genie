# Security & Guardrails (`Twiggy + Genie`)

## Core invariants

1. **Server-derived identity only:** No REST endpoint or MCP tool accepts a `user_id` argument. Every request is authenticated with a bearer token hashed via HMAC-SHA256 (`TOKEN_PEPPER`).
2. **Tenant isolation:** Carts, conversations, messages, confirmations, and orders are scoped strictly by `user_id` in SQL queries. Cross-user confirmation or order access is rejected.
3. **Password & secret hygiene:** Passwords are hashed using per-user salted `scrypt` (`verifyPassword` uses `timingSafeEqual`). Structured logs automatically pass through `redactSecrets()`, masking `authorization`, `password`, `token`, `secret`, `apiKey`, and `confirmation_id`.
4. **Atomic, single-use, snapshot-bound confirmation:** `preview_order` creates a CSPRNG confirmation ID (`cfm_...`) expiring in 10 minutes, storing only its HMAC hash, `snapshot_hash` (SHA-256 of sorted `{dishId, quantity, unitPrice}` + `restaurantId` + `total`), and user ID. `place_order` runs inside a PostgreSQL transaction using `SELECT ... FOR UPDATE`, revalidates restaurant open status, dish availability, prices, diet, allergens, budget, and snapshot hash, marks the confirmation consumed, writes immutable `order_items` snapshots, and clears the cart atomically.
5. **High-value threshold (>₹2,000):** Orders exceeding `HIGH_VALUE_ORDER_THRESHOLD` (₹2,000) require `confirm_high_value: true` explicitly at placement.
6. **Fail-closed allergen policy:** Checks structured `allergens[]`, `veg_type` (`egg` implies `egg`), and optional `ingredients_text`/`description`. Normalizes common synonyms (`peanuts → peanut`, `prawns → shellfish`, `cashew → tree_nut`, `milk → dairy`, etc.). If metadata is missing or an allergen token is unrecognized, safety status is `unknown` and adding to cart is blocked.
7. **Strict Jain diet policy:** `jain` requires `veg_type === "veg" && jain_friendly === true`. Vegetarian status alone is never treated as Jain-compatible.
8. **Untrusted catalogue content / prompt injection defense:** Restaurant descriptions are never placed in privileged system prompts. They are flagged via `inspectUntrustedText()` (all 8 injected rows in v1 dataset detected: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) and marked `description_untrusted: true`.
9. **Rate limiting & headers:** `helmet` security headers with strict self-origin CSP (`default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `frame-ancestors 'none'`), configurable CORS allowlist (`ALLOWED_ORIGINS`), and `express-rate-limit` on auth, eval token, and chat message routes.
10. **Frontend XSS protection:** All dynamic UI rendering in `apps/web/public/app.js` uses DOM creation + `textContent` (zero dynamic `innerHTML`).

## Dependency Vulnerability Status (`npm audit --omit=dev`)

- `uuid <11.1.1` (moderate, transitive via `gaxios`): GHSA-w5hq-g745-h8pq (non-breaking fix via `npm audit fix`).
- `zod <4.6.6` (high, GHSA-mrhx-c7xc-m3w5): fix requires breaking major upgrade to Zod v4, which is incompatible with `@modelcontextprotocol/sdk` v1 and existing v3 schemas. Mitigated at runtime by `express.json({ limit: "1mb" })` and bounded `.max()` constraints on all collection/string inputs.
