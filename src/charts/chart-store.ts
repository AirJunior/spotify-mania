// Persistent chart storage. IndexedDB in the browser/Spotify; an in-memory
// store when IndexedDB is unavailable (and for tests).

import type { Chart } from "../core/chart/chart.ts";

export interface StoredChart {
  chart: Chart;
  addedAt: number;
  updatedAt: number;
}

export interface ChartStore {
  readonly kind: "indexeddb" | "memory";
  list(): Promise<StoredChart[]>;
  get(id: string): Promise<StoredChart | null>;
  put(chart: Chart): Promise<void>;
  delete(id: string): Promise<boolean>;
}

export class MemoryChartStore implements ChartStore {
  readonly kind = "memory" as const;
  private readonly map = new Map<string, StoredChart>();
  async list() {
    return [...this.map.values()].map((r) => structuredClone(r));
  }
  async get(id: string) {
    const r = this.map.get(id);
    return r ? structuredClone(r) : null;
  }
  async put(chart: Chart) {
    const now = Date.now();
    const prev = this.map.get(chart.id!);
    this.map.set(chart.id!, { chart: structuredClone(chart), addedAt: prev?.addedAt ?? now, updatedAt: now });
  }
  async delete(id: string) {
    return this.map.delete(id);
  }
}

const DB = "spotify-mania";
const STORE = "charts";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

export class IdbChartStore implements ChartStore {
  readonly kind = "indexeddb" as const;
  private dbp: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    this.dbp ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE, { keyPath: "chart.id" });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error("Could not open IndexedDB"));
      open.onblocked = () => reject(new Error("IndexedDB is blocked by another tab"));
    });
    return this.dbp;
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.db()).transaction(STORE, mode).objectStore(STORE);
  }

  async list(): Promise<StoredChart[]> {
    return req((await this.store("readonly")).getAll() as IDBRequest<StoredChart[]>);
  }
  async get(id: string): Promise<StoredChart | null> {
    return ((await req((await this.store("readonly")).get(id))) as StoredChart | undefined) ?? null;
  }
  async put(chart: Chart): Promise<void> {
    const prev = await this.get(chart.id!);
    const now = Date.now();
    await req((await this.store("readwrite")).put({ chart, addedAt: prev?.addedAt ?? now, updatedAt: now } satisfies StoredChart));
  }
  async delete(id: string): Promise<boolean> {
    const had = (await this.get(id)) !== null;
    await req((await this.store("readwrite")).delete(id));
    return had;
  }
}

export function openChartStore(): ChartStore {
  return typeof indexedDB !== "undefined" ? new IdbChartStore() : new MemoryChartStore();
}
