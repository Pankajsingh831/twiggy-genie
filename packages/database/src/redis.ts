import { Socket } from "node:net";
import type { CacheAdapter } from "./cache.js";

/**
 * Minimal zero-dependency RESP2 Redis client using Node's `node:net`.
 * Supports PING, GET, SET EX, DEL, INCR, and PEXPIRE with explicit timeouts.
 */
function encodeCommand(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, "utf8");
    out += `$${byteLen}\r\n${arg}\r\n`;
  }
  return out;
}

type ParsedResp =
  | { done: false }
  | { done: true; value: string | number | null; rest: Buffer };

function tryParseRespReply(buf: Buffer): ParsedResp {
  const nl = buf.indexOf("\r\n");
  if (nl === -1) return { done: false };
  const prefix = String.fromCharCode(buf[0]!);
  if (prefix === "+") {
    return { done: true, value: buf.subarray(1, nl).toString("utf8"), rest: buf.subarray(nl + 2) };
  }
  if (prefix === ":") {
    return { done: true, value: Number(buf.subarray(1, nl).toString("utf8")), rest: buf.subarray(nl + 2) };
  }
  if (prefix === "-") {
    throw new Error(`Redis error: ${buf.subarray(1, nl).toString("utf8")}`);
  }
  if (prefix === "$") {
    const len = Number(buf.subarray(1, nl).toString("utf8"));
    if (len < 0) {
      return { done: true, value: null, rest: buf.subarray(nl + 2) };
    }
    const start = nl + 2;
    const end = start + len + 2;
    if (buf.length < end) return { done: false };
    return { done: true, value: buf.subarray(start, start + len).toString("utf8"), rest: buf.subarray(end) };
  }
  throw new Error(`Unsupported Redis RESP reply prefix: ${prefix}`);
}

export interface RedisClientOptions {
  url: string;
  timeoutMs?: number;
}

export class RedisClient {
  private readonly host: string;
  private readonly port: number;
  private readonly password: string | null;
  private readonly timeoutMs: number;

  constructor(options: RedisClientOptions) {
    const parsed = new URL(options.url);
    this.host = parsed.hostname || "127.0.0.1";
    this.port = Number(parsed.port || 6379);
    this.password = parsed.password ? decodeURIComponent(parsed.password) : null;
    this.timeoutMs = options.timeoutMs ?? 2000;
  }

  async sendCommand(args: string[]): Promise<string | number | null> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      let settled = false;
      let awaitingAuth = this.password !== null;
      let pending: Buffer = Buffer.alloc(0);

      const finish = (err?: Error, val?: string | number | null) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (err) reject(err);
        else resolve(val ?? null);
      };

      socket.setTimeout(this.timeoutMs, () => {
        finish(new Error(`Redis command timed out after ${this.timeoutMs}ms`));
      });

      socket.on("error", (err) => finish(err));

      socket.on("close", () => {
        if (!settled) {
          finish(new Error("Redis connection closed before reply"));
        }
      });

      socket.on("data", (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        try {
          while (!settled) {
            const parsed = tryParseRespReply(pending);
            if (!parsed.done) return;
            pending = parsed.rest;

            if (awaitingAuth) {
              if (parsed.value !== "OK") {
                finish(new Error("Redis authentication failed"));
                return;
              }
              awaitingAuth = false;
              socket.write(encodeCommand(args));
              continue;
            }

            finish(undefined, parsed.value);
            return;
          }
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });

      socket.connect(this.port, this.host, () => {
        if (awaitingAuth) {
          socket.write(encodeCommand(["AUTH", this.password!]));
        } else {
          socket.write(encodeCommand(args));
        }
      });
    });
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.sendCommand(["PING"]);
      return res === "PONG";
    } catch {
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    const res = await this.sendCommand(["GET", key]);
    return typeof res === "string" ? res : null;
  }

  async setEx(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.sendCommand(["SET", key, value, "EX", String(Math.max(1, Math.round(ttlSeconds)))]);
  }

  async del(key: string): Promise<void> {
    await this.sendCommand(["DEL", key]);
  }

  async pttl(key: string): Promise<number> {
    const res = await this.sendCommand(["PTTL", key]);
    return typeof res === "number" ? res : Number(res ?? -2);
  }

  /** Atomic distributed counter increment with TTL (for cross-instance rate limiting). */
  async incrementWindow(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
    const safeWindowMs = Math.max(1000, windowMs);
    const countRaw = await this.sendCommand(["INCR", key]);
    const count = typeof countRaw === "number" ? countRaw : Number(countRaw ?? 1);
    if (count === 1) {
      await this.sendCommand(["PEXPIRE", key, String(safeWindowMs)]);
      return { count, ttlMs: safeWindowMs };
    }
    const remaining = await this.pttl(key);
    if (remaining === -1) {
      // Defensive guard: ensure no counter ever persists without an expiration.
      await this.sendCommand(["PEXPIRE", key, String(safeWindowMs)]);
      return { count, ttlMs: safeWindowMs };
    }
    return { count, ttlMs: remaining > 0 ? remaining : safeWindowMs };
  }
}

export class RedisCacheAdapter implements CacheAdapter {
  constructor(private readonly client: RedisClient) {}

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.setEx(key, value, ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }
}
