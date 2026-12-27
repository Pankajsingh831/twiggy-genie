import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import { AuthService, getPool } from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const pool = getPool();
const originalNodeEnv = process.env.NODE_ENV;
const originalPepper = process.env.TOKEN_PEPPER;

const validPayload = {
  diet: "veg",
  allergens: [],
  city: "Bengaluru",
  budget: 500,
};

async function withServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = createApiApp(pool);
  let server!: Server;
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  try {
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("POST /api/eval/token environment gating (security issue #1)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (originalPepper === undefined) {
      delete process.env.TOKEN_PEPPER;
    } else {
      process.env.TOKEN_PEPPER = originalPepper;
    }
  });

  it("is registered and issues a token when NODE_ENV=development", async () => {
    process.env.NODE_ENV = "development";
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { token?: string };
      expect(typeof body.token).toBe("string");
      expect(body.token!.length).toBeGreaterThan(20);
    });
  });

  it("is registered and issues a token when NODE_ENV=test", async () => {
    process.env.NODE_ENV = "test";
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { token?: string };
      expect(typeof body.token).toBe("string");
      expect(body.token!.length).toBeGreaterThan(20);
    });
  });

  it("is not registered in production, returns 404, issues no token, and never calls createEvalToken", async () => {
    process.env.NODE_ENV = "production";
    process.env.TOKEN_PEPPER = "p".repeat(40);
    const spy = vi.spyOn(AuthService.prototype, "createEvalToken");

    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      });
      expect(res.status).toBe(404);
      const text = await res.text();
      expect(text).not.toContain("twg_");
      expect(spy).not.toHaveBeenCalled();
      const invalidRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invalid: true }),
    });
    expect(invalidRes.status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
    });
  });
});
