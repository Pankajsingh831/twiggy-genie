# Implementation Report — Twiggy Genie

**Date:** 2026-12-25  
**Scope:** End-to-end audit, defect repair, security hardening, evaluation correction, testing expansion, and final release packaging.

## Key Fixes Implemented

1. **Agent discovery & requested-dish honesty (`packages/agent/src/runtime.ts`):**
   - Eliminated silent fallback substitution (`menuDishes[0]`) when a specifically requested dish is unavailable.
   - Added explicit city, spice-level, restaurant, and Indian-food synonym/spelling extraction (`briyani`/`biriyani`, `dosai`, `panir`, `chili`, etc.).
   - Preserved explicitly requested restaurant pinning; never silently switches restaurants.
   - Added clear-cart multi-turn support and strict `place_order` approval guards in both deterministic and Gemini paths.
   - Added 20-second timeout protection on Gemini calls with deterministic fallback.
2. **Commerce safety (`packages/database/src/commerce.ts`):**
   - `CartService.updateItemQuantity` now validates integer range (`0–50`) and revalidates restaurant open status, dish availability, diet, and allergens when increasing quantity.
   - Maintained atomic `SELECT ... FOR UPDATE` confirmation verification/consumption, snapshot hash checks, idempotency keys, and server-side >₹2,000 `confirm_high_value` enforcement.
3. **API security (`apps/api/src/app.ts`):**
   - Replaced `contentSecurityPolicy: false` with a strict self-origin Helmet CSP (`default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `frame-ancestors 'none'`).
4. **Frontend XSS & UX (`apps/web/public/app.js`):**
   - Replaced every dynamic `innerHTML` interpolation in `renderCart` and `loadOrders` with DOM creation + `textContent`.
   - Added automatic `401` session-expiry redirect back to login.
   - Added `encodeURIComponent` on dynamic API path IDs, button disabled/loading states, and strict quantity/budget validation.
5. **Evaluation repair (`scripts/eval.ts`):**
   - Preserved `dataset/intents.json` unmodified.
   - Separated **Scenario A** (Intent #5: unavailable Paneer Biryani in Pune — honest refusal, empty cart) from **Scenario B** (cases `101–103`: verified available bulk orders in Pune, Mumbai, Bengaluru — total > ₹2,000, fresh preview, explicit high-value approval required).
6. **Regression & E2E tests (`tests/agent.regression.test.ts`):**
   - Added intent-extraction unit tests, exact ₹2,000 threshold boundary tests (`₹2,000` normal vs `₹2,001` approval required), Scenario A & B agent tests, and full REST E2E lifecycle test.
