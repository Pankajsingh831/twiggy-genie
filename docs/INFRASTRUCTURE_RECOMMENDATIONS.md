# Infrastructure & Cost Recommendations — Twiggy + Genie

**Principle:** Start simple with managed PaaS / Docker Compose and add complexity (Redis, PgBouncer, Kubernetes) **only when measured traffic justifies it**.

## Logical Production Architecture

```text
Internet
  └─ CDN / WAF (Cloudflare / managed WAF)
       └─ TLS Load Balancer
            ├─ API Instances (1..N) — port 4000, GET /ready
            └─ MCP Instances (1..N) — port 4001, GET /health
                 ├─ PostgreSQL 16 (managed, authoritative, automated backups)
                 ├─ Redis 7 (optional at launch; required for >1 replica shared cache/rate limits)
                 └─ Background Worker (JobQueueService + advisory-locked OrderSimulator)
```

## Phased Scaling & Rough Monthly Estimates

| Stage | Traffic | Recommended Stack | Est. Monthly Cost |
| --- | --- | --- | --- |
| **MVP / Launch** | < 5k users/mo | 1× managed container (`api` + `mcp`, 1 GB RAM) + managed Postgres (1 vCPU / 2 GB) + Cloudflare Free CDN/WAF | **~\$25–\$60/mo** |
| **Growth** | 5k–50k users/mo | 2× `api` + 1–2× `mcp` + 1× worker + managed Postgres (2 vCPU / 4–8 GB) + managed Redis (256 MB) + log drain | **~\$120–\$280/mo** |
| **Scale** | 50k+ users/mo | Autoscaled API/MCP/Workers + PgBouncer + Postgres Primary + Read Replica + Redis HA + OpenTelemetry/Grafana | **\$500+/mo** |

*(Estimates are directional starting ranges for typical cloud providers, not vendor quotes.)*

## When to Introduce Each Component

- **CDN / WAF:** Day 1 (caches static `apps/web/public/images/*` and blocks common bots/attacks).
- **Redis (`REDIS_URL`):** As soon as you run **≥ 2 API replicas** (shared rate limiting & cross-replica cache).
- **PgBouncer:** When `(N_api + N_mcp + N_workers) × PG_POOL_MAX` approaches `80%` of PostgreSQL `max_connections`.
- **Kubernetes:** **Not recommended yet.** Managed container platforms (Render, Fly.io, Railway, ECS Fargate, Cloud Run) cover rolling deploys, healthchecks, secrets, and rollbacks with far less operational overhead.
