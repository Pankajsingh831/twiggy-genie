import { resolve } from "node:path";
import { RedisClient, closeSharedPool, getPool, loadEnvFile } from "@twiggy/database";
import { logEvent, parseTrustProxy } from "@twiggy/shared";
import { createMcpExpressApp, createUserMcpServer, mcpTools, type McpToolName } from "./server.js";

export { createMcpExpressApp, createUserMcpServer, mcpTools };
export type { McpToolName };

const isMain = Boolean(
  process.argv[1] && /[\\/]mcp-server[\\/]src[\\/]index\.[tj]s$/.test(resolve(process.argv[1])),
);

if (isMain) {
  loadEnvFile();
  const port = Number(process.env.MCP_PORT ?? 4001);
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  const redis = process.env.REDIS_URL ? new RedisClient({ url: process.env.REDIS_URL }) : null;

  const pool = getPool();
  const app = createMcpExpressApp(pool, allowedOrigins, { redis, trustProxy });
  const server = app.listen(port, () => {
    logEvent("info", "mcp.server.started", { port, endpoint: `/mcp`, tools: mcpTools });
  });

  const shutdown = async () => {
    server.close();
    await closeSharedPool();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
