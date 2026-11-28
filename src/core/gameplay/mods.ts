// Game modifiers ("mods"). Pure: lane mods transform a chart, visual mods are
// read by the renderer, fail mods decide when a run fails.
//
// Lane mods (Mirror, Random) only rearrange lanes; the notes' times are the
// same, so personal bests still belong to the original chart. Visual mods make
// reading harder. Fail mods end the run on the first imperfect judgement; a
// failed run never counts toward personal bests.

import { compareNotes, LANE_COUNT, type Chart, type Lane } from "../chart/chart.ts";
import type { Judgement } from "../judgement/judgement.ts";

export type ModId = "mirror" | "random" | "hidden" | "sudden" | "suddenDeath" | "perfect";

export interface ModInfo {
  id: ModId;
  label: string;
  /** Two-letter tag shown in the HUD and results. */
  short: string;
  hint: string;
  /** Mods in the same group exclude each other. */
  group: "lanes" | "visual" | "fail";
}

export const MODS: readonly ModInfo[] = [
  { id: "mirror", label: "Mirror", short: "MR", hint: "Lanes flipped left to right.", group: "lanes" },
  { id: "random", label: "Random", short: "RD", hint: "Lanes shuffled differently every run.", group: "lanes" },
  { id: "hidden", label: "Hidden", short: "HD", hint: "Notes fade out before they reach the line.", group: "visual" },
  { id: "sudden", label: "Sudden", short: "SU", hint: "Notes appear late, halfway down.", group: "visual" },
  { id: "suddenDeath", label: "Sudden Death", short: "SD", hint: "The first miss fails the run.", group: "fail" },
  { id: "perfect", label: "Perfect", short: "PF", hint: "Anything but Perfect fails the run.", group: "fail" },
];

const BY_ID = new Map(MODS.map((m) => [m.id, m]));

/** Valid, de-duplicated, one per group (the later one wins), in MODS order. */
export function sanitizeMods(v: unknown): ModId[] {
  if (!Array.isArray(v)) return [];
  const byGroup = new Map<string, ModId>();
  for (const x of v) {
    const m = BY_ID.get(x as ModId);
    if (m) byGroup.set(m.group, m.id);
  }
  const chosen = new Set(byGroup.values());
  return MODS.filter((m) => chosen.has(m.id)).map((m) => m.id);
}

/** Turns a mod on or off (turning one on turns off the others in its group). */
export function toggleMod(mods: readonly ModId[], id: ModId): ModId[] {
  if (mods.includes(id)) return mods.filter((m) => m !== id);
  const group = BY_ID.get(id)!.group;
  return sanitizeMods([...mods.filter((m) => BY_ID.get(m)!.group !== group), id]);
}

/** "MR HD SD" (empty string without mods). */
export const modsLabel = (mods: readonly ModId[]) => mods.map((m) => BY_ID.get(m)?.short ?? "").filter(Boolean).join(" ");

/** Lane permutation for this run: index = original lane, value = played lane. */
export function laneMap(mods: readonly ModId[], seed: number): Lane[] {
  const map = Array.from({ length: LANE_COUNT }, (_, i) => i as Lane);
  if (mods.includes("mirror")) return map.reverse();
  if (mods.includes("random")) {
    let s = seed >>> 0 || 1;
    const next = () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
    // Shuffle until it differs from the original order (otherwise Random would sometimes do nothing).
    for (let tries = 0; tries < 8; tries++) {
      for (let i = LANE_COUNT - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [map[i], map[j]] = [map[j]!, map[i]!];
      }
      if (map.some((l, i) => l !== i)) break;
    }
  }
  return map;
}

/** The chart as played with lane mods (the same object when there are none). */
export function applyLaneMods(chart: Chart, mods: readonly ModId[], seed: number): Chart {
  const map = laneMap(mods, seed);
  if (map.every((l, i) => l === i)) return chart;
  return { ...chart, notes: chart.notes.map((n) => ({ ...n, lane: map[n.lane]! })).sort(compareNotes) };
}

/** Does this judgement fail the run under these mods? */
export function failsOn(mods: readonly ModId[], j: Judgement): boolean {
  if (mods.includes("perfect")) return j !== "perfect";
  if (mods.includes("suddenDeath")) return j === "miss";
  return false;
}

/** Which part of the playfield is masked (for the renderer). */
export function fadeOf(mods: readonly ModId[]): "hidden" | "sudden" | null {
  return mods.includes("hidden") ? "hidden" : mods.includes("sudden") ? "sudden" : null;
}

/**
 * For each note of the played chart (lane mods applied, re-sorted), its index
 * in the original chart (−1 if it can't be matched). Recordings use original
 * indices so they line up with the chart whatever mods were on.
 */
export function originalIndices(chart: Chart, played: Chart, lanes: readonly Lane[]): Int32Array {
  const inverse: number[] = [];
  lanes.forEach((to, from) => (inverse[to] = from));
  const byKey = new Map<string, number>();
  chart.notes.forEach((n, i) => byKey.set(`${n.t}|${n.lane}|${n.end ?? ""}`, i));
  return Int32Array.from(played.notes, (n) => byKey.get(`${n.t}|${inverse[n.lane]}|${n.end ?? ""}`) ?? -1);
}
