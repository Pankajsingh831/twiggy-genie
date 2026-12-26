import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const workspaces = [
  "packages/shared",
  "packages/database",
  "packages/agent",
  "apps/api",
  "apps/mcp-server",
  "apps/web",
];

for (const ws of workspaces) {
  const srcDir = resolve("dist", ws, "src");
  const destDir = resolve(ws, "dist");
  if (!existsSync(srcDir)) continue;
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  cpSync(srcDir, destDir, { recursive: true });
}
