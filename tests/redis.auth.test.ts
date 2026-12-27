import { createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RedisClient } from "../packages/database/src/index.js";

const AUTH_REDIS_URL = process.env.REDIS_AUTH_URL ?? "redis://:s3cr3t_test_pass@127.0.0.1:6389";
const badAuthUrl = new URL(AUTH_REDIS_URL);
badAuthUrl.password = "wrong_password_value";
const BAD_AUTH_REDIS_URL = badAuthUrl.toString();
const NO_AUTH_REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

describe("API-SEC-01 — Redis AUTH protocol handling", () => {
  it("authenticates before executing PING, SETEX, GET, DEL, and INCR window commands", async () => {
    const client = new RedisClient({ url: AUTH_REDIS_URL, timeoutMs: 2000 });

    expect(await client.ping()).toBe(true);

    const key = `auth_test_${Date.now()}`;
    const value = `hello-₹-world-${Date.now()}`;
    await client.setEx(key, value, 60);
    expect(await client.get(key)).toBe(value);

    await client.del(key);
    expect(await client.get(key)).toBeNull();

    const rlKey = `auth_rl_${Date.now()}`;
    expect((await client.incrementWindow(rlKey, 10_000)).count).toBe(1);
    expect((await client.incrementWindow(rlKey, 10_000)).count).toBe(2);
    expect((await client.incrementWindow(rlKey, 10_000)).count).toBe(3);
    await client.del(rlKey);
  });

  it("fails safely on incorrect Redis password without leaking the password", async () => {
    const badClient = new RedisClient({ url: BAD_AUTH_REDIS_URL, timeoutMs: 2000 });

    expect(await badClient.ping()).toBe(false);

    await expect(badClient.get("some_key")).rejects.toThrow(/Redis error:|authentication/i);
    try {
      await badClient.setEx("some_key", "val", 30);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toContain("wrong_password_value");
    }
  });

  it("preserves unauthenticated Redis behavior", async () => {
    const client = new RedisClient({ url: NO_AUTH_REDIS_URL, timeoutMs: 2000 });
    expect(await client.ping()).toBe(true);

    const key = `noauth_test_${Date.now()}`;
    await client.setEx(key, "plain-ok", 30);
    expect(await client.get(key)).toBe("plain-ok");
    await client.del(key);
    expect(await client.get(key)).toBeNull();
  });

  describe("socket cleanup and timeout handling", () => {
    let hangServer: Server;
    let hangPort: number;
    const activeSockets = new Set<Socket>();

    beforeAll(async () => {
      hangServer = createServer((socket) => {
        activeSockets.add(socket);
        socket.resume();
        socket.on("error", () => socket.destroy());
        socket.on("close", () => activeSockets.delete(socket));
        // Deliberately never reply to simulate a stalled Redis server.
      });
      await new Promise<void>((resolve) => {
        hangServer.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = hangServer.address();
      hangPort = typeof addr === "object" && addr ? addr.port : 0;
    });

    afterAll(async () => {
      for (const s of activeSockets) s.destroy();
      await new Promise<void>((resolve) => hangServer.close(() => resolve()));
    });

    it("rejects on timeout and closes the socket cleanly", async () => {
      const stalled = new RedisClient({
        url: `redis://:pw@127.0.0.1:${hangPort}`,
        timeoutMs: 200,
      });

      await expect(stalled.sendCommand(["PING"])).rejects.toThrow(/timed out/i);

      // Wait briefly for the OS TCP stack to propagate socket closure to the peer.
      for (let i = 0; i < 20 && activeSockets.size > 0; i++) {
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(activeSockets.size).toBe(0);
    });
  });
});
