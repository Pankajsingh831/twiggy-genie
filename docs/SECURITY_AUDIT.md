# Security Audit — Twiggy + Genie

**Audit Date:** 2026-12-26  
**Status:** Findings documented from direct source review; **none marked fixed until implemented and tested**.

## Verified Existing Controls (Strengths)

- Server-derived identity only (`AuthService.authenticateToken`) — no REST or MCP handler trusts client-supplied `user_id`.
- Per-user salted `scrypt` password hashing with `timingSafeEqual`.
- CSPRNG opaque bearer tokens stored only as HMAC-SHA256 digests (`auth_tokens.token_hash`).
- Atomic `SELECT ... FOR UPDATE` confirmation verification/consumption in `OrderService.placeOrder`.
- Strict `> ₹2,000` server-side `HIGH_VALUE_APPROVAL_REQUIRED` enforcement on both REST and MCP.
- Strict Jain policy (`veg_type === "veg" && jain_friendly === true`) and fail-closed allergen policy (`allergen_metadata_known`).
- User-scoped `DELETE /api/conversations/:id` (`WHERE id = $1 AND user_id = $2`).
- Strict self-origin Helmet CSP on `apps/api` and **0** `innerHTML`/`eval`/secret hits in `apps/web/public/`.
- Automatic secret redaction (`redactSecrets()`) in structured JSON logs.

## Findings

### `SEC-01` — Hardcoded `TOKEN_PEPPER` Fallback in Production
- **Affected file:** `packages/database/src/db.ts`
- **Function:** `getTokenPepper()`
- **Category:** Confirmed defect
- **Severity:** **Critical**
- **Problem:** Returns `"dev-insecure-pepper-change-in-production"` whenever `TOKEN_PEPPER` is unset or equals the `.env.example` placeholder, regardless of `NODE_ENV`.
- **Impact:** If deployed without setting `TOKEN_PEPPER`, bearer tokens and confirmation IDs are hashed with a publicly known key.
- **Recommended solution:** Throw immediately when `NODE_ENV === "production"` and `TOKEN_PEPPER` is missing, shorter than 32 chars, or matches the placeholder string.
- **Status:** Open
- **Test required:** Unit test calling `getTokenPepper()` with `NODE_ENV="production"` and missing/placeholder pepper expects an exception.

### `SEC-02` — Missing `helmet` & Rate Limiting on MCP Server
- **Affected file:** `apps/mcp-server/src/server.ts`
- **Function:** `createMcpExpressApp()`
- **Category:** Confirmed defect
- **Severity:** **High**
- **Problem:** `/mcp` uses `express.json()` and `cors()` without `helmet` security headers or rate limiting.
- **Impact:** Vulnerable to brute-force bearer token attempts and missing standard HTTP security headers.
- **Recommended solution:** Add `helmet()` and `express-rate-limit` on `/mcp` with configurable limits (`MCP_RATE_LIMIT_MAX`).
- **Status:** Open
- **Test required:** HTTP test asserting security headers and `429` throttling behavior.

### `SEC-03` — Customer-Accessible Order Simulator Endpoint
- **Affected file:** `apps/api/src/app.ts`
- **Function:** `POST /api/orders/:id/advance`
- **Category:** Confirmed defect
- **Severity:** **High**
- **Problem:** Any authenticated customer can call `POST /api/orders/:id/advance` to transition their own order (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`), bypassing cancellation windows and simulating fulfillment in production.
- **Impact:** Order state tampering if exposed in production.
- **Recommended solution:** Gate `POST /api/orders/:id/advance` behind `process.env.ENABLE_ORDER_SIMULATOR === "true"` or `process.env.NODE_ENV !== "production"`, returning `403 SIMULATOR_DISABLED` otherwise.
- **Status:** Open
- **Test required:** Integration test verifying `403` when `NODE_ENV="production"` and `ENABLE_ORDER_SIMULATOR="false"`.

### `SEC-04` — Moderate `uuid` Transitive Advisory *(Historical — Resolved)*
- **Affected file:** `package-lock.json`
- **Component:** `uuid <11.1.1` (formerly transitive via `gaxios@6.7.1` → `@google/genai@0.14.1`)
- **Category:** Potential vulnerability (historical)
- **Severity:** **Medium** (historical)
- **Problem:** GHSA-w5hq-g745-h8pq (missing buffer bounds check in v3/v5/v6 when `buf` is provided).
- **Resolution (2026-12-27):** Resolved via `npm audit fix` (Step 1) and `@google/genai@3.12.0` upgrade (Step 2). `gaxios` is now `7.3.1` and `uuid` is no longer present in `package-lock.json`.
- **Status:** **Resolved** (`npm audit --omit=dev`: `0 vulnerabilities`).
- **Test required:** `npm audit --omit=dev` + `npm test`.

### `SEC-05` — High `zod <4.6.6` Advisory *(Historical — Resolved)*
- **Affected file:** `package-lock.json`
- **Component:** `zod` (formerly `3.25.76`)
- **Category:** Potential vulnerability (historical)
- **Severity:** **High** (historical)
- **Problem:** GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized constrained collections). Previously blocked by `@google/genai@0.14.1` pinning `zod@^3.22.4` (note: `@modelcontextprotocol/sdk@1.32.3` already declares `peerDependencies.zod: "^3.25 || ^4.0"`).
- **Impact:** Potential DoS via oversized payloads if unbounded.
- **Mitigation in place:** `express.json({ limit: "1mb" })` + explicit `.max()` limits on all API/MCP Zod schemas.
- **Resolution (2026-12-27):** Upgraded all 4 workspace packages to `zod@4.6.7` and `packages/agent` to `@google/genai@3.12.0` (which no longer depends on `zod`). Single deduplicated copy verified with no `overrides`.
- **Status:** **Resolved** (`npm audit` and `npm audit --omit=dev`: `0 vulnerabilities`).
- **Test required:** Oversized payload rejection test (`413` / `400`).
