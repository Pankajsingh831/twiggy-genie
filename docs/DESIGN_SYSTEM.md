# Design System — Twiggy Genie

**Source of truth:** [apps/web/public/styles.css](../apps/web/public/styles.css)  
**Brand emblem:** [apps/web/public/images/twiggy-logo.svg](../apps/web/public/images/twiggy-logo.svg)

## 1. Color Tokens (`:root`)

| Token | Value | Usage |
| --- | --- | --- |
| `--bg` | `#f8f6f2` | Warm cream app background |
| `--surface` | `#ffffff` | Cards, panels, inputs, dialogs |
| `--surface-alt` | `#f3efe8` | Secondary chips, ghost buttons, pill backgrounds |
| `--border` | `#e6dfd5` | Hairline warm borders |
| `--text` | `#1c1917` | Primary deep charcoal text |
| `--muted` | `#6b6258` | Secondary labels & metadata |
| `--primary` | `#e84e1b` | Brand coral-orange accent |
| `--primary-hover` | `#cc4113` | Primary hover state |
| `--primary-soft` | `#fff2ec` | Active nav, badges, preview highlight |
| `--success` | `#15803d` | Safe badges, ratings, order confirm |
| `--success-soft` | `#ecfdf3` | Safe/Jain badge background |
| `--warn-bg` / `--warn-border` | `#fff8e6` / `#f0b429` | High-value (>₹2,000) & ETA warnings |
| `--err-bg` / `--err-text` | `#fef2f2` / `#b91c1c` | Errors, blocked dishes, allergen pills |

## 2. Typography Scale

- **Font stack:** `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
- **Hero heading (`.auth-hero-overlay h2`):** `32px`, line-height `1.15`, weight `700–800`
- **Dashboard heading (`.home-hero-copy h2`):** `28px`, line-height `1.15`
- **Panel headings (`h2`/`h3`):** `18–20px`, letter-spacing `-0.02em`
- **Body / chat (`.msg`):** `14px`, line-height `1.55`
- **Small metadata (`.small`):** `13px`
- **Micro labels / badges (`.tiny`, `.badge`, `.mini-tag`):** `10–11px`, weight `700–800`

## 3. Spacing, Radii & Elevation

- **Spacing rhythm:** `4 / 6 / 8 / 10 / 12 / 14 / 16 / 20 / 24 / 32px`
- **Border radii:** `7–8px` (controls/tags), `10–12px` (inputs/buttons/cart items), `14–16px` (cards), `18–22px` (hero/auth split), `999px` (pills/chips)
- **Shadows:**
  - `--shadow-sm`: `0 2px 8px rgba(28, 25, 23, 0.05)`
  - `--shadow-md`: `0 10px 30px rgba(28, 25, 23, 0.08)`

## 4. Breakpoints, Motion & Accessibility

- **Desktop (default):** `> 980px` — 2-column (empty cart) / 3-column (active Order Summary) grid (`256px 1fr [340px]`).
- **Tablet & Mobile (`≤ 980px`):** Single-column layout with top tab switcher (`Chat`, `Cart (N)`, `Menu`).
- **Transitions:** `120–180ms` ease for buttons, hover lifts, and card states.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` collapses animations/transitions to `0.01ms`.
- **Focus States:** `:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }`.
- **Z-index Hierarchy:** Base content (`0`), overlays inside cards (`1`), sticky controls/mobile nav (`10`).

## 5. Reusable Component Classes

- **Buttons:** `.btn`, `.btn-primary`, `.btn-success`, `.btn-ghost`, `.btn-danger-ghost`, `.btn-lg`, `.tiny-btn`
- **Inputs & Controls:** `input`, `select`, `.toggle-chip`, `.diet-pill`, `.allergen-chip`
- **Navigation:** `.nav-group`, `.nav-item`, `.mobile-nav`, `.tab-bar`, `.tab`
- **Cards:** `.rest-card`, `.dish-card`, `.order-card`, `.profile-card`, `.profile-hero-card`, `.cart-item`, `.chat-photo-card`, `.cuisine-card-mini`
- **Badges & Feedback:** `.badge`, `.safety-badge`, `.rating-badge`, `.status-badge`, `.mini-tag`, `.trace-pill`, `.alert`, `.alert-warn`, `.alert-error`, `.toast`, `.skeleton-card`
- **Order Lifecycle:** `.order-timeline`, `.timeline-step` (`.done`, `.current`), `.timeline-dot`
