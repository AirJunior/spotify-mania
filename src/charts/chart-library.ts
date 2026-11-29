// Chart sources combined: built-in charts (read-only) + stored charts
// (editor, imported, user, generated). Independent of Spotify playback.

import { DIFFICULTIES, makeChartId, parseChart, serializeChart, type Chart, type ParseResult } from "../core/chart/chart.ts";
import type { ChartStore } from "./chart-store.ts";

export type ChartOrigin = "builtin" | "stored";
/** How a chart came to be, for filtering and labelling. */
export type ChartKind = "built-in" | "generated" | "authored";

export interface ChartRecord {
  chart: Chart;
  origin: ChartOrigin;
  kind: ChartKind;
  addedAt: number | null;
}

export interface SongGroup {
  key: string;
  trackId: string | null;
  title: string;
  artist: string;
  records: ChartRecord[];
}

export const KIND_LABELS: Record<ChartKind, string> = { "built-in": "Built-in", generated: "Generated", authored: "Authored" };

export function kindOf(chart: Chart, origin: ChartOrigin): ChartKind {
  if (origin === "builtin") return "built-in";
  return chart.meta.generated ? "generated" : "authored";
}

const diffRank = (d: string) => {
  const i = (DIFFICULTIES as readonly string[]).indexOf(d);
  return i < 0 ? 99 : i;
};

/** Groups charts by song, difficulties in Beginner → Expert order. */
export function groupBySong(records: readonly ChartRecord[]): SongGroup[] {
  const groups = new Map<string, SongGroup>();
  for (const r of records) {
    const m = r.chart.meta;
    const key = m.trackId ?? `untracked:${m.title.toLowerCase()}|${m.artist.toLowerCase()}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, trackId: m.trackId, title: m.title, artist: m.artist, records: [] }));
    g.records.push(r);
  }
  for (const g of groups.values()) g.records.sort((a, b) => diffRank(a.chart.meta.difficulty) - diffRank(b.chart.meta.difficulty) || (a.chart.meta.level ?? 0) - (b.chart.meta.level ?? 0));
  return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** Same chart apart from storage timestamps. */
function sameContent(a: Chart, b: Chart): boolean {
  const strip = (c: Chart) => serializeChart({ ...c, meta: { ...c.meta, createdAt: "", updatedAt: "" } });
  return strip(a) === strip(b);
}

/**
 * The difficulties of one song carry identical beat/section events and tempo
 * points; loaded from storage they are separate copies. Point them at one
 * shared array instead (charts are never edited in place), which saves memory
 * roughly in proportion to the number of difficulties per song.
 */
export function shareParts(charts: Chart[]): void {
  const seen = new Map<string, unknown>();
  const share = <T>(v: T): T => {
    const k = JSON.stringify(v);
    const hit = seen.get(k);
    if (hit !== undefined) return hit as T;
    seen.set(k, v);
    return v;
  };
  for (const c of charts) {
    if (c.events?.length) c.events = share(c.events);
    if (c.timing?.bpm?.length) c.timing.bpm = share(c.timing.bpm);
  }
}

export class ChartLibrary {
  readonly store: ChartStore;
  private readonly builtins: Chart[];
  private cache: ChartRecord[] | null = null;
  /** Bumped on every change so screens can refresh. */
  version = 0;

  constructor(store: ChartStore, builtins: Chart[]) {
    this.store = store;
    this.builtins = builtins;
  }

  async all(): Promise<ChartRecord[]> {
    if (this.cache) return this.cache;
    const stored = await this.store.list();
    shareParts(stored.map((s) => s.chart));
    this.cache = [
      ...this.builtins.map((chart) => ({ chart, origin: "builtin" as const, kind: "built-in" as const, addedAt: null })),
      ...stored.map((s) => ({ chart: s.chart, origin: "stored" as const, kind: kindOf(s.chart, "stored"), addedAt: s.addedAt })),
    ];
    return this.cache;
  }

  async forSong(trackId: string): Promise<ChartRecord[]> {
    return (await this.all()).filter((r) => r.chart.meta.trackId === trackId).sort((a, b) => diffRank(a.chart.meta.difficulty) - diffRank(b.chart.meta.difficulty));
  }

  isBuiltin(id: string): boolean {
    return this.builtins.some((c) => c.id === id);
  }

  async save(charts: Chart[]): Promise<void> {
    const stamp = new Date().toISOString();
    for (const c of charts) {
      if (this.isBuiltin(c.id!)) throw new Error("Built-in charts can't be overwritten.");
      await this.store.put({ ...c, meta: { ...c.meta, createdAt: c.meta.createdAt && !c.meta.createdAt.startsWith("1970") ? c.meta.createdAt : stamp, updatedAt: stamp } });
    }
    this.invalidate();
  }

  async remove(id: string): Promise<boolean> {
    if (this.isBuiltin(id)) return false;
    const ok = await this.store.delete(id);
    this.invalidate();
    return ok;
  }

  /** Parses and stores an imported file. Id clashes with different content get a new id. */
  async import(text: string): Promise<ParseResult> {
    const res = parseChart(text);
    if (!res.ok) return res;
    const chart = res.chart;
    chart.meta = { ...chart.meta, source: chart.meta.source === "builtin" ? "import" : chart.meta.source };
    const clash = this.isBuiltin(chart.id!) || (await this.store.get(chart.id!)) !== null;
    if (clash) {
      const existing = (await this.all()).find((r) => r.chart.id === chart.id)?.chart;
      if (existing && sameContent(existing, chart)) return { ...res, warnings: [...res.warnings, "This chart was already in your library."] };
      chart.id = `${makeChartId(chart)}-${Date.now().toString(36)}`;
      res.warnings.push("A chart with the same id existed, so this one was saved under a new id.");
    }
    await this.save([chart]);
    return res;
  }

  export(chart: Chart): { filename: string; json: string } {
    const name = `${chart.meta.title} - ${chart.meta.difficulty}`.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
    return { filename: `${name}.smchart.json`, json: serializeChart(chart) };
  }

  invalidate(): void {
    this.cache = null;
    this.version++;
  }
}
