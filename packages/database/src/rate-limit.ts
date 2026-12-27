import { createHash } from "node:crypto";
import { logEvent } from "@twiggy/shared";
import { DomainError } from "./errors.js";
import type { RedisClient } from "./redis.js";

export type RateLimitFailurePolicy = "fail_closed" | "bounded_fallback";

interface WindowEntry {
  count: number;
  resetAt: number;
}

/**
 * Bounded, self-expiring in-memory window store.
 * Prevents unbounded memory growth from arbitrary IPs or email addresses
 * when running without Redis or in degraded fallback mode.
 */
export class BoundedWindowStore {
  private readonly entries = new Map<string, WindowEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get size(): number {
    this.pruneExpired();
    return this.entries.size;
  }

  private pruneExpired(now = Date.now()): void {
    for (const [k, v] of this.entries) {
      if (v.resetAt <= now) {
        this.entries.delete(k);
      }
    }
  }

  increment(key: string, windowMs: number): { count: number; ttlMs: number } {
    const now = Date.now();
    const safeWindow = Math.max(1000, windowMs);
    const existing = this.entries.get(key);
    if (existing && existing.resetAt > now) {
      existing.count += 1;
      return { count: existing.count, ttlMs: Math.max(1, existing.resetAt - now) };
    }

    if (existing) {
      this.entries.delete(key);
    }

    if (this.entries.size >= this.maxEntries) {
      this.pruneExpired(now);
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) {
          this.entries.delete(oldestKey);
        }
      }
    }

    const resetAt = now + safeWindow;
    this.entries.set(key, { count: 1, resetAt });
    return { count: 1, ttlMs: safeWindow };
  }

  get(key: string): { count: number; ttlMs: number } | null {
    const now = Date.now();
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.resetAt <= now) {
      this.entries.delete(key);
      return null;
    }
    return { count: entry.count, ttlMs: Math.max(1, entry.resetAt - now) };
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface RedisRateLimitStoreOptions {
  prefix: string;
  windowMs: number;
  max: number;
  redis: RedisClient | null;
  onRedisError: RateLimitFailurePolicy;
  fallbackMaxEntries?: number;
}

/**
 * express-rate-limit v7 compatible Store backed by shared RedisClient.
 * Uses bounded local storage when REDIS_URL is unset, and applies an explicit
 * fail_closed (503) or bounded_fallback policy when Redis errors occur.
 */
export class RedisRateLimitStore {
  public readonly prefix: string;
  public readonly localKeys = false;
  private readonly windowMs: number;
  private readonly max: number;
  private readonly redis: RedisClient | null;
  private readonly onRedisError: RateLimitFailurePolicy;
  private readonly localStore: BoundedWindowStore;
  private readonly fallbackLimit: number;

  constructor(options: RedisRateLimitStoreOptions) {
    this.prefix = options.prefix;
    this.windowMs = options.windowMs;
    this.max = options.max;
    this.redis = options.redis;
    this.onRedisError = options.onRedisError;
    this.localStore = new BoundedWindowStore(
      options.redis ? (options.fallbackMaxEntries ?? 2_000) : 10_000,
    );
    this.fallbackLimit = Math.max(1, Math.floor(options.max / 2));
  }

  private fullKey(key: string): string {
    return `rl:${this.prefix}:${key}`;
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date }> {
    const namespaced = this.fullKey(key);
    if (!this.redis) {
      const { count, ttlMs } = this.localStore.increment(namespaced, this.windowMs);
      return { totalHits: count, resetTime: new Date(Date.now() + ttlMs) };
    }

    try {
      const { count, ttlMs } = await this.redis.incrementWindow(namespaced, this.windowMs);
      return { totalHits: count, resetTime: new Date(Date.now() + ttlMs) };
    } catch (err) {
      if (this.onRedisError === "fail_closed") {
        logEvent("warn", "rate_limit.redis_fail_closed", {
          prefix: this.prefix,
          error: err instanceof Error ? err.message : String(err),
        });
        throw new DomainError(
          503,
          "RATE_LIMIT_UNAVAILABLE",
          "Rate limiting service is temporarily unavailable.",
        );
      }

      logEvent("warn", "rate_limit.redis_bounded_fallback", {
        prefix: this.prefix,
        fallbackLimit: this.fallbackLimit,
        error: err instanceof Error ? err.message : String(err),
      });
      const { count, ttlMs } = this.localStore.increment(namespaced, this.windowMs);
      // Enforce stricter local cap during Redis outages.
      const effectiveHits = count > this.fallbackLimit ? this.max + 1 : count;
      return { totalHits: effectiveHits, resetTime: new Date(Date.now() + ttlMs) };
    }
  }

  async decrement(key: string): Promise<void> {
    if (!this.redis) {
      const cur = this.localStore.get(this.fullKey(key));
      if (cur && cur.count <= 1) {
        this.localStore.delete(this.fullKey(key));
      }
      return;
    }
    // Distributed counters expire naturally at window boundary; avoid extra round-trip.
  }

  async resetKey(key: string): Promise<void> {
    const namespaced = this.fullKey(key);
    this.localStore.delete(namespaced);
    if (this.redis) {
      try {
        await this.redis.del(namespaced);
      } catch {
        // Ignore reset failures; TTL handles expiration.
      }
    }
  }
}

export interface LoginAttemptTrackerOptions {
  redis?: RedisClient | null;
  pairMaxAttempts?: number;
  ipMaxAttempts?: number;
  windowMs?: number;
  maxLocalEntries?: number;
}

/**
 * Distributed, bounded, TTL-based login failure tracker.
 * - Tracks (sha256(email), ip) pairs so an attacker cannot lock out a victim from a different IP.
 * - Tracks per-IP totals to throttle credential stuffing across arbitrary emails.
 * - Fails closed (503) when Redis is configured but unavailable.
 */
export class LoginAttemptTracker {
  private readonly redis: RedisClient | null;
  private readonly pairMaxAttempts: number;
  private readonly ipMaxAttempts: number;
  private readonly windowMs: number;
  private readonly localStore: BoundedWindowStore;

  constructor(options: LoginAttemptTrackerOptions = {}) {
    this.redis = options.redis ?? null;
    this.pairMaxAttempts = options.pairMaxAttempts ?? 5;
    this.ipMaxAttempts = options.ipMaxAttempts ?? 20;
    this.windowMs = options.windowMs ?? 15 * 60 * 1000;
    this.localStore = new BoundedWindowStore(options.maxLocalEntries ?? 10_000);
  }

  private pairKey(email: string, clientIp: string): string {
    const hash = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
    return `login:fail:pair:${hash}:${clientIp || "unknown"}`;
  }

  private ipKey(clientIp: string): string {
    return `login:fail:ip:${clientIp || "unknown"}`;
  }

  private async readCounter(key: string): Promise<{ count: number; ttlMs: number }> {
    if (!this.redis) {
      const local = this.localStore.get(key);
      return local ?? { count: 0, ttlMs: 0 };
    }
    try {
      const raw = await this.redis.get(key);
      if (raw === null) return { count: 0, ttlMs: 0 };
      const count = Number(raw);
      const ttl = await this.redis.pttl(key);
      return {
        count: Number.isFinite(count) ? count : 0,
        ttlMs: ttl > 0 ? ttl : this.windowMs,
      };
    } catch (err) {
      logEvent("warn", "login_tracker.redis_unavailable", {
        error: err instanceof Error ? err.message : String(err),
      });
      throw new DomainError(
        503,
        "RATE_LIMIT_UNAVAILABLE",
        "Authentication protection service is temporarily unavailable.",
      );
    }
  }

  async checkAllowed(email: string, clientIp: string): Promise<void> {
    const [pairState, ipState] = await Promise.all([
      this.readCounter(this.pairKey(email, clientIp)),
      this.readCounter(this.ipKey(clientIp)),
    ]);

    if (pairState.count >= this.pairMaxAttempts) {
      throw new DomainError(
        429,
        "TOO_MANY_ATTEMPTS",
        "Account temporarily locked due to repeated failed login attempts. Please try again later.",
        { retry_after_seconds: Math.max(1, Math.ceil(pairState.ttlMs / 1000)) },
      );
    }
    if (ipState.count >= this.ipMaxAttempts) {
      throw new DomainError(
        429,
        "TOO_MANY_ATTEMPTS",
        "Too many failed login attempts from this address. Please try again later.",
        { retry_after_seconds: Math.max(1, Math.ceil(ipState.ttlMs / 1000)) },
      );
    }
  }

  async recordFailure(email: string, clientIp: string): Promise<void> {
    const pKey = this.pairKey(email, clientIp);
    const iKey = this.ipKey(clientIp);
    if (!this.redis) {
      this.localStore.increment(pKey, this.windowMs);
      this.localStore.increment(iKey, this.windowMs);
      return;
    }
    try {
      await Promise.all([
        this.redis.incrementWindow(pKey, this.windowMs),
        this.redis.incrementWindow(iKey, this.windowMs),
      ]);
    } catch (err) {
      logEvent("warn", "login_tracker.redis_unavailable", {
        error: err instanceof Error ? err.message : String(err),
      });
      throw new DomainError(
        503,
        "RATE_LIMIT_UNAVAILABLE",
        "Authentication protection service is temporarily unavailable.",
      );
    }
  }

  async recordSuccess(email: string, clientIp: string): Promise<void> {
    const pKey = this.pairKey(email, clientIp);
    if (!this.redis) {
      this.localStore.delete(pKey);
      return;
    }
    try {
      await this.redis.del(pKey);
    } catch {
      // Non-fatal: pair key expires automatically via TTL.
    }
  }

  getLocalEntryCount(): number {
    return this.localStore.size;
  }

  clearLocal(): void {
    this.localStore.clear();
  }
}
