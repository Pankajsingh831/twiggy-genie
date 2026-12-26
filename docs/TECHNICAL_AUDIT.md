# Technical Audit — Twiggy Genie

**Audit date:** 2026-12-25  
**Scope:** Canonical source files across `apps/`, `packages/`, `scripts/`, `tests/`, `dataset/`, and configuration files (excluding `node_modules/`, `dist/`, and generated artifacts).

## 1. Existing Architecture

Twiggy Genie is a TypeScript npm-workspace monorepo using one shared commerce domain backed by PostgreSQL 16:

- **`packages/shared` (`@twiggy/shared`):** Dataset Zod schemas, API/MCP input contracts, centralized safety policies (diet, Jain, allergen normalization + synonym + ingredient scanning + fail-closed unknown handling, high-value >₹2,000 threshold, pricing, coordinate/fallback ETA, canonical snapshot hashing, order lifecycle transitions, prompt-injection detection, and secret redaction).
- **`packages/database` (`@twiggy/database`):** PostgreSQL pool, migration runner (`migrations/001_init.sql`), idempotent dataset importer (`src/import.ts`), and shared domain services (`AuthService`, `ProfileService`, `RestaurantSearchService`, `MenuService`, `CartService`, `OrderPreviewService`, `OrderService`, `OrderTrackingService`, `OrderSimulator`, `ConversationService`).
- **`packages/agent` (`@twiggy/agent`):** `GenieAgent` with explicit approval state machine (`DISCOVERY → CART_EDITING → PREVIEW_READY → AWAITING_APPROVAL → PLACING → ORDER_PLACED`), emitting real `ToolTraceEvent` records. Supports Gemini (`@google/genai`) when `GEMINI_API_KEY` is configured and a deterministic grounded orchestrator otherwise.
- **`apps/api` (`@twiggy/api`):** Express REST API serving auth, profile, restaurant search, menus, cart CRUD, order preview/placement/tracking/cancellation, simulator advancement, SSE/JSON chat streaming, health/readiness endpoints, and static Genie web UI (`apps/web/public`).
- **`apps/mcp-server` (`@twiggy/mcp-server`):** Official `@modelcontextprotocol/sdk` Streamable HTTP server at `/mcp` with per-request bearer-token authentication and the exact 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) delegating to the same shared commerce services.
- **`apps/web` (`@twiggy/web`):** Static responsive 3-column Genie web frontend (`public/index.html`, `public/styles.css`, `public/app.js`).
- **`scripts/eval.ts`:** Reproducible evaluation harness executing sample intents against isolated eval users and writing `reports/eval-results.{json,csv}`.

## 2. Execution Flows

- **Application:** Browser → `apps/api` Express → Zod validation → Auth middleware → Shared domain services → PostgreSQL → JSON/SSE response.
- **Agent:** `POST /api/conversations/:id/messages` → `GenieAgent.handleTurn()` → tool execution against shared services → state machine update → persisted `messages` + `tool_trace`.
- **Database:** `pg.Pool` with parameterized queries; transactional `BEGIN/COMMIT/ROLLBACK` and `SELECT ... FOR UPDATE` for atomic confirmation consumption and order creation.
- **MCP:** Client `POST /mcp` (`Authorization: Bearer <token>`) → `AuthService.authenticateToken()` → per-user `McpServer` → shared commerce services → redacted audit log.
- **Authentication:** `scrypt` per-user salted password hash; CSPRNG opaque bearer tokens stored only as HMAC-SHA256 digests (`TOKEN_PEPPER`); `POST /api/eval/token` creates isolated evaluation users.
- **Cart & Order Lifecycle:** Single-restaurant-per-cart rule; any cart mutation invalidates active confirmations; `preview_order` creates 10-min single-use snapshot-bound confirmation; `place_order` revalidates open/available/diet/allergen/price/snapshot/budget/`confirm_high_value`, stores immutable `order_items` snapshots, consumes confirmation, clears cart; lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (cancel allowed only in `PLACED`/`ACCEPTED`).

## 3. Existing Tests & Coverage

- `tests/dataset.test.ts` — validates 120 restaurants, 3,000 dishes, 40 intents, referential integrity, Jain subset invariant.
- `tests/policy.test.ts` — unit tests for allergen normalization, diet/Jain policy, missing metadata fail-closed, ETA, pricing, snapshot hashing, all 8 prompt-injected descriptions, lifecycle transitions, secret redaction.
- `tests/mcp.contract.test.ts` — Streamable HTTP MCP auth rejection, exact 8-tool listing, authenticated tool execution.
- `tests/commerce.integration.test.ts` — `POST /api/eval/token` contract, signup/login/logout revocation, closed restaurant, allergen metadata/ingredient/unknown, diet/Jain, high-value >₹2,000 approval, cross-user isolation, cart mutation invalidation, dish unavailable, price change, expiry, reuse, idempotency, lifecycle transitions.

## 4. Confirmed Bugs & Security Findings

| ID | Severity | File Path | Module / Function | Root Cause | Impact | Correction | Verification |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | **High** | `apps/web/public/app.js` | `renderCart`, `loadOrders` | Dynamic interpolation of `item.name`, `o.restaurant_name`, `i.dish_name`, `err.message` into `innerHTML` | Potential XSS if malicious catalogue/error text is rendered | Replace all dynamic `innerHTML` with `document.createElement` + `textContent` | Code inspection + static check + E2E test |
| B2 | **High** | `packages/agent/src/runtime.ts` | `runDeterministic` | Bulk-order branch fell back to `menuDishes[0]` even when the specifically requested dish was not present on the menu | Could silently substitute an unrequested dish | Require strict requested-dish matching; if unavailable, explain honestly, suggest safe alternatives, do not mutate cart | Unit/eval regression tests |
| B3 | **High** | `packages/agent/src/runtime.ts` | `runDeterministic` | Explicit restaurant selection only matched capitalized text after `from` and fell through to broad search on success | Could switch restaurants or ignore user-selected restaurant | Pin matched restaurant ID, fetch its menu directly, never switch silently | Agent regression tests |
| B4 | **Medium** | `packages/agent/src/runtime.ts` | `extractCuisine`, `runDeterministic` | Limited Indian food synonyms/spellings, no explicit city extraction, no spice extraction, no remove/clear/swap cart intent | Suboptimal discovery and multi-turn editing | Expand synonym map, add city/spice/dish-term extraction, support remove/clear/swap cart intents | Unit & integration tests |
| B5 | **Medium** | `scripts/eval.ts` | `main` | Intent #5 (`"order 10 paneer biryanis for the office"`, Pune) asserts `asks_again_above_2000: true`, though Pune has 0 biryani dishes in `dataset/` | False-negative constraint violation on an impossible dataset request | Keep `dataset/intents.json` untouched; evaluate Intent #5 as unavailable-dish honesty check (Scenario A) and add verified available bulk-order high-value cases (Scenario B) | `npm run eval` (100% deterministic pass) |
| B6 | **Medium** | `packages/database/src/commerce.ts` | `CartService.updateItemQuantity` | Did not revalidate restaurant open status or dish availability/diet/allergens when increasing item quantity | Stale/closed restaurant or newly unsafe dish could have quantity increased | Revalidate dish/restaurant when `quantity > existing.quantity` | Integration tests |
| B7 | **Medium** | `apps/api/src/app.ts` | `helmet()` config | `contentSecurityPolicy: false` disabled CSP entirely | Weaker browser defense-in-depth against XSS | Configure strict self-origin CSP (`default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `object-src 'none'`) | API/browser verification |
| B8 | **Low** | `apps/web/public/app.js` | `api` error handler | Did not handle `401` expired session tokens during in-app actions or show loading state while sending | User could remain on stale authenticated UI after token expiry | Clear session and return to login screen on `401` (except auth endpoints) | E2E / manual check |
| B9 | **Low** | `packages/agent/src/runtime.ts` | `runWithGemini` | Missing explicit request timeout/abort safety and retry guard on transient provider failures | Could stall on slow upstream LLM calls | Add timeout wrapper & deterministic fallback metadata | Unit tests |
| D1 | **Moderate** | `package-lock.json` | `uuid <11.1.1` (via `gaxios`) | Transitive advisory GHSA-w5hq-g745-h8pq | Moderate security advisory | Run `npm audit fix` (non-breaking) | `npm audit --omit=dev` |
| D2 | **High** | `package-lock.json` | `zod <4.6.6` | Advisory GHSA-mrhx-c7xc-m3w5; fix requires breaking Zod v4 major upgrade incompatible with current MCP SDK v1 / shared v3 schemas | Oversized constrained collection DoS risk mitigated by `express.json({ limit: "1mb" })` and Zod `.max()` bounds | Document honestly in `docs/SECURITY.md` as tracked major-upgrade advisory | `npm audit --omit=dev` |

## 5. Remediation Sequence

1. Repair `packages/agent/src/runtime.ts` discovery, intent extraction, dish/restaurant matching, multi-turn cart edits, and unavailable-dish honesty.
2. Harden `packages/database/src/commerce.ts` (`updateItemQuantity` revalidation) and `apps/api/src/app.ts` (strict CSP, clean validation).
3. Eliminate XSS and improve session/error/UX handling in `apps/web/public/app.js`.
4. Repair `scripts/eval.ts` to separate Scenario A (unavailable Paneer Biryani in Pune) and Scenario B (verified bulk high-value orders across cities).
5. Expand unit, integration, API, MCP, and E2E tests.
6. Run `npm audit fix` (non-breaking), full `lint`, `typecheck`, `test`, `eval`, `build`.
7. Update all documentation and package `release/twiggy-genie-final.zip`.
