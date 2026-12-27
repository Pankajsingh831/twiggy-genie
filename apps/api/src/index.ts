import { resolve } from "node:path";
import { OrderSimulator, RedisClient, closeSharedPool, getPool, loadEnvFile } from "@twiggy/database";
import { logEvent, parseTrustProxy } from "@twiggy/shared";
import { createApiApp } from "./app.js";

export const serviceName = "twiggy-api";
export { createApiApp };

const isMain = Boolean(
  process.argv[1] && /[\\/]api[\\/]src[\\/]index\.[tj]s$/.test(resolve(process.argv[1])),
);

if (isMain) {
  loadEnvFile();
  const port = Number(process.env.API_PORT ?? process.env.PORT ?? 4000);
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  const redis = process.env.REDIS_URL ? new RedisClient({ url: process.env.REDIS_URL }) : null;

  const pool = getPool();
  const app = createApiApp(pool, allowedOrigins, { redis, trustProxy });
  const simulator = new OrderSimulator(pool, Number(process.env.SIMULATOR_INTERVAL_MS ?? 20_000));
  if (process.env.ENABLE_ORDER_SIMULATOR !== "false") {
    simulator.start();
  }

  const server = app.listen(port, () => {
    logEvent("info", "api.server.started", { port });
  });

  const shutdown = async () => {
    simulator.stop();
    server.close();
    await closeSharedPool();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
