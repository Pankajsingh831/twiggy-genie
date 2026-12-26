# Alerting Runbook — Twiggy + Genie

**Last updated:** 2026-12-26

## Alert Thresholds & Immediate Actions

| Alert | Condition | Severity | First Response |
| --- | --- | --- | --- |
| **API Readiness Failing** | `GET /ready` returns `503` for > 30s | Critical | Check PostgreSQL health (`docker compose ps` / managed DB console), check `DATABASE_URL`, inspect API logs for connection timeouts. |
| **High 5xx Error Rate** | `status >= 500` > 2% over 5 min | Critical | Filter JSON logs by `level:"error"` and `requestId`. If post-deploy, roll back immediately per [ROLLBACK_STRATEGY.md](./ROLLBACK_STRATEGY.md). |
| **DB Pool Exhaustion** | `dbPool.waitingCount > 5` for > 1 min | High | Check slow queries / locks in `pg_stat_activity`. Verify `PG_POOL_MAX` sizing or enable PgBouncer. |
| **Dead-Letter Queue Growth** | `jobs.DEAD_LETTER` increases | High | Query `SELECT id, type, attempts, last_error FROM background_jobs WHERE status='DEAD_LETTER' ORDER BY updated_at DESC LIMIT 20;`. Fix root cause before requeueing. |
| **Brute-Force / Auth Spike** | Surge in `401` or `429 TOO_MANY_ATTEMPTS` | High | Confirm attacker IPs/user agents, tighten edge/reverse-proxy rate limits, verify `TOKEN_PEPPER` integrity. |
| **Gemini Provider Circuit Open** | Elevated deterministic fallbacks / `503` | Medium | Check Google AI Studio status/quota/billing; Genie remains safe in deterministic fallback mode meanwhile. |
| **Cache Error / Low Hit Ratio** | `cache.errors > 0` or `hitRatio < 0.5` | Low | Inspect `cache.skippedOversize` and TTLs; PostgreSQL continues serving authoritative data. |
