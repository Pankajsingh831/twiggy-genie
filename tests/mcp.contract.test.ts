import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AuthService, closeSharedPool, getPool } from "../packages/database/src/index.js";
import { createMcpExpressApp, mcpTools } from "../apps/mcp-server/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);

let server: Server;
let mcpUrl: URL;
let token: string;

beforeAll(async () => {
  const app = createMcpExpressApp(pool);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  mcpUrl = new URL(`http://127.0.0.1:${port}/mcp`);

  const created = await authSvc.createEvalToken({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  });
  token = created.token;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeSharedPool();
});

describe("MCP server Streamable HTTP contract", () => {
  it("rejects unauthenticated requests to /mcp", async () => {
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
  });

  it("exposes exact 8 required tools and enforces auth-scoped commerce calls", async () => {
    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
    const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
    await client.connect(transport);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      expect(names).toEqual([...mcpTools].sort());

      const searchRes = await client.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", is_open: true, limit: 3 },
      });
      expect(searchRes.isError).toBeFalsy();
      const content = searchRes.content as Array<{ type: string; text: string }>;
      const parsed = JSON.parse(content[0]!.text) as { restaurants: Array<{ id: string }> };
      expect(parsed.restaurants.length).toBeGreaterThan(0);

      const cartRes = await client.callTool({ name: "view_cart", arguments: {} });
      expect(cartRes.isError).toBeFalsy();
    } finally {
      await client.close();
      await transport.close();
    }
  });
});
