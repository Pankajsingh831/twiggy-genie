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

function parseRespReply(buf: Buffer): string | number | null {
  const str = buf.toString("utf8");
  const prefix = str[0];
  if (prefix === "+") return str.slice(1, str.indexOf("\r\n"));
  if (prefix === ":") return Number(str.slice(1, str.indexOf("\r\n")));
  if (prefix === "-") throw new Error(`Redis error: ${str.slice(1, str.indexOf("\r\n"))}`);
  if (prefix === "$") {
    const nl = str.indexOf("\r\n");
    const len = Number(str.slice(1, nl));
    if (len < 0) return null;
    const start = nl + 2;
    return buf.subarray(start, start + len).toString("utf8");
  }
  return null;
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
      const chunks: Buffer[] = [];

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

      socket.on("data", (chunk) => {
        chunks.push(chunk);
        const combined = Buffer.concat(chunks);
        const str = combined.toString("utf8");
        if (!str.includes("\r\n")) return;
        if (str[0] === "$") {
          const nl = str.indexOf("\r\n");
          const len = Number(str.slice(1, nl));
          if (len >= 0 && combined.length < nl + 2 + len + 2) return;
        }
        try {
          finish(undefined, parseRespReply(combined));
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });

      socket.connect(this.port, this.host, () => {
        if (this.password) {
          socket.write(encodeCommand(["AUTH", this.password]));
        }
        socket.write(encodeCommand(args));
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

  /** Atomic distributed counter increment with TTL (for cross-instance rate limiting). */
  async incrementWindow(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }> {
    const countRaw = await this.sendCommand(["INCR", key]);
    const count = typeof countRaw === "number" ? countRaw : Number(countRaw ?? 1);
    if (count === 1) {
      await this.sendCommand(["PEXPIRE", key, String(Math.max(1000, windowMs))]);
    }
    return { count, ttlMs: windowMs };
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
