import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { AuthService, closeSharedPool, getPool } from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const pool = getPool();
const authSvc = new AuthService(pool);

const ENDPOINTS = ["/api/metrics", "/api/jobs/stats"] as const;
const VALID_METRICS_TOKEN = "m".repeat(40);
const STRONG_PEPPER = "p".repeat(40);

let server: Server;
let baseUrl: string;
const origEnv = {
  NODE_ENV: process.env.NODE_ENV,
  INTERNAL_METRICS_TOKEN: process.env.INTERNAL_METRICS_TOKEN,
  TOKEN_PEPPER: process.env.TOKEN_PEPPER,
};

beforeAll(async () => {
  const app = createApiApp(pool);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterEach(() => {
  if (origEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = origEnv.NODE_ENV;
  if (origEnv.INTERNAL_METRICS_TOKEN === undefined) delete process.env.INTERNAL_METRICS_TOKEN;
  else process.env.INTERNAL_METRICS_TOKEN = origEnv.INTERNAL_METRICS_TOKEN;
  if (origEnv.TOKEN_PEPPER === undefined) delete process.env.TOKEN_PEPPER;
  else process.env.TOKEN_PEPPER = origEnv.TOKEN_PEPPER;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeSharedPool();
});

describe("API-SEC-02 — Metrics & job stats authorization", () => {
  it("returns 401 for unauthenticated requests on both endpoints", async () => {
    process.env.INTERNAL_METRICS_TOKEN = VALID_METRICS_TOKEN;
    for (const path of ENDPOINTS) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status).toBe(401);
    }
  });

  it("returns 403 for ordinary authenticated customer tokens on both endpoints", async () => {
    process.env.INTERNAL_METRICS_TOKEN = VALID_METRICS_TOKEN;
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });

    for (const path of ENDPOINTS) {
      const res = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("FORBIDDEN");
    }
  });

  it("returns 200 with existing response shape for valid INTERNAL_METRICS_TOKEN", async () => {
    process.env.INTERNAL_METRICS_TOKEN = VALID_METRICS_TOKEN;

    const metricsRes = await fetch(`${baseUrl}/api/metrics`, {
      headers: { Authorization: `Bearer ${VALID_METRICS_TOKEN}` },
    });
    expect(metricsRes.status).toBe(200);
    const metricsBody = (await metricsRes.json()) as {
      service: string;
      dbPool: { maxConfigured: number };
      cache: { backend: string };
      jobs: Record<string, number>;
      uptimeSeconds: number;
    };
    expect(metricsBody.service).toBe("twiggy-api");
    expect(metricsBody.dbPool.maxConfigured).toBeGreaterThan(0);
    expect(metricsBody.cache.backend).toBeDefined();
    expect(metricsBody.jobs).toBeDefined();

    const jobsRes = await fetch(`${baseUrl}/api/jobs/stats`, {
      headers: { Authorization: `Bearer ${VALID_METRICS_TOKEN}` },
    });
    expect(jobsRes.status).toBe(200);
    const jobsBody = (await jobsRes.json()) as { stats: Record<string, number> };
    expect(jobsBody.stats).toBeDefined();
  });

  it("denies invalid and revoked credentials with 401", async () => {
    process.env.INTERNAL_METRICS_TOKEN = VALID_METRICS_TOKEN;
    const { token } = await authSvc.createEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    await authSvc.logout(token);

    for (const path of ENDPOINTS) {
      const badRes = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${"x".repeat(40)}` },
      });
      expect(badRes.status).toBe(401);

      const revokedRes = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(revokedRes.status).toBe(401);
    }
  });

  it("fails closed with 503 in production when INTERNAL_METRICS_TOKEN is missing, placeholder, or too short", async () => {
    process.env.NODE_ENV = "production";
    process.env.TOKEN_PEPPER = STRONG_PEPPER;

    const badValues = [
      "",
      "too-short",
      "replace-with-a-long-random-string-at-least-32-chars",
    ];

    for (const badVal of badValues) {
      if (badVal === "") delete process.env.INTERNAL_METRICS_TOKEN;
      else process.env.INTERNAL_METRICS_TOKEN = badVal;

      for (const path of ENDPOINTS) {
        const res = await fetch(`${baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${VALID_METRICS_TOKEN}` },
        });
        expect(res.status).toBe(503);
        const body = (await res.json()) as { error: string };
        expect(body.error).toBe("METRICS_AUTH_NOT_CONFIGURED");
      }
    }
  });
});
