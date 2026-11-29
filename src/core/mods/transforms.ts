// Chart transformation pipeline for mods.
//
//   source chart ──(structure: Double Trouble, Hold Hunter)──▶ base chart
//   base chart  ──(lanes: Mirror, Shuffle, Switcheroo)──▶ played chart
//
// The source is never mutated. `base` is what records and ghosts refer to
// (lane mods keep it, so Mirror still matches normal records); `index` maps
// every played note to its base note. Results are validated (an invalid result
// throws with the mod's name instead of silently falling back) and cached by
// chart content, the chart-affecting mod settings, the seed and TRANSFORM_VERSION.
// Every step is deterministic: the same chart + selection always gives the same notes.

import { rng } from "../../analysis/dsp.ts";
import { compareNotes, hashString, validateChart, type Chart, type Lane, type Note } from "../chart/chart.ts";
import { has, MOD_BY_ID, scoringIdentity, settingsOf, TRANSFORM_VERSION, type ModSelection } from "./registry.ts";

export interface Marker {
  /** Song time (chart time + offset) when it takes effect. */
  t: number;
  text: string;
}

export interface Transformed {
  /** What is played. */
  chart: Chart;
  /** The chart records and ghosts belong to (structure mods applied, lanes not). */
  base: Chart;
  /** Played note index → base note index. */
  index: Int32Array;
  /** Lane switches to announce (Switcheroo). */
  markers: Marker[];
  /** Chart mods applied, in order. */
  applied: string[];
  /** Notes added / converted, for the preview. */
  stats: { added: number; holdsMade: number };
}

const CHART_MODS = ["doubleTrouble", "holdHunter", "mirror", "shuffle", "switcheroo"];

/** Key of everything that affects the transformed notes (for caching and identity). */
export function chartModKey(sel: ModSelection): string {
  const ms = sel.mods.filter((m) => CHART_MODS.includes(m.id));
  if (!ms.length) return "";
  const seeded = ms.some((m) => MOD_BY_ID.get(m.id)!.seeded);
  return `v${TRANSFORM_VERSION}:${ms.map((m) => `${m.id}(${Object.keys(m.settings).sort().map((k) => `${k}=${m.settings[k]}`).join(",")})`).join("+")}${seeded ? `#${sel.seed}` : ""}`;
}

const seedFor = (sel: ModSelection, salt: string) => (sel.seed * 2654435761) ^ parseInt(hashString(salt), 36);

// ---------- Musical boundaries (Switcheroo, Chaos) ----------

/**
 * Times (chart time, no offset) where the music turns over: every N bars from
 * the chart's downbeat markers or its BPM grid, or its phrase markers; failing
 * all of those, every 20 s. The first boundary is never before the first note.
 */
export function boundaries(chart: Chart, every: string): number[] {
  const notes = chart.notes;
  if (!notes.length) return [];
  const first = notes[0]!.t;
  const last = Math.max(...notes.map((n) => n.end ?? n.t));
  const ev = chart.events ?? [];
  let pts: number[] = [];
  if (every === "phrase") pts = ev.filter((e) => e.type === "phrase").map((e) => e.t);
  else {
    const bars = Number(every) || 8;
    const downs = ev.filter((e) => e.type === "downbeat").map((e) => e.t).sort((a, b) => a - b);
    if (downs.length > bars) pts = downs.filter((_, i) => i > 0 && i % bars === 0);
    else {
      const bpm = (chart.timing.bpm ?? []).find((p) => p.bpm > 0);
      if (bpm) for (let t = bpm.t + (60000 / bpm.bpm) * 4 * bars; t < last; t += (60000 / bpm.bpm) * 4 * bars) pts.push(t);
    }
  }
  if (pts.length < 1) for (let t = first + 20000; t < last; t += 20000) pts.push(t);
  return pts.filter((t) => t > first + 1000 && t < last - 1000).sort((a, b) => a - b);
}

// ---------- Structure ----------

function doubleTrouble(chart: Chart, notes: Note[], amount: number, maxNps: number, seed: number): { notes: Note[]; added: number } {
  if (notes.length < 2) return { notes, added: 0 };
  const times = [...new Set(notes.map((n) => n.t))].sort((a, b) => a - b);
  const first = times[0]!;
  const last = Math.max(...notes.map((n) => n.end ?? n.t));
  const near = (t: number, ms: number) => {
    let lo = 0;
    let hi = times.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (Math.abs(times[mid]! - t) < ms) return true;
      if (times[mid]! < t) lo = mid + 1;
      else hi = mid - 1;
    }
    return false;
  };
  // Candidates: real onsets the generator recorded; else the half-beats of the BPM grid; else midpoints of long gaps.
  let cands: { t: number; w: number }[] = (chart.events ?? []).filter((e) => e.type === "onset" && (typeof e.value !== "number" || e.value >= 0.3)).map((e) => ({ t: e.t, w: typeof e.value === "number" ? e.value : 0.5 }));
  if (cands.length < 8) {
    const bpm = (chart.timing.bpm ?? []).find((p) => p.bpm > 0);
    if (bpm) {
      const half = 60000 / bpm.bpm / 2;
      for (let t = bpm.t; t < last; t += half) if (t > first) cands.push({ t: Math.round(t), w: 0.45 });
    } else for (let i = 1; i < times.length; i++) if (times[i]! - times[i - 1]! >= 300) cands.push({ t: Math.round((times[i]! + times[i - 1]!) / 2), w: 0.4 });
  }
  cands = cands.filter((c) => c.t > first && c.t < last && !near(c.t, 90));
  const r = rng(seed >>> 0 || 1);
  cands.sort((a, b) => b.w - a.w || a.t - b.t);
  const want = Math.round(cands.length * amount);
  const out = notes.slice();
  let added = 0;
  const byTime = () => out.slice().sort((a, b) => a.t - b.t);
  let sorted = byTime();
  for (const c of cands) {
    if (added >= want) break;
    // Density: notes within ±500 ms stay under the limit.
    const inWindow = sorted.filter((n) => Math.abs(n.t - c.t) <= 500).length;
    if (inWindow + 1 > maxNps) continue;
    const prev = [...sorted].reverse().find((n) => n.t < c.t);
    const next = sorted.find((n) => n.t > c.t);
    const lanes = ([0, 1, 2, 3] as Lane[]).filter((l) => !out.some((n) => n.lane === l && ((Math.abs(n.t - c.t) < 160) || (n.end !== undefined && n.t <= c.t + 60 && n.end >= c.t - 60))));
    if (!lanes.length) continue;
    // Prefer a lane away from both neighbours (an alternating pattern), then a seeded tie-break.
    const score = (l: Lane) => (prev ? Math.abs(l - prev.lane) : 2) + (next ? Math.abs(l - next.lane) : 2) + r() * 0.5;
    const lane = lanes.reduce((a, b) => (score(b) > score(a) ? b : a));
    out.push({ t: c.t, lane, type: "tap" });
    added++;
    sorted = byTime();
  }
  return { notes: out, added };
}

function holdHunter(notes: Note[], amount: number, minHold: number, durationMs: number): { notes: Note[]; made: number } {
  const out = notes.map((n) => ({ ...n }));
  const byLane: Note[][] = [[], [], [], []];
  out.forEach((n) => byLane[n.lane]!.push(n));
  byLane.forEach((l) => l.sort((a, b) => a.t - b.t));
  const cands: { n: Note; room: number }[] = [];
  for (const lane of byLane) {
    lane.forEach((n, i) => {
      if (n.end !== undefined) return;
      const next = lane[i + 1];
      // Room until the next note in this lane (or the end of the chart for the last one).
      const room = next ? next.t - n.t : Math.min(2500, durationMs - n.t - 1);
      if (room >= minHold + 150) cands.push({ n, room });
    });
  }
  cands.sort((a, b) => b.room - a.room || a.n.t - b.n.t);
  let made = 0;
  const want = Math.round(cands.length * amount);
  for (const { n, room } of cands) {
    if (made >= want) break;
    const end = Math.min(durationMs - 1, Math.round(n.t + Math.min(2000, Math.max(minHold, room * 0.6))));
    if (end - n.t < minHold) continue;
    // At most two holds at once (counting this one), and never past the next note in the lane.
    const overlapping = out.filter((o) => o !== n && o.end !== undefined && o.t < end && o.end > n.t).length;
    if (overlapping >= 1) continue;
    n.end = end;
    n.type = "hold";
    made++;
  }
  return { notes: out, made };
}

// ---------- Lanes ----------

const PERMS: { map: Lane[]; label: string }[] = [
  { map: [3, 2, 1, 0], label: "mirrored" },
  { map: [2, 3, 0, 1], label: "hands swapped" },
  { map: [1, 0, 3, 2], label: "pairs swapped" },
  { map: [0, 2, 1, 3], label: "middle lanes swapped" },
  { map: [3, 1, 2, 0], label: "outer lanes swapped" },
];

function shufflePerm(kind: string, seed: number): Lane[] {
  const r = rng(seed >>> 0 || 1);
  if (kind === "hands") return [2, 3, 0, 1];
  if (kind === "rotate") {
    const k = 1 + Math.floor(r() * 3);
    return [0, 1, 2, 3].map((l) => ((l + k) % 4) as Lane);
  }
  const m: Lane[] = [0, 1, 2, 3];
  for (let tries = 0; tries < 8; tries++) {
    for (let i = 3; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [m[i], m[j]] = [m[j]!, m[i]!];
    }
    if (m.some((l, i) => l !== i)) break;
  }
  return m;
}

// ---------- Validation ----------

/** Structural problems beyond the format check: same-lane overlaps and impossible repeats. */
export function playabilityProblems(chart: Chart): string[] {
  const out = validateChart(chart);
  const byLane: Note[][] = [[], [], [], []];
  chart.notes.forEach((n) => byLane[n.lane]!.push(n));
  byLane.forEach((list, lane) => {
    list.sort((a, b) => a.t - b.t);
    for (let i = 1; i < list.length; i++) {
      const p = list[i - 1]!;
      const n = list[i]!;
      if ((p.end ?? p.t) >= n.t) out.push(`Lane ${lane + 1}: notes overlap at ${Math.round(n.t)} ms.`);
      else if (n.t - (p.end ?? p.t) < 40) out.push(`Lane ${lane + 1}: notes ${Math.round(n.t - (p.end ?? p.t))} ms apart at ${Math.round(n.t)} ms.`);
    }
  });
  return out;
}

// ---------- Pipeline ----------

const cache = new Map<string, Transformed>();
const MAX_CACHE = 8;
let computeCount = 0;
/** How many transforms were actually computed (not served from the cache); for tests. */
export const transformComputations = () => computeCount;

/** Hash of the notes, computed once per chart object (it used to rebuild a string of every note on each lookup). */
const prints = new WeakMap<Chart, string>();
const fingerprint = (c: Chart) => {
  let p = prints.get(c);
  if (p === undefined) prints.set(c, (p = hashString(`${c.notes.length};${c.notes.map((n) => `${n.t},${n.lane},${n.end ?? ""}`).join(";")}`)));
  return p;
};

export function transformChart(source: Chart, sel: ModSelection): Transformed {
  const key = `${source.id}|${fingerprint(source)}|${chartModKey(sel)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  computeCount++;
  const applied: string[] = [];
  let notes: Note[] = source.notes.map((n) => ({ ...n }));
  let added = 0;
  let holdsMade = 0;
  const fail = (mod: string, problems: string[]) => {
    throw new Error(`${MOD_BY_ID.get(mod)?.name ?? mod} made an unplayable chart: ${problems.slice(0, 2).join(" ")}`);
  };

  if (has(sel, "doubleTrouble")) {
    const s = settingsOf(sel, "doubleTrouble");
    const r = doubleTrouble(source, notes, Number(s["amount"]), Number(s["maxNps"]), seedFor(sel, "dt"));
    notes = r.notes;
    added = r.added;
    applied.push("doubleTrouble");
  }
  if (has(sel, "holdHunter")) {
    const s = settingsOf(sel, "holdHunter");
    const r = holdHunter(notes, Number(s["amount"]), Number(s["minHold"]), source.meta.durationMs);
    notes = r.notes;
    holdsMade = r.made;
    applied.push("holdHunter");
  }
  notes.sort(compareNotes);
  const base: Chart = applied.length ? { ...source, notes } : source;
  if (applied.length) {
    const p = playabilityProblems(base);
    if (p.length) fail(applied[applied.length - 1]!, p);
  }

  // Lanes: each base note keeps its index.
  let tagged = base.notes.map((n, i) => ({ n: { ...n }, i }));
  const markers: Marker[] = [];
  if (has(sel, "mirror")) {
    tagged.forEach((x) => (x.n.lane = (3 - x.n.lane) as Lane));
    applied.push("mirror");
  }
  if (has(sel, "shuffle")) {
    const perm = shufflePerm(String(settingsOf(sel, "shuffle")["kind"]), seedFor(sel, "shuffle"));
    tagged.forEach((x) => (x.n.lane = perm[x.n.lane]!));
    applied.push("shuffle");
  }
  if (has(sel, "switcheroo")) {
    const every = String(settingsOf(sel, "switcheroo")["every"]);
    const r = rng(seedFor(sel, "switch") >>> 0 || 1);
    const bounds = boundaries(base, every).map((b) => {
      // Never switch during a hold: move the boundary past any hold that spans it.
      let t = b;
      for (let guard = 0; guard < 20; guard++) {
        const span = base.notes.find((n) => n.end !== undefined && n.t < t && n.end >= t);
        if (!span) break;
        t = span.end! + 1;
      }
      return t;
    });
    let current = -1;
    const segs: { from: number; perm: Lane[] }[] = [{ from: -Infinity, perm: [0, 1, 2, 3] }];
    for (const b of [...new Set(bounds)].sort((a, c) => a - c)) {
      let k = Math.floor(r() * PERMS.length);
      if (k === current) k = (k + 1) % PERMS.length;
      current = k;
      segs.push({ from: b, perm: PERMS[k]!.map });
      markers.push({ t: b + source.timing.offsetMs, text: `Lanes ${PERMS[k]!.label}` });
    }
    tagged.forEach((x) => {
      const seg = [...segs].reverse().find((s) => x.n.t >= s.from)!;
      x.n.lane = seg.perm[x.n.lane]!;
    });
    applied.push("switcheroo");
  }
  tagged = tagged.sort((a, b) => compareNotes(a.n, b.n));
  const played: Chart = applied.length ? { ...base, notes: tagged.map((x) => x.n) } : source;
  const index = Int32Array.from(tagged, (x) => x.i);
  if (applied.length) {
    const p = playabilityProblems(played);
    if (p.length) fail(applied[applied.length - 1]!, p);
  }
  const result: Transformed = { chart: played, base, index, markers, applied, stats: { added, holdsMade } };
  cache.set(key, result);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
  return result;
}

/**
 * The chart records and ghosts are kept under: the source chart for normal and
 * standard-mod runs, otherwise the base chart with an id that names the mod identity.
 */
export function identityChart(source: Chart, t: Transformed, sel: ModSelection): { chart: Chart; label: string | null } {
  const id = scoringIdentity(sel);
  if (!id) return { chart: source, label: null };
  return { chart: { ...t.base, id: `${source.id}~m${id.key}` }, label: id.label };
}
