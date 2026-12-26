# Testing Guide — Twiggy Genie

## Test Suites

| File | Scope |
| --- | --- |
| `tests/dataset.test.ts` | Canonical JSON schema & integrity for 120 restaurants, 3,000 dishes, 40 intents |
| `tests/policy.test.ts` | Unit tests for diet, Jain, allergen synonyms/ingredient/missing metadata, ETA, pricing, snapshot hash, all 8 prompt injections, lifecycle transitions, secret redaction |
| `tests/agent.regression.test.ts` | Intent extraction helpers, exact ₹2,000 boundary, Scenario A unavailable dish honesty, Scenario B bulk high-value order, full REST E2E lifecycle |
| `tests/commerce.integration.test.ts` | Auth & exact `POST /api/eval/token`, signup/login/logout revocation, all 16 adversarial cases |
| `tests/mcp.contract.test.ts` | Unauthenticated `/mcp` rejection, exact 8-tool discovery, authenticated Streamable HTTP tool execution |

## Commands

```bash
npm run lint
npm run typecheck
npm run build
npm test
npm run eval
```

## Notes

- Integration, MCP, agent regression, and eval suites run against live PostgreSQL (`npm run db:up && npm run db:import`).
- Never delete or weaken tests to make checks pass.
