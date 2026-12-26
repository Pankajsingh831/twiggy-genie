# Frontend Audit — Twiggy + Genie

**Audit Date:** 2026-12-26  
**Files inspected:** `apps/web/public/index.html`, `styles.css`, `app.js`, `images/*`.

## Verified Strengths

- **Zero XSS sinks:** 0 matches for `innerHTML`, `outerHTML`, `document.write`, `eval(`. All dynamic nodes created via `document.createElement` + `textContent`.
- **Self-origin assets:** 9 local food photos + custom `twiggy-logo.svg` emblem served strictly under Helmet CSP (`img-src 'self' data:`).
- **Responsive layout:** Desktop 2-column (empty cart) / 3-column (active Order Summary) grid + mobile tab switcher.
- **Real backend data:** Auth, Explore Restaurants, Menu, Order Summary, Orders, Profile & Safety, and Conversation Delete all call live REST endpoints.
- **401 session expiry handling:** Automatically clears invalid token and returns user to login screen.

## Findings

### `FE-01` — Immediate Destructive Action Without Optional Confirmation
- **Affected file:** `apps/web/public/app.js`
- **Functions:** `deleteConversation()`, `btn-clear-cart`
- **Category:** Architectural improvement
- **Severity:** **Low**
- **Problem:** Clicking `×` on a conversation row or `Clear` on Order Summary deletes immediately without confirmation.
- **Impact:** Accidental clicks could lose an active chat history or cart.
- **Recommended solution:** Keep quick UX while disabling double-clicks during in-flight requests and optionally adding `window.confirm()` only for non-empty conversations / carts.
- **Status:** Open
- **Test required:** Manual browser verification.

### `FE-02` — Accessibility & Live-Region Polish
- **Affected file:** `apps/web/public/index.html`, `app.js`
- **Category:** Future enhancement
- **Severity:** **Low**
- **Problem:** Toast notifications and Explore Restaurant loading states can expose `aria-busy` on async grids and keyboard `Escape` support to return from Menu view to Restaurant grid.
- **Recommended solution:** Add `aria-busy` toggles and `Escape` handler inside Menu view.
- **Status:** Open
- **Test required:** Keyboard navigation check.
