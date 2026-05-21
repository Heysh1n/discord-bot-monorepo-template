import { LocalDBBase } from "../database.base.js";
import { logDebug, logError, logInfo, logWarn } from "../../functions/logger.js";

export interface DBIndexDef<T> {
  name: string;
  unique?: boolean;
  keyFn: (data: T) => string | string[] | null | undefined;
}

export interface ChangeEvent<T> {
  type: "set" | "update" | "delete" | "clear" | "batch";
  id: string;
  ids?: string[];
  oldValue?: T;
  newValue?: T;
  timestamp: number;
}

class LocalDBRegistryImpl {
  private databases = new Map<string, any>();
  private shutdownBound = false;
  private autoBackupTimer: NodeJS.Timeout | null = null;

  register(db: any): void {
    const tag = db.getTag();
    if (this.databases.has(tag)) {
      logWarn("DB_REG", `⚠️ "${tag}" already registered, replacing`);
    }
    this.databases.set(tag, db);
    logDebug("DB_REG", `📦 Registered: ${tag} (total: ${this.databases.size})`);
  }

  unregister(tag: string): void {
    const db = this.databases.get(tag);
    if (db) {
      db.saveAll();
      this.databases.delete(tag);
      logDebug("DB_REG", `🗑️ Unregistered: ${tag}`);
    }
  }

  get(tag: string): any | undefined {
    return this.databases.get(tag);
  }

  getAll(): any[] {
    return [...this.databases.values()];
  }

  getTags(): string[] {
    return [...this.databases.keys()];
  }

  has(tag: string): boolean {
    return this.databases.has(tag);
  }

  get size(): number {
    return this.databases.size;
  }

  flushAll(): void {
    let ok = 0;
    for (const db of this.databases.values()) {
      try {
        db.saveAll();
        ok++;
      } catch (err) {
        logError("DB_REG", `Flush failed [${db.getTag()}]: ${err}`);
      }
    }
    logInfo("DB_REG", `💾 Flushed ${ok}/${this.databases.size} databases`);
  }

  reloadAll(): void {
    for (const db of this.databases.values()) {
      try {
        db.reload();
      } catch (err) {
        logError("DB_REG", `Reload failed [${db.getTag()}]: ${err}`);
      }
    }
    logInfo("DB_REG", `🔄 Reloaded ${this.databases.size} databases`);
  }

  backupAll(reason = "scheduled"): void {
    for (const db of this.databases.values()) {
      try {
        db.createBackup(reason);
      } catch (err) {
        logError("DB_REG", `Backup failed [${db.getTag()}]: ${err}`);
      }
    }
    logInfo("DB_REG", `📦 Backup complete (${this.databases.size} dbs, reason: ${reason})`);
  }

  invalidateAll(): void {
    for (const db of this.databases.values()) {
      db.invalidate();
    }
  }

  statusAll(): any[] {
    return [...this.databases.values()].map((db) => db.getStatus());
  }

  setupShutdownHooks(): void {
    if (this.shutdownBound) return;
    this.shutdownBound = true;

    const onShutdown = () => {
      logInfo("DB_REG", "🛑 Shutdown — flushing all databases...");
      this.flushAll();
    };

    process.once("SIGINT", onShutdown);
    process.once("SIGTERM", onShutdown);
    process.once("beforeExit", onShutdown);
    logDebug("DB_REG", "🔗 Shutdown hooks installed");
  }

  startAutoBackup(intervalMs = 30 * 60_000, reason = "auto"): void {
    this.stopAutoBackup();
    this.autoBackupTimer = setInterval(() => this.backupAll(reason), intervalMs);
    if (this.autoBackupTimer.unref) this.autoBackupTimer.unref();
    logInfo("DB_REG", `⏰ Auto-backup every ${(intervalMs / 60_000).toFixed(1)}min`);
  }

  stopAutoBackup(): void {
    if (this.autoBackupTimer) {
      clearInterval(this.autoBackupTimer);
      this.autoBackupTimer = null;
    }
  }

  destroy(): void {
    this.stopAutoBackup();
    this.flushAll();
    this.databases.clear();
  }
}

export const LocalDBRegistry = new LocalDBRegistryImpl();

export abstract class EnhancedLocalDB<T extends Record<string, any>> extends LocalDBBase<T> {
  private _indexes = new Map<string, Map<string, Set<string>>>();
  private _indexDefs: DBIndexDef<T>[] = [];
  private _indexesBuilt = false;

  private _changeListeners = new Set<(event: ChangeEvent<T>) => void>();
  private _changeLog: ChangeEvent<T>[] = [];
  private _maxChangeLogSize: number;

  private _ttlMap = new Map<string, { expiresAt: number; timerId: NodeJS.Timeout }>();
  private _ttlCleanupTimer: NodeJS.Timeout | null = null;
  private _ttlCleanupIntervalMs: number;

  private _stats = {
    reads: 0,
    writes: 0,
    cacheHits: 0,
    cacheMisses: 0,
    indexLookups: 0,
    batchOps: 0,
    ttlExpirations: 0,
    createdAt: Date.now(),
  };

  constructor(tag: string, config?: any, logging?: any) {
    super(tag, config, logging);
    this._maxChangeLogSize = config?.maxChangeLogSize ?? 200;
    this._ttlCleanupIntervalMs = config?.ttlCleanupIntervalMs ?? 60_000;

    if (config?.autoRegister !== false) {
      LocalDBRegistry.register(this);
    }
  }

  defineIndex(def: DBIndexDef<T>): void {
    this._indexDefs.push(def);
    this._indexes.set(def.name, new Map());

    if (this.cache) {
      this._rebuildSingleIndex(def);
    }
  }

  findByIndex(indexName: string, key: string): T[] {
    this._ensureIndexes();
    this._stats.indexLookups++;

    const idx = this._indexes.get(indexName);
    if (!idx) {
      logWarn(this.tag, `Index "${indexName}" not defined`);
      return [];
    }

    const ids = idx.get(key);
    if (!ids || ids.size === 0) return [];

    const data = this.load();
    const results: T[] = [];
    for (const id of ids) {
      if (data[id]) results.push(data[id]);
    }
    return results;
  }

  findOneByIndex(indexName: string, key: string): { id: string; data: T } | null {
    this._ensureIndexes();
    this._stats.indexLookups++;

    const idx = this._indexes.get(indexName);
    if (!idx) return null;

    const ids = idx.get(key);
    if (!ids || ids.size === 0) return null;

    const firstId = ids.values().next().value;
    if (!firstId) return null;

    const data = this.get(firstId);
    return data ? { id: firstId, data } : null;
  }

  existsInIndex(indexName: string, key: string): boolean {
    this._ensureIndexes();
    const idx = this._indexes.get(indexName);
    if (!idx) return false;
    const set = idx.get(key);
    return !!set && set.size > 0;
  }

  getIndexKeys(indexName: string): string[] {
    this._ensureIndexes();
    const idx = this._indexes.get(indexName);
    return idx ? [...idx.keys()] : [];
  }

  getIndexSize(indexName: string): number {
    this._ensureIndexes();
    return this._indexes.get(indexName)?.size ?? 0;
  }

  private _ensureIndexes(): void {
    if (this._indexesBuilt || this._indexDefs.length === 0) return;
    this.load();
  }

  private _rebuildAllIndexes(): void {
    for (const def of this._indexDefs) {
      this._rebuildSingleIndex(def);
    }
  }

  private _rebuildSingleIndex(def: DBIndexDef<T>): void {
    const idx = new Map<string, Set<string>>();
    const data = this.cache ?? {};

    for (const [id, item] of Object.entries(data)) {
      for (const key of this._extractKeys(def, item)) {
        let set = idx.get(key);
        if (!set) {
          set = new Set();
          idx.set(key, set);
        }
        set.add(id);
      }
    }
    this._indexes.set(def.name, idx);
  }

  private _extractKeys(def: DBIndexDef<T>, data: T): string[] {
    const raw = def.keyFn(data);
    if (raw == null) return [];
    return Array.isArray(raw) ? raw.filter(Boolean) : [raw];
  }

  private _addToIndexes(id: string, data: T): void {
    for (const def of this._indexDefs) {
      const idx = this._indexes.get(def.name);
      if (!idx) continue;
      for (const key of this._extractKeys(def, data)) {
        let set = idx.get(key);
        if (!set) {
          set = new Set();
          idx.set(key, set);
        }
        set.add(id);
      }
    }
  }

  private _removeFromIndexes(id: string, data: T): void {
    for (const def of this._indexDefs) {
      const idx = this._indexes.get(def.name);
      if (!idx) continue;
      for (const key of this._extractKeys(def, data)) {
        const set = idx.get(key);
        if (set) {
          set.delete(id);
          if (set.size === 0) idx.delete(key);
        }
      }
    }
  }

  onChange(listener: (event: ChangeEvent<T>) => void): () => void {
    this._changeListeners.add(listener);
    return () => this._changeListeners.delete(listener);
  }

  offChange(listener: (event: ChangeEvent<T>) => void): void {
    this._changeListeners.delete(listener);
  }

  getChangeLog(): ChangeEvent<T>[] {
    return this._changeLog;
  }

  clearChangeLog(): void {
    this._changeLog.length = 0;
  }

  private _emitChange(event: ChangeEvent<T>): void {
    this._changeLog.push(event);
    if (this._changeLog.length > this._maxChangeLogSize) {
      this._changeLog.splice(0, this._changeLog.length - this._maxChangeLogSize);
    }

    for (const listener of this._changeListeners) {
      try {
        listener(event);
      } catch (err) {
        logError(this.tag, `Change listener error: ${err}`);
      }
    }
  }

  setWithTTL(id: string, data: T, ttlMs: number): void {
    this.set(id, data);
    this._setTTLTimer(id, ttlMs);
  }

  setTTL(id: string, ttlMs: number): boolean {
    if (!this.exists(id)) return false;
    this._setTTLTimer(id, ttlMs);
    return true;
  }

  removeTTL(id: string): boolean {
    return this._clearTTLTimer(id);
  }

  getRemainingTTL(id: string): number | null {
    const entry = this._ttlMap.get(id);
    if (!entry) return null;
    const remaining = entry.expiresAt - Date.now();
    return remaining > 0 ? remaining : 0;
  }

  hasTTL(id: string): boolean {
    return this._ttlMap.has(id);
  }

  startTTLCleanup(): void {
    this.stopTTLCleanup();
    this._ttlCleanupTimer = setInterval(
      () => this._cleanupExpiredTTLs(),
      this._ttlCleanupIntervalMs
    );
    if (this._ttlCleanupTimer.unref) this._ttlCleanupTimer.unref();
  }

  stopTTLCleanup(): void {
    if (this._ttlCleanupTimer) {
      clearInterval(this._ttlCleanupTimer);
      this._ttlCleanupTimer = null;
    }
  }

  private _setTTLTimer(id: string, ttlMs: number): void {
    this._clearTTLTimer(id);
    const expiresAt = Date.now() + ttlMs;
    const timerId = setTimeout(() => this._onTTLExpired(id), ttlMs);
    if (timerId.unref) timerId.unref();
    this._ttlMap.set(id, { expiresAt, timerId });
  }

  private _clearTTLTimer(id: string): boolean {
    const entry = this._ttlMap.get(id);
    if (!entry) return false;
    clearTimeout(entry.timerId);
    this._ttlMap.delete(id);
    return true;
  }

  private _onTTLExpired(id: string): void {
    this._ttlMap.delete(id);
    if (this.exists(id)) {
      logDebug(this.tag, `⏰ TTL expired: ${id}`);
      this.delete(id);
      this._stats.ttlExpirations++;
    }
  }

  private _cleanupExpiredTTLs(): void {
    const now = Date.now();
    for (const [id, entry] of this._ttlMap) {
      if (entry.expiresAt <= now) {
        this._onTTLExpired(id);
      }
    }
  }

  override get(id: string): T | null {
    this._stats.reads++;
    const result = super.get(id);
    if (result !== null) this._stats.cacheHits++;
    else this._stats.cacheMisses++;
    return result;
  }

  override set(id: string, data: T): void {
    const db = this.load();
    const oldValue = db[id] as T | undefined;
    if (oldValue) this._removeFromIndexes(id, oldValue);
    
    super.set(id, data);
    
    this._addToIndexes(id, data);
    this._stats.writes++;
    
    this._emitChange({
      type: "set",
      id,
      oldValue,
      newValue: data,
      timestamp: Date.now(),
    });
  }

  override update(id: string, partial: Partial<T>): T | null {
    const db = this.load();
    const oldValue = db[id] as T | undefined;
    if (oldValue) this._removeFromIndexes(id, oldValue);

    const result = super.update(id, partial);
    
    if (result) {
      this._addToIndexes(id, result);
      this._stats.writes++;
      this._emitChange({
        type: "update",
        id,
        oldValue,
        newValue: result,
        timestamp: Date.now(),
      });
    }
    return result;
  }

  override delete(id: string): boolean {
    const db = this.load();
    const oldValue = db[id] as T | undefined;
    if (oldValue) this._removeFromIndexes(id, oldValue);
    
    this._clearTTLTimer(id);
    
    const deleted = super.delete(id);
    
    if (deleted) {
      this._stats.writes++;
      this._emitChange({
        type: "delete",
        id,
        oldValue,
        timestamp: Date.now(),
      });
    }
    return deleted;
  }

  override clear(): void {
    for (const [id] of this._ttlMap) {
      this._clearTTLTimer(id);
    }
    super.clear();

    for (const def of this._indexDefs) {
      this._indexes.set(def.name, new Map());
    }
    this._stats.writes++;
    
    this._emitChange({
      type: "clear",
      id: "*",
      timestamp: Date.now(),
    });
  }

  override invalidate(): void {
    this._indexesBuilt = false;
    super.invalidate();
  }

  override reload(): any {
    this._indexesBuilt = false;
    return super.reload();
  }

  protected override onLoaded(_data: Record<string, T>): void {
    if (this._indexDefs.length > 0) {
      this._rebuildAllIndexes();
    }
    this._indexesBuilt = true;
  }

  setMany(entries: { id: string; data: T }[]): number {
    if (entries.length === 0) return 0;
    
    const db = this.load();
    const ids: string[] = [];
    
    for (const { id, data } of entries) {
      const old = db[id] as T | undefined;
      if (old) this._removeFromIndexes(id, old);
      
      db[id] = data;
      this._addToIndexes(id, data);
      ids.push(id);
    }
    
    this.save(db);
    this._stats.writes += entries.length;
    this._stats.batchOps++;
    
    this._emitChange({
      type: "batch",
      id: "*",
      ids,
      timestamp: Date.now(),
    });
    
    return entries.length;
  }

  updateMany(updates: { id: string; data: Partial<T> }[]): number {
    if (updates.length === 0) return 0;
    
    const db = this.load();
    let count = 0;
    const ids: string[] = [];
    
    for (const { id, data } of updates) {
      const item = db[id] as T | undefined;
      if (!item) continue;
      
      this._removeFromIndexes(id, item);
      
      // Предполагаем, что deepMerge есть в LocalDBBase
      db[id] = (this as any).deepMerge(item, data);
      
      this._addToIndexes(id, db[id] as T);
      ids.push(id);
      count++;
    }
    
    if (count > 0) {
      this.save(db);
      this._stats.writes += count;
      this._stats.batchOps++;
      this._emitChange({ type: "batch", id: "*", ids, timestamp: Date.now() });
    }
    
    return count;
  }

  deleteMany(ids: string[]): number {
    if (ids.length === 0) return 0;
    
    const db = this.load();
    let count = 0;
    const deletedIds: string[] = [];
    
    for (const id of ids) {
      if (!(id in db)) continue;
      
      this._removeFromIndexes(id, db[id] as T);
      this._clearTTLTimer(id);
      
      delete db[id];
      deletedIds.push(id);
      count++;
    }
    
    if (count > 0) {
      this.save(db);
      this._stats.writes += count;
      this._stats.batchOps++;
      this._emitChange({
        type: "batch",
        id: "*",
        ids: deletedIds,
        timestamp: Date.now(),
      });
    }
    
    return count;
  }

  deleteWhere(predicate: (id: string, data: T) => boolean): number {
    const toDelete = this.find(predicate).map(([id]) => id);
    return this.deleteMany(toDelete);
  }

  groupBy(keyFn: (id: string, data: T) => string): Record<string, { id: string; data: T }[]> {
    const result: Record<string, { id: string; data: T }[]> = {};
    for (const [id, data] of Object.entries(this.load())) {
      const key = keyFn(id, data as T);
      if (!result[key]) result[key] = [];
      result[key].push({ id, data: data as T });
    }
    return result;
  }

  map<R>(mapFn: (id: string, data: T) => R): R[] {
    return Object.entries(this.load()).map(([id, data]) => mapFn(id, data as T));
  }

  reduce<R>(reduceFn: (acc: R, id: string, data: T) => R, initial: R): R {
    let result = initial;
    for (const [id, data] of Object.entries(this.load())) {
      result = reduceFn(result, id, data as T);
    }
    return result;
  }

  sumBy(fieldFn: (data: T) => number): number {
    return this.reduce((sum, _, data) => sum + fieldFn(data), 0);
  }

  countBy(keyFn: (id: string, data: T) => string): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [id, data] of Object.entries(this.load())) {
      const key = keyFn(id, data as T);
      result[key] = (result[key] || 0) + 1;
    }
    return result;
  }

  forEach(callback: (id: string, data: T) => void): void {
    for (const [id, data] of Object.entries(this.load())) {
      callback(id, data as T);
    }
  }

  getAccessStats() {
    return { ...this._stats };
  }

  resetStats(): void {
    this._stats = {
      reads: 0,
      writes: 0,
      cacheHits: 0,
      cacheMisses: 0,
      indexLookups: 0,
      batchOps: 0,
      ttlExpirations: 0,
      createdAt: Date.now(),
    };
  }

  getEnhancedStatus(): any {
    return {
      ...(this.getStatus() as any),
      indexes: this._indexDefs.map((d) => ({
        name: d.name,
        unique: d.unique ?? false,
        keys: this._indexes.get(d.name)?.size ?? 0,
      })),
      ttlEntries: this._ttlMap.size,
      changeListeners: this._changeListeners.size,
      changeLogSize: this._changeLog.length,
      stats: this.getAccessStats(),
    };
  }

  destroy(): void {
    this.saveAll();
    this.stopTTLCleanup();
    for (const [id] of this._ttlMap) {
      this._clearTTLTimer(id);
    }
    this._changeListeners.clear();
    this._changeLog.length = 0;
    LocalDBRegistry.unregister(this.tag);
  }
}