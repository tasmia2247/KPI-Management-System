import { Injectable, Logger } from '@nestjs/common';

interface Entry {
  value: unknown;
  expiresAt: number;
}

/**
 * Application cache for read-mostly data (authenticated principals, system
 * settings, scoring policies, the KRA/KPI library, master data, dashboards).
 *
 * Reads go through `wrap()`, so the database is only queried on a miss; every
 * write path calls `invalidate()` with the namespace it changed, so cached
 * data never outlives a change made through the API.
 *
 * Keys are namespaced `namespace:rest`. The store is in-process, which is
 * correct for a single API instance. To scale out to several instances,
 * re-implement this class over Redis (same four methods) — no caller changes.
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private readonly store = new Map<string, Entry>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries = 5000;
  private hits = 0;
  private misses = 0;

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set(key: string, value: unknown, ttlSeconds: number): void {
    if (this.store.size >= this.maxEntries) this.evict();
    this.store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  /**
   * Returns the cached value for `key`, or runs `loader` once (concurrent
   * callers share the same in-flight load) and caches its result.
   */
  async wrap<T>(
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) {
      this.hits++;
      return cached;
    }
    this.misses++;
    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    const load = loader()
      .then((value) => {
        // Only cache if nobody invalidated this key while it was loading.
        if (this.inflight.get(key) === load && value !== undefined) {
          this.set(key, value, ttlSeconds);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === load) this.inflight.delete(key);
      });
    this.inflight.set(key, load);
    return load;
  }

  /** Drops every key in the given namespaces (or exact keys). */
  invalidate(...prefixes: string[]): void {
    for (const prefix of prefixes) {
      for (const key of this.store.keys()) {
        if (key === prefix || key.startsWith(`${prefix}:`)) {
          this.store.delete(key);
        }
      }
      for (const key of this.inflight.keys()) {
        if (key === prefix || key.startsWith(`${prefix}:`)) {
          this.inflight.delete(key);
        }
      }
    }
  }

  stats() {
    return { entries: this.store.size, hits: this.hits, misses: this.misses };
  }

  private evict(): void {
    const now = Date.now();
    for (const [key, entry] of this.store) {
      if (entry.expiresAt <= now) this.store.delete(key);
    }
    if (this.store.size >= this.maxEntries) {
      // Still full: drop the oldest tenth (Map preserves insertion order).
      let toDrop = Math.ceil(this.maxEntries / 10);
      for (const key of this.store.keys()) {
        this.store.delete(key);
        if (--toDrop <= 0) break;
      }
      this.logger.warn('Cache was full; evicted oldest entries');
    }
  }
}

/** Cache namespaces and TTLs (seconds), kept in one place. */
export const CACHE = {
  principal: { ns: 'principal', ttl: 60 },
  settings: { ns: 'settings', ttl: 300 },
  policy: { ns: 'policy', ttl: 300 },
  master: { ns: 'master', ttl: 300 },
  library: { ns: 'library', ttl: 300 },
  cycles: { ns: 'cycles', ttl: 120 },
  /** Dashboards and reports: short TTL plus invalidation on workflow writes. */
  reports: { ns: 'reports', ttl: 60 },
} as const;
