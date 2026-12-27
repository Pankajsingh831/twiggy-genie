# Security Policy

## Supported Versions

| Version | Supported |
| --- | :---: |
| `0.5.x` (`main` / `v0.5.0-rc.1`) | Yes |
| `< 0.5.0` | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report suspected vulnerabilities privately using **GitHub Security Advisories** ("Report a vulnerability" in the repository's **Security** tab). Include:

- Affected component, endpoint, or MCP tool.
- Reproduction steps or a minimal proof of concept.
- Potential impact and any suggested remediation.

Never include real API keys, passwords, bearer tokens, or `TOKEN_PEPPER` values in reports.

## Security Architecture Summary

See [docs/SECURITY.md](./docs/SECURITY.md) for full details on:

- Server-derived identity & HMAC-SHA256 bearer tokens (`TOKEN_PEPPER` required in production, min 32 chars).
- Non-production-only `POST /api/eval/token` (unregistered in production → `404`).
- Operational metrics protection (`INTERNAL_METRICS_TOKEN`, constant-time SHA-256 comparison, fails closed with `503` in production).
- Distributed Redis-backed rate limiting with **fail-closed (`503`)** policy on all state-changing/auth/MCP routes and bounded fallback only on read-only search.
- Safe Express `TRUST_PROXY` configuration (defaults to `false`; rejects `"true"`).
- Fail-closed allergen checks, strict Jain policy, atomic confirmation consumption, and high-value order approval (`> ₹2,000`).
- Zero-dependency RESP2 Redis client with sequential `AUTH` validation and UTF-8 safe framing.

## Production Checklist

- Set `NODE_ENV=production`.
- Set strong random values (≥ 32 chars) for `TOKEN_PEPPER` and `INTERNAL_METRICS_TOKEN`.
- Set explicit `ALLOWED_ORIGINS` (comma-separated browser origins).
- Set `REDIS_URL` (with `--requirepass` / TLS via private network or managed service) for multi-instance deployments.
- Leave `TRUST_PROXY=false` for direct deployments, or set an explicit hop count (`1`–`10`) or trusted subnet/CIDR list. Never set `TRUST_PROXY=true`.
- Keep `ENABLE_ORDER_SIMULATOR=false` in production.
- Never commit `.env` files or real credentials.
