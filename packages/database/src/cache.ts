/**
 * Cache-aside service with versioned keys, TTL presets, max entry size guard,
 * hit/miss metrics, and single-flight request coalescing (stampede protection).
 *
 * IMPORTANT: PostgreSQL remains the single source of truth for checkout, cart,
 * pricing, availability, and order status. Never serve cached values as
 * authoritative during order placement.
 */

export const CACHE_TTLS = {
  catalogue: 300, // 5 minutes
  restaurant: 300, // 5 minutes
  menu: 180, // 3 minutes
  search: 45, // 45 seconds
  config: 900, // 15 minutes
} as const;

export type CacheNamespace = keyof typeof CACHE_TTLS;

export interface CacheAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export class MemoryCacheAdapter implements CacheAdapter {
  private readonly store = new Map<string, MemoryEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + Math.max(1, ttlSeconds) * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }
}

export interface CacheMetrics {
  hits: number;
  misses: number;
  coalesced: number;
  writes: number;
  skippedOversize: number;
  errors: number;
  hitRatio: number;
  namespaceVersions: Record<string, number>;
  backend: "memory" | "redis";
}

export class CacheService {
  private readonly versions = new Map<string, number>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntryBytes: number;
  private hits = 0;
  private misses = 0;
  private coalesced = 0;
  private writes = 0;
  private skippedOversize = 0;
  private errors = 0;

  constructor(
    private readonly adapter: CacheAdapter = new MemoryCacheAdapter(),
    private readonly backend: "memory" | "redis" = "memory",
    maxEntryBytes = 256 * 1024,
  ) {
    this.maxEntryBytes = maxEntryBytes;
  }

  private versionOf(namespace: string): number {
    return this.versions.get(namespace) ?? 1;
  }

  private buildKey(namespace: string, key: string): string {
    return `v${this.versionOf(namespace)}:${namespace}:${key}`;
  }

  /**
   * Cache-aside helper with single-flight request coalescing to prevent cache stampedes.
   */
  async getOrSet<T>(
    namespace: CacheNamespace,
    key: string,
    loader: () => Promise<T>,
    ttlSeconds: number = CACHE_TTLS[namespace],
  ): Promise<T> {
    const fullKey = this.buildKey(namespace, key);

    try {
      const cached = await this.adapter.get(fullKey);
      if (cached !== null) {
        this.hits++;
        return JSON.parse(cached) as T;
      }
    } catch {
      this.errors++;
    }

    const existingFlight = this.inflight.get(fullKey);
    if (existingFlight) {
      this.coalesced++;
      return (await existingFlight) as T;
    }

    this.misses++;
    const flight = (async () => {
      const value = await loader();
      try {
        const serialized = JSON.stringify(value);
        if (Buffer.byteLength(serialized, "utf8") <= this.maxEntryBytes) {
          await this.adapter.set(fullKey, serialized, ttlSeconds);
          this.writes++;
        } else {
          this.skippedOversize++;
        }
      } catch {
        this.errors++;
      }
      return value;
    })();

    this.inflight.set(fullKey, flight);
    try {
      return await flight;
    } finally {
      this.inflight.delete(fullKey);
    }
  }

  async invalidateKey(namespace: CacheNamespace, key: string): Promise<void> {
    try {
      await this.adapter.del(this.buildKey(namespace, key));
    } catch {
      this.errors++;
    }
  }

  /** Version-bump invalidation guarantees no stale entries in the namespace remain readable. */
  invalidateNamespace(namespace: CacheNamespace): number {
    const next = this.versionOf(namespace) + 1;
    this.versions.set(namespace, next);
    return next;
  }

  getMetrics(): CacheMetrics {
    const total = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      coalesced: this.coalesced,
      writes: this.writes,
      skippedOversize: this.skippedOversize,
      errors: this.errors,
      hitRatio: total > 0 ? Math.round((this.hits / total) * 1000) / 1000 : 0,
      namespaceVersions: Object.fromEntries(this.versions.entries()),
      backend: this.backend,
    };
  }
}

export const sharedCache = new CacheService(new MemoryCacheAdapter(1000), "memory");
