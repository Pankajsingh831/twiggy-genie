import { createApiApp } from "../apps/api/src/index.js";
import { AuthService, closeSharedPool, getPool } from "../packages/database/src/index.js";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]! * 100) / 100;
}

async function benchEndpoint(
  name: string,
  url: string,
  headers: Record<string, string>,
  totalRequests: number,
  concurrency: number,
) {
  const latencies: number[] = [];
  let errors = 0;
  let nextIdx = 0;

  const startAll = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIdx < totalRequests) {
        nextIdx++;
        const t0 = performance.now();
        try {
          const res = await fetch(url, { headers });
          await res.arrayBuffer();
          if (!res.ok) errors++;
        } catch {
          errors++;
        }
        latencies.push(performance.now() - t0);
      }
    }),
  );
  const totalMs = performance.now() - startAll;
  latencies.sort((a, b) => a - b);

  return {
    endpoint: name,
    requests: totalRequests,
    concurrency,
    errors,
    errorRate: `${Math.round((errors / totalRequests) * 1000) / 10}%`,
    rps: Math.round((totalRequests / (totalMs / 1000)) * 10) / 10,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
  };
}

async function main() {
  const pool = getPool();
  const authSvc = new AuthService(pool);
  const app = createApiApp(pool);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

  try {
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    const authHeaders = { Authorization: `Bearer ${token}` };

    const results = [
      await benchEndpoint("GET /health", `${baseUrl}/health`, {}, 100, 10),
      await benchEndpoint("GET /api/restaurants?city=Bengaluru&is_open=true", `${baseUrl}/api/restaurants?city=Bengaluru&is_open=true`, authHeaders, 60, 6),
      await benchEndpoint("GET /api/restaurants/R001/menu", `${baseUrl}/api/restaurants/R001/menu`, authHeaders, 60, 6),
      await benchEndpoint("GET /api/metrics", `${baseUrl}/api/metrics`, authHeaders, 60, 6),
    ];

    console.log(JSON.stringify({ measuredAt: new Date().toISOString(), environment: "local-node-postgres16", results }, null, 2));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeSharedPool();
  }
}

void main();
