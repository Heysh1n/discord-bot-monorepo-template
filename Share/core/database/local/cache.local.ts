import fs from "fs";
import path from "path";
import { getBotPaths } from "../../../constants.js";
import { logDebug, logError, logInfo, logWarn } from "../../functions/logger.js";

export interface CacheConfig<T = any> {
  maxSize?: number;
  defaultTTL?: number;
  cleanupIntervalMs?: number;
  persistPath?: string | null;
  persistIntervalMs?: number;
  onEvict?: (key: string, value: T) => void;
}

const DEFAULT_CONFIG = {
  maxSize: 1000,
  defaultTTL: 0,
  cleanupIntervalMs: 60_000,
  persistPath: null,
  persistIntervalMs: 30_000,
};

interface CacheEntry<T> {
  v: T;
  c: number; // createdAt
  a: number; // accessedAt
  n: number; // accessCount
  e: number | null; // expiresAt
}

export class SmartCache<T> {
  public dirty = false;
  public createdAt: number;
  
  private store: Map<string, CacheEntry<T>>;
  private config: Required<Omit<CacheConfig<T>, 'onEvict'>> & { onEvict?: (key: string, value: T) => void };
  private cleanupTimer: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;

  private _hits = 0;
  private _misses = 0;
  private _sets = 0;
  private _deletes = 0;
  private _evictions = 0;
  private _expired = 0;
  private _persistWrites = 0;

  constructor(public readonly name: string, config?: CacheConfig<T>) {
    this.config = { ...DEFAULT_CONFIG, ...config } as any;
    this.store = new Map();
    this.createdAt = Date.now();

    if (this.config.persistPath) {
      this._restore();
    }
    if (this.config.cleanupIntervalMs > 0) {
      this._startCleanup();
    }
    if (this.config.persistPath && this.config.persistIntervalMs > 0) {
      this._startPersist();
    }
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this._misses++;
      return undefined;
    }

    if (entry.e !== null && entry.e <= Date.now()) {
      this.store.delete(key);
      this._expired++;
      this._misses++;
      return undefined;
    }

    this.store.delete(key);
    entry.a = Date.now();
    entry.n++;
    this.store.set(key, entry);
    this._hits++;
    return entry.v;
  }

  set(key: string, value: T, ttlMs?: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }

    if (this.config.maxSize > 0 && this.store.size >= this.config.maxSize) {
      this._evictOne();
    }

    const ttl = ttlMs ?? this.config.defaultTTL;
    const now = Date.now();
    const entry: CacheEntry<T> = {
      v: value,
      c: now,
      a: now,
      n: 0,
      e: ttl > 0 ? now + ttl : null,
    };

    this.store.set(key, entry);
    this._sets++;
    this.dirty = true;
  }

  has(key: string): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;

    if (entry.e !== null && entry.e <= Date.now()) {
      this.store.delete(key);
      this._expired++;
      return false;
    }
    return true;
  }

  delete(key: string): boolean {
    const deleted = this.store.delete(key);
    if (deleted) {
      this._deletes++;
      this.dirty = true;
    }
    return deleted;
  }

  clear(): void {
    this._deletes += this.store.size;
    this.store.clear();
    this.dirty = true;
  }

  getOrSet(key: string, factory: () => T, ttlMs?: number): T {
    const existing = this.get(key);
    if (existing !== undefined) return existing;

    const value = factory();
    this.set(key, value, ttlMs);
    return value;
  }

  async getOrSetAsync(key: string, factory: () => Promise<T>, ttlMs?: number): Promise<T> {
    const existing = this.get(key);
    if (existing !== undefined) return existing;

    const value = await factory();
    this.set(key, value, ttlMs);
    return value;
  }

  patch(key: string, updater: (current: T) => T): T | undefined {
    const current = this.get(key);
    if (current === undefined) return undefined;

    const updated = updater(current);
    const entry = this.store.get(key);
    const remainingTTL = entry?.e !== null && entry?.e !== undefined
      ? Math.max(0, entry.e - Date.now())
      : undefined;

    this.set(key, updated, remainingTTL);
    return updated;
  }

  touch(key: string, ttlMs?: number): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;

    if (entry.e !== null && entry.e <= Date.now()) {
      this.store.delete(key);
      this._expired++;
      return false;
    }

    const ttl = ttlMs ?? this.config.defaultTTL;
    if (ttl > 0) {
      entry.e = Date.now() + ttl;
    }
    entry.a = Date.now();
    return true;
  }

  getRemainingTTL(key: string): number | null {
    const entry = this.store.get(key);
    if (!entry || entry.e === null) return null;
    return Math.max(0, entry.e - Date.now());
  }

  getMany(keys: string[]): Map<string, T> {
    const result = new Map<string, T>();
    for (const key of keys) {
      const value = this.get(key);
      if (value !== undefined) {
        result.set(key, value);
      }
    }
    return result;
  }

  setMany(entries: [string, T][], ttlMs?: number): void {
    for (const [key, value] of entries) {
      this.set(key, value, ttlMs);
    }
  }

  deleteByPrefix(prefix: string): number {
    let count = 0;
    for (const key of [...this.store.keys()]) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        count++;
      }
    }
    if (count > 0) {
      this._deletes += count;
      this.dirty = true;
    }
    return count;
  }

  deleteByPredicate(fn: (key: string, value: T) => boolean): number {
    let count = 0;
    for (const [key, entry] of this.store) {
      if (fn(key, entry.v)) {
        this.store.delete(key);
        count++;
      }
    }
    if (count > 0) {
      this._deletes += count;
      this.dirty = true;
    }
    return count;
  }

  get size(): number {
    return this.store.size;
  }

  get capacity(): number {
    return this.config.maxSize;
  }

  keys(): string[] {
    return [...this.store.keys()];
  }

  values(): T[] {
    const now = Date.now();
    const result: T[] = [];
    for (const [key, entry] of this.store) {
      if (entry.e !== null && entry.e <= now) {
        this.store.delete(key);
        this._expired++;
        continue;
      }
      result.push(entry.v);
    }
    return result;
  }

  entries(): [string, T][] {
    const now = Date.now();
    const result: [string, T][] = [];
    for (const [key, entry] of this.store) {
      if (entry.e !== null && entry.e <= now) {
        this.store.delete(key);
        this._expired++;
        continue;
      }
      result.push([key, entry.v]);
    }
    return result;
  }

  getStats() {
    const total = this._hits + this._misses;
    return {
      hits: this._hits,
      misses: this._misses,
      sets: this._sets,
      deletes: this._deletes,
      evictions: this._evictions,
      expired: this._expired,
      hitRate: total > 0 ? this._hits / total : 0,
      size: this.store.size,
      maxSize: this.config.maxSize,
      persistWrites: this._persistWrites,
      uptime: Date.now() - this.createdAt,
    };
  }

  resetStats(): void {
    this._hits = 0;
    this._misses = 0;
    this._sets = 0;
    this._deletes = 0;
    this._evictions = 0;
    this._expired = 0;
    this._persistWrites = 0;
  }

  private _evictOne(): void {
    const firstKey = this.store.keys().next().value;
    if (firstKey === undefined) return;

    const entry = this.store.get(firstKey);
    this.store.delete(firstKey);
    this._evictions++;

    if (this.config.onEvict && entry) {
      try {
        this.config.onEvict(firstKey, entry.v);
      } catch {
        // Ignore callback errors
      }
    }
  }

  private _startCleanup(): void {
    this.cleanupTimer = setInterval(() => this._cleanup(), this.config.cleanupIntervalMs);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  private _cleanup(): void {
    const now = Date.now();
    let cleaned = 0;
    for (const [key, entry] of this.store) {
      if (entry.e !== null && entry.e <= now) {
        this.store.delete(key);
        this._expired++;
        cleaned++;
      }
    }
    if (cleaned > 0) {
      this.dirty = true;
      logDebug(`CACHE:${this.name}`, `🧹 Cleaned ${cleaned} expired entries`);
    }
  }

  private _getFullPersistPath(): string | null {
    if (!this.config.persistPath) return null;
    if (path.isAbsolute(this.config.persistPath)) {
      return this.config.persistPath;
    }
    try {
      return path.join(getBotPaths().cache, this.config.persistPath);
    } catch {
      return this.config.persistPath;
    }
  }

  private _startPersist(): void {
    this.persistTimer = setInterval(() => {
      if (this.dirty) this.persist();
    }, this.config.persistIntervalMs);
    if (this.persistTimer.unref) this.persistTimer.unref();
  }

  public persist(): void {
    const filePath = this._getFullPersistPath();
    if (!filePath) return;

    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const now = Date.now();
      const data: any[] = [];

      for (const [key, entry] of this.store) {
        if (entry.e !== null && entry.e <= now) continue;
        data.push({ k: key, v: entry.v, e: entry.e });
      }

      fs.writeFileSync(filePath, JSON.stringify(data), "utf-8");
      this.dirty = false;
      this._persistWrites++;
      logDebug(`CACHE:${this.name}`, `💾 Persisted ${data.length} entries`);
    } catch (err) {
      logError(`CACHE:${this.name}`, `Persist failed: ${err}`);
    }
  }

  private _restore(): void {
    const filePath = this._getFullPersistPath();
    if (!filePath || !fs.existsSync(filePath)) return;

    try {
      const raw = fs.readFileSync(filePath, "utf-8");
      const data = JSON.parse(raw);
      const now = Date.now();
      let loaded = 0;
      let skipped = 0;

      for (const { k, v, e } of data) {
        if (e !== null && e <= now) {
          skipped++;
          continue;
        }
        if (this.config.maxSize > 0 && this.store.size >= this.config.maxSize) {
          break;
        }

        this.store.set(k, {
          v,
          c: now,
          a: now,
          n: 0,
          e,
        });
        loaded++;
      }
      logInfo(`CACHE:${this.name}`, `📂 Restored ${loaded} entries (${skipped} expired, skipped)`);
    } catch (err) {
      logWarn(`CACHE:${this.name}`, `Restore failed: ${err}`);
    }
  }

  public destroy(): void {
    if (this.config.persistPath && this.dirty) {
      this.persist();
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.persistTimer) {
      clearInterval(this.persistTimer);
      this.persistTimer = null;
    }
    this.store.clear();
    CacheManager.remove(this.name);
  }
}

class CacheManagerImpl {
  private caches = new Map<string, SmartCache<any>>();

  create<T>(name: string, config?: CacheConfig<T>): SmartCache<T> {
    if (this.caches.has(name)) {
      return this.caches.get(name) as SmartCache<T>;
    }
    const cache = new SmartCache<T>(name, config);
    this.caches.set(name, cache);
    return cache;
  }

  get<T = any>(name: string): SmartCache<T> | undefined {
    return this.caches.get(name) as SmartCache<T> | undefined;
  }

  has(name: string): boolean {
    return this.caches.has(name);
  }

  remove(name: string): void {
    this.caches.delete(name);
  }

  destroy(name: string): void {
    const cache = this.caches.get(name);
    if (cache) {
      cache.destroy();
    }
  }

  destroyAll(): void {
    for (const cache of this.caches.values()) {
      cache.destroy();
    }
    this.caches.clear();
  }

  persistAll(): void {
    for (const cache of this.caches.values()) {
      cache.persist();
    }
  }

  clearAll(): void {
    for (const cache of this.caches.values()) {
      cache.clear();
    }
  }

  statsAll(): Record<string, any> {
    const result: Record<string, any> = {};
    for (const [name, cache] of this.caches) {
      result[name] = cache.getStats();
    }
    return result;
  }

  names(): string[] {
    return [...this.caches.keys()];
  }

  get size(): number {
    return this.caches.size;
  }
}

export const CacheManager = new CacheManagerImpl();

let _actionCache: SmartCache<any> | null = null;

export function getActionCache() {
  if (!_actionCache) {
    _actionCache = CacheManager.create("action-cache", {
      maxSize: 10_000,
      defaultTTL: 24 * 60 * 60_000,
      persistPath: "cache.json",
      persistIntervalMs: 30_000,
      cleanupIntervalMs: 5 * 60_000,
    });
  }
  return _actionCache;
}

export const ActionCache = new Proxy({} as SmartCache<any>, {
  get(_, prop) {
    return Reflect.get(getActionCache(), prop);
  },
});