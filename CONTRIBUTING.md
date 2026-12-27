# Contributing to Twiggy + Genie

Thank you for contributing! Please keep changes small, focused, and verified.

## Local Setup

1. Install **Node.js `^22.12.0 || ^24.0.0 || >=26.0.0`** and **Docker**.
2. Copy `.env.example` to `.env` (never commit `.env`).
3. Install dependencies and start services:
   ```bash
   npm install
   npm run db:up
   npm run db:import
   ```
   For Redis-backed tests, start a local Redis 7.4 instance on `redis://127.0.0.1:6379`.

## Branching & Pull Requests

- Branch from `main` with a descriptive name (e.g., `fix/redis-auth`, `docs/api-reference`).
- Keep PRs scoped to a single issue or feature.
- Do not bypass server-side authorization, safety checks, or confirmation policies.
- Never commit secrets, `.env` files, or generated `dist/` outputs.

## Required Checks Before Opening a PR

```bash
npm run typecheck
npm run build
npm test
npm audit
git diff --check
```

For ESLint, run on changed TypeScript files (or run `npm run lint` before `npm run build` — see the note in [README.md](./README.md) about `eslint.config.js` ignoring `dist/**`).

## Testing Expectations

- Add unit/integration tests for new business logic and security boundaries.
- Clean up any synthetic database rows in `finally` blocks so tests remain isolated.
- Never weaken assertions or delete tests to make CI pass.
- Report unverified external integrations (e.g., live Gemini SDK calls) honestly in the PR description.
