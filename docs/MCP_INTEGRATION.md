# MCP Integration Guide

See [docs/MCP.md](./MCP.md) for full tool table and MCP Inspector steps.

## Key Security Guarantees

- Transport: Streamable HTTP at `POST /mcp` (`@modelcontextprotocol/sdk`).
- Authentication: Per-request `Authorization: Bearer <token>` verified via `AuthService.authenticateToken()`.
- Zero client-supplied `user_id` parameters in any tool schema.
- All 8 tools delegate directly to `@twiggy/database` shared services, enforcing diet, Jain, allergen, open status, dish availability, pricing, high-value >₹2,000 approval, snapshot binding, idempotency, and tenant isolation identically to REST and Genie.
