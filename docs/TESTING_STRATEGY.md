# Testing Strategy — Twiggy + Genie

**Last updated:** 2026-12-26  
**Framework:** Vitest (`vitest run`) against live PostgreSQL 16 (zero mocked order placement).

## Test Suites (11 Files, 58 Tests)

| Test File | Layer | Key Assertions |
| --- | --- | --- |
| `tests/dataset.test.ts` (1) | Dataset | 120 restaurants, 3,000 dishes, 40 intents, referential integrity, Jain subset |
| `tests/policy.test.ts` (9) | Unit | Diet/Jain, allergen synonyms/ingredients/fail-closed, ETA, pricing, snapshot hash, all 8 prompt injections, lifecycle transitions, secret redaction |
| `tests/agent.regression.test.ts` (7) | Agent + REST E2E | Intent extraction, exact ₹2,000 boundary, Scenario A/B, direct dish ID, typo normalization, bare restaurant name, `DELETE /api/conversations/:id` isolation |
| `tests/commerce.integration.test.ts` (7) | Integration + Adversarial | Exact `POST /api/eval/token`, signup/login/logout revocation, all 16 mandatory adversarial cases |
| `tests/mcp.contract.test.ts` (2) | MCP Contract | Unauthenticated `401`, exact 8 tools, authenticated Streamable HTTP tool execution |
| `tests/ordering.e2e.test.ts` (9) | Real E2E Audit | TEST 1–9: single/multi/ID/NL/restaurant/high-value bypass block/server restart persistence/full MCP order/error matrix |
| `tests/part2_3.test.ts` (8) | Perf + Security | `SEC-01` pepper fail-fast, `PERF-01` N+1=3 queries, `PERF-02` pool config, `PERF-03` cache headers, `DB-01` migration skip, `SCAL-01` advisory lock, `CacheService` stampede coalescing, `SEC-02`/`SEC-03` |
| `tests/part4.security.test.ts` (5) | Security | CSP/HSTS/Referrer/Permissions headers, CORS allowlist, path param validation, prototype-pollution stripping, brute-force `429` lockout |
| `tests/part5_6.test.ts` (3) | Concurrency + Queue | Simultaneous `placeOrder` race (1 wins), transactional outbox row, backoff, DLQ, dedupe, expired-confirmation cleanup |
| `tests/part10.agent.test.ts` (3) | Agent Reliability | `ProviderCircuitBreaker` states, retryable vs non-retryable errors, Hinglish extraction |
| `tests/part14.matrix.test.ts` (4) | Security + Concurrency | SQL injection neutralization, >1 MB payload `413`, `FOR UPDATE SKIP LOCKED` single-claim worker race, concurrent idempotency |

## Verification Commands

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
$env:EVAL_PROVIDER = "deterministic"; npm.cmd run eval
npx.cmd tsx scripts/benchmark.ts
```

## Gaps Documented Honestly

- Automated headless browser E2E (Playwright/Cypress) is not installed in this repo; UI XSS, assets, and API contracts are verified statically and via HTTP tests.
- Live Gemini evaluation is run separately when `EVAL_PROVIDER` is unset and `GEMINI_API_KEY` is configured.
