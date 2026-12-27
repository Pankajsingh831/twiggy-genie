import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import http, { type Server } from "node:http";
import { closeSharedPool, getPool } from "../packages/database/src/index.js";
import { createApiApp } from "../apps/api/src/index.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pool = getPool();
let server: Server;
let port: number;
let baseUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = createApiApp(pool).listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  port = typeof addr === "object" && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeSharedPool();
});

function rawRequestWithHeaders(headers: http.OutgoingHttpHeaders): Promise<{ status: number; requestId: string | undefined }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/health", method: "GET", headers }, (res) => {
      res.resume();
      res.on("end", () => {
        const val = res.headers["x-request-id"];
        resolve({ status: res.statusCode ?? 0, requestId: typeof val === "string" ? val : undefined });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("API-SEC-06 — x-request-id validation & correlation logging", () => {
  it("generates and echoes a valid UUID when x-request-id is missing", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const echoed = res.headers.get("x-request-id") ?? "";
    expect(echoed).toMatch(UUID_REGEX);
  });

  it("preserves valid request IDs verbatim including exact 64-character max", async () => {
    const validIds = ["req-123_abc.456", "a", "A".repeat(64)];
    for (const id of validIds) {
      const res = await fetch(`${baseUrl}/health`, { headers: { "x-request-id": id } });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-request-id")).toBe(id);
    }
  });

  it("replaces oversized, empty, malformed, and duplicate/array request IDs with a fresh UUID", async () => {
    const invalidValues = [
      "",
      "A".repeat(65),
      "has space",
      'has"quote',
      "bad/slash",
      "<script>alert(1)</script>",
      "caf\u00e9",
      "tab\there",
      "semi;colon",
    ];

    for (const bad of invalidValues) {
      const { status, requestId } = await rawRequestWithHeaders({ "x-request-id": bad });
      expect(status).toBe(200);
      expect(requestId, `input: ${JSON.stringify(bad)}`).toMatch(UUID_REGEX);
      expect(requestId).not.toBe(bad);
    }

    // Duplicate/array header
    const dup = await rawRequestWithHeaders({ "x-request-id": ["req-one", "req-two"] });
    expect(dup.status).toBe(200);
    expect(dup.requestId).toMatch(UUID_REGEX);
    expect(dup.requestId).not.toBe("req-one");
    expect(dup.requestId).not.toBe("req-two");
  });

  it("logs the resolved UUID instead of the unvalidated header value", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const bad = "<script>bad input</script>";

    const { status, requestId } = await rawRequestWithHeaders({ "x-request-id": bad });
    expect(status).toBe(200);
    expect(requestId).toMatch(UUID_REGEX);

    const matched = logSpy.mock.calls
      .map((args) => String(args[0]))
      .find((line) => line.includes('"event":"http.request"') && line.includes(requestId!));
    expect(matched).toBeDefined();
    expect(matched).not.toContain(bad);
  });
});
