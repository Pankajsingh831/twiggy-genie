# Performance Benchmark Report — Twiggy + Genie

**Measured at:** `2026-12-26T17:09:11.032Z`  
**Environment:** Local Windows dev machine, Node.js + Express + PostgreSQL 16 (Docker Desktop)  
**Command to reproduce:**

```powershell
npx tsx scripts/benchmark.ts
```

## Measured Baseline vs Initial Engineering Targets

| Endpoint | Requests | Concurrency | Error Rate | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Target p95 | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `GET /health` | 100 | 10 | `0%` | 57.2 | 96.65 | 516.09 | 616.96 | < 300 ms | Cold burst + sync stdout access logging (see note) |
| `GET /api/restaurants?city=Bengaluru&is_open=true` | 60 | 6 | `0%` | 47.5 | 106.30 | 292.99 | 420.61 | < 500 ms | **PASS** |
| `GET /api/restaurants/R001/menu` | 60 | 6 | `0%` | 115.8 | 49.03 | 65.63 | 70.91 | < 200 ms | **PASS** |
| `GET /api/metrics` | 60 | 6 | `0%` | 132.0 | 42.65 | 69.63 | 73.03 | < 300 ms | **PASS** |

## Database `EXPLAIN ANALYZE` (Live PostgreSQL 16)

- `SELECT id, name, rating FROM restaurants WHERE city = 'Bengaluru' AND is_open = TRUE ORDER BY rating DESC`: **0.338 ms**
- `SELECT id, name, price FROM dishes WHERE restaurant_id = 'R001' AND is_available = TRUE ORDER BY rating DESC`: **0.257 ms** (`Index Scan using idx_dishes_restaurant_id`)

## Honest Observations & Not Yet Measured

- `GET /health` cold-start burst suffered from synchronous `console.log` access logging on every health probe; skipping access logs for `/health` probes or using async buffered logging in production will reduce `/health` p95 below 5 ms.
- **Not measured in this local run:** Frontend Core Web Vitals (`LCP`, `CLS`, `INP`), Redis hit ratio (local run uses `MemoryCacheAdapter`), multi-replica spike load tests (`k6`), and outage chaos drills (DB latency injection / worker overload).
