import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { parseTrustProxy } from "../packages/shared/src/index.js";
import { closeSharedPool, getPool } from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";
import { createMcpExpressApp } from "../apps/mcp-server/src/index.js";

const pool = getPool();

async function startServer(app: { listen(port: number, host: string, cb: () => void): Server }): Promise<{ server: Server; url: string }> {
  let server!: Server;
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, url: `http://127.0.0.1:${port}` };
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe("API-SEC-08 — Safe Express trust proxy configuration", () => {
  const origTrustProxy = process.env.TRUST_PROXY;
  const origAuthMax = process.env.AUTH_RATE_LIMIT_MAX;

  afterEach(() => {
    if (origTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = origTrustProxy;
    if (origAuthMax === undefined) delete process.env.AUTH_RATE_LIMIT_MAX;
    else process.env.AUTH_RATE_LIMIT_MAX = origAuthMax;
  });

  afterAll(async () => {
    await closeSharedPool();
  });

  it("parses safe default, hop counts, keywords, and IP/CIDR lists", () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy("")).toBe(false);
    expect(parseTrustProxy("false")).toBe(false);
    expect(parseTrustProxy("FALSE")).toBe(false);
    expect(parseTrustProxy("0")).toBe(false);

    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("10")).toBe(10);

    expect(parseTrustProxy("loopback")).toBe("loopback");
    expect(parseTrustProxy("LINKLOCAL")).toBe("linklocal");
    expect(parseTrustProxy("uniquelocal")).toBe("uniquelocal");

    expect(parseTrustProxy("10.0.0.0/8, 172.16.0.0/12")).toBe("10.0.0.0/8, 172.16.0.0/12");
    expect(parseTrustProxy("192.168.1.10")).toBe("192.168.1.10");
    expect(parseTrustProxy("::1, fd00::/8")).toBe("::1, fd00::/8");
  });

  it("rejects true, negative, decimal, out-of-range hop counts, and malformed values", () => {
    const invalid = [
      "true",
      "TRUE",
      "-1",
      "99",
      "11",
      "1.5",
      "invalid-value",
      "10.0.0.0/33",
      "::1/129",
      "999.999.999.999",
      "loopback, ",
      "10.0.0.1/24/8",
    ];
    for (const bad of invalid) {
      expect(() => parseTrustProxy(bad), `value: ${bad}`).toThrow(/Invalid TRUST_PROXY/i);
    }
  });

  it("default (false) ignores spoofed X-Forwarded-For and rate-limits by TCP peer", async () => {
    delete process.env.TRUST_PROXY;
    process.env.AUTH_RATE_LIMIT_MAX = "2";
    const api = await startServer(createApiApp(pool));
    try {
      const login = (xff: string) =>
        fetch(`${api.url}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": xff },
          body: JSON.stringify({ email: "ghost@twiggy.local", password: "Password123!" }),
        });

      expect((await login("198.51.100.1")).status).toBe(401);
      expect((await login("198.51.100.2")).status).toBe(401);
      // Spoofing a new X-Forwarded-For IP MUST NOT bypass the limit.
      expect((await login("198.51.100.3")).status).toBe(429);
    } finally {
      await stopServer(api.server);
    }
  });

  it("hop count 1 uses the rightmost proxy-appended IP and ignores spoofed leftmost entries", async () => {
    process.env.AUTH_RATE_LIMIT_MAX = "2";
    const api = await startServer(createApiApp(pool, undefined, { trustProxy: 1 }));
    try {
      const login = (xff: string) =>
        fetch(`${api.url}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": xff },
          body: JSON.stringify({ email: "ghost@twiggy.local", password: "Password123!" }),
        });

      // Same real client IP (203.0.113.10) behind 1 proxy, with different spoofed leftmost IPs:
      expect((await login("1.1.1.1, 203.0.113.10")).status).toBe(401);
      expect((await login("2.2.2.2, 203.0.113.10")).status).toBe(401);
      expect((await login("3.3.3.3, 203.0.113.10")).status).toBe(429);

      // Distinct real client IP gets its own bucket.
      expect((await login("203.0.113.20")).status).toBe(401);
    } finally {
      await stopServer(api.server);
    }
  });

  it("loopback keyword trusts the loopback proxy while ignoring spoofed entries farther left", async () => {
    process.env.AUTH_RATE_LIMIT_MAX = "2";
    const api = await startServer(createApiApp(pool, undefined, { trustProxy: "loopback" }));
    try {
      const login = (xff: string) =>
        fetch(`${api.url}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": xff },
          body: JSON.stringify({ email: "ghost@twiggy.local", password: "Password123!" }),
        });

      expect((await login("9.9.9.9, 198.51.100.77")).status).toBe(401);
      expect((await login("8.8.8.8, 198.51.100.77")).status).toBe(401);
      expect((await login("7.7.7.7, 198.51.100.77")).status).toBe(429);

      expect((await login("198.51.100.88")).status).toBe(401);
    } finally {
      await stopServer(api.server);
    }
  });

  it("accepts explicit trustProxy on both API and MCP apps and fails fast on invalid env at startup", () => {
    const apiApp = createApiApp(pool, undefined, { trustProxy: 1 });
    expect(apiApp.get("trust proxy")).toBe(1);

    const mcpApp = createMcpExpressApp(pool, undefined, { trustProxy: "loopback" });
    expect(mcpApp.get("trust proxy")).toBe("loopback");

    process.env.TRUST_PROXY = "true";
    expect(() => createApiApp(pool)).toThrow(/Invalid TRUST_PROXY/i);
    expect(() => createMcpExpressApp(pool)).toThrow(/Invalid TRUST_PROXY/i);
  });
});
