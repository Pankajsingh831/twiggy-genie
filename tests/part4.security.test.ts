import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import {
  AuthService,
  closeSharedPool,
  getPool,
  resetLoginAttemptsForTests,
} from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = createApiApp(pool, ["https://allowed.twiggy.example"]);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  resetLoginAttemptsForTests();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeSharedPool();
});

describe("PART 4 — Complete Security Hardening", () => {
  it("sets strict browser security headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy, Permissions-Policy)", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=31536000");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });

  it("enforces CORS allowlist and rejects unlisted origins", async () => {
    const allowed = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://allowed.twiggy.example" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://allowed.twiggy.example");

    const blocked = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://evil.attacker.example" },
    });
    expect(blocked.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rejects malformed path parameters cleanly (restaurant ID, order ID, conversation UUID)", async () => {
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    const authHeaders = { Authorization: `Bearer ${token}` };

    const badRest = await fetch(`${baseUrl}/api/restaurants/..%2Fetc`, { headers: authHeaders });
    expect([400, 404]).toContain(badRest.status);

    const badRestFmt = await fetch(`${baseUrl}/api/restaurants/INVALID_ID`, { headers: authHeaders });
    expect(badRestFmt.status).toBe(400);

    const badOrderFmt = await fetch(`${baseUrl}/api/orders/NOT-AN-ORDER-ID!`, { headers: authHeaders });
    expect(badOrderFmt.status).toBe(400);

    const badConvFmt = await fetch(`${baseUrl}/api/conversations/not-a-uuid`, {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(badConvFmt.status).toBe(400);
  });

  it("strips prototype pollution keys from incoming JSON bodies safely", async () => {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"diet":"veg","allergens":[],"city":"Bengaluru","__proto__":{"polluted":true},"constructor":{"prototype":{"bad":1}}}',
    });
    expect(res.status).toBe(201);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).bad).toBeUndefined();
  });

  it("enforces brute-force login lockout after 5 failed attempts", async () => {
    resetLoginAttemptsForTests();
    const email = `lockout_${Date.now()}@twiggy.local`;
    await authSvc.signup({
      email,
      password: "CorrectPassword123!",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });

    for (let i = 0; i < 5; i++) {
      const fail = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "WrongPassword!" }),
      });
      expect(fail.status).toBe(401);
    }

    const locked = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "CorrectPassword123!" }),
    });
    expect(locked.status).toBe(429);
    const body = (await locked.json()) as { error: string };
    expect(body.error).toBe("TOO_MANY_ATTEMPTS");
    resetLoginAttemptsForTests();
  });
});
