# Performance Benchmarks — Twiggy + Genie

Alias/summary matching [PERFORMANCE_BENCHMARK.md](./PERFORMANCE_BENCHMARK.md) (measured `2026-12-26T17:09:11.032Z` on local Windows + Node + PostgreSQL 16 via `npx tsx scripts/benchmark.ts`):

- `GET /api/restaurants/R001/menu` (60 req, 6 conc): **p50 49.03 ms, p95 65.63 ms, p99 70.91 ms, 115.8 RPS, 0% errors**
- `GET /api/metrics` (60 req, 6 conc): **p50 42.65 ms, p95 69.63 ms, p99 73.03 ms, 132.0 RPS, 0% errors**
- `GET /api/restaurants?city=Bengaluru&is_open=true` (60 req, 6 conc): **p50 106.30 ms, p95 292.99 ms, p99 420.61 ms, 47.5 RPS, 0% errors**
- `GET /health` (100 req, 10 conc, cold burst with sync stdout logging): **p50 96.65 ms, p95 516.09 ms, p99 616.96 ms, 57.2 RPS, 0% errors**
- `EXPLAIN ANALYZE` hot queries: `restaurants` **0.338 ms**, `dishes` Index Scan **0.257 ms**.
