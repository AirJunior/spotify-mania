// Playlist Architect optimiser (pure, deterministic for a given seed).
//
// The playlist is split into units: single tracks, "keep together" groups and
// (optionally) runs of the same album in their original order. Pinned and
// excluded tracks keep their slot. Units are ordered by seeded simulated
// annealing (swap / move steps) against a cost of:
//   placement   — each track's energy against the target curve at its point in
//                 the playlist's running time (or familiarity for Discovery);
//   transitions — tempo distance (half/double time counts as close), Camelot
//                 key distance, energy jumps, same artist back to back;
//   constraints — section ranges and artists to keep apart (large penalties).
// Unknown features (no analysis for a track) cost a neutral amount, so missing
// data neither attracts nor repels; the report says how much data was known.

import { rng } from "../analysis/dsp.ts";
import { curveFn, type CurvePoint } from "./curves.ts";
import { keyDistance, tempoDistance, type ArchTrack, type TrackFeatures } from "./model.ts";

export type Mode = "energy" | "flow" | "discovery" | "party" | "chill" | "shuffle" | "custom";
export const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "energy", label: "Energy curve", hint: "Follows the curve you draw: each track's estimated energy is matched to the curve at its point in the playlist." },
  { id: "flow", label: "Flow", hint: "Smooth hand-offs: close tempos (or half/double time), compatible keys, small energy steps, no artist back to back." },
  { id: "discovery", label: "Discovery", hint: "Opens and closes with songs you know here (played or charted in Mania) and explores less familiar ones in the middle, keeping neighbours related." },
  { id: "party", label: "Party", hint: "Starts warm, climbs and stays high; energy drops are penalised more than rises, tempos kept close." },
  { id: "chill", label: "Chill", hint: "Low, gently moving energy with the smallest possible jumps." },
  { id: "shuffle", label: "Coherent shuffle", hint: "A genuine shuffle, then only the jarring transitions (big tempo, key or energy jumps) are fixed." },
  { id: "custom", label: "Custom", hint: "Your curve and your weights." },
];

export interface Weights {
  curve: number;
  tempo: number;
  key: number;
  energyJump: number;
  artist: number;
}

export interface Constraints {
  /** Original indexes that keep their position (also used for "exclude from optimisation"). */
  pinned: number[];
  lockFirst: boolean;
  lockLast: boolean;
  /** Groups of original indexes kept adjacent, in the given order. */
  groups: number[][];
  /** Never two tracks by the same artist in a row. */
  avoidRepeatArtists: boolean;
  /** Artists (names, lowercase) whose tracks must not be next to each other or themselves. */
  separateArtists: string[];
  /** Consecutive tracks of the same album stay together in their original order. */
  preserveAlbums: boolean;
  /** Original index → allowed range of the playlist (0–1 of its running time). */
  sections: Record<number, [number, number]>;
}

export const noConstraints = (): Constraints => ({ pinned: [], lockFirst: false, lockLast: false, groups: [], avoidRepeatArtists: true, separateArtists: [], preserveAlbums: false, sections: {} });

export interface ArrangeConfig {
  mode: Mode;
  /** Curve for Energy curve and Custom modes. */
  curve: CurvePoint[];
  smoothness: number;
  /** Weights for Custom mode. */
  weights: Weights;
  constraints: Constraints;
  seed: number;
}

export interface Metrics {
  /** Mean |energy − target| over tracks with energy (lower is better); null without energy data. */
  curveFit: number | null;
  /** Share of transitions within 8 BPM (or half/double time), among known pairs. */
  smoothTempo: number | null;
  /** Share of transitions with compatible keys (Camelot distance ≤ 1), among known pairs. */
  keyCompat: number | null;
  /** Same artist back to back. */
  artistRepeats: number;
  /** Largest energy drop between neighbours. */
  maxDrop: number | null;
  /** Mean |energy step| between neighbours. */
  meanStep: number | null;
}

export interface ArrangeResult {
  order: number[];
  before: Metrics;
  after: Metrics;
  /** The target the placement term used (energy, or familiarity for Discovery), sampled 0–1. */
  target: ((x: number) => number) | null;
  targetKind: "energy" | "familiarity" | null;
  coverage: { energy: number; bpm: number; key: number; total: number };
  explanation: string[];
  /** Constraints that could not be fully met (contradictory settings), in plain words. */
  conflicts: string[];
  /** Every constraint checked on the result. */
  satisfied: boolean;
}

interface ModeSpec {
  w: Weights;
  target: ((x: number) => number) | null;
  targetKind: "energy" | "familiarity" | null;
  dropBias: number;
  /** Coherent shuffle: transitions only cost when jarring; staying near the shuffled order is rewarded. */
  shuffle: boolean;
}

function modeSpec(c: ArrangeConfig): ModeSpec {
  const curve = curveFn(c.curve, c.smoothness);
  switch (c.mode) {
    case "energy":
      return { w: { curve: 3, tempo: 0.6, key: 0.5, energyJump: 0.6, artist: 1 }, target: curve, targetKind: "energy", dropBias: 1, shuffle: false };
    case "flow":
      return { w: { curve: 0, tempo: 1.6, key: 1.2, energyJump: 1.1, artist: 1 }, target: null, targetKind: null, dropBias: 1, shuffle: false };
    case "discovery":
      return { w: { curve: 2, tempo: 0.6, key: 0.4, energyJump: 0.5, artist: 1 }, target: curveFn([{ x: 0, y: 0.95 }, { x: 0.2, y: 0.6 }, { x: 0.55, y: 0.15 }, { x: 0.85, y: 0.55 }, { x: 1, y: 0.9 }]), targetKind: "familiarity", dropBias: 1, shuffle: false };
    case "party":
      return { w: { curve: 2, tempo: 1, key: 0.3, energyJump: 1, artist: 1.2 }, target: curveFn([{ x: 0, y: 0.62 }, { x: 0.25, y: 0.82 }, { x: 0.7, y: 0.92 }, { x: 1, y: 0.88 }]), targetKind: "energy", dropBias: 2.5, shuffle: false };
    case "chill":
      return { w: { curve: 2, tempo: 0.8, key: 0.8, energyJump: 1.8, artist: 1 }, target: curveFn([{ x: 0, y: 0.25 }, { x: 0.45, y: 0.38 }, { x: 1, y: 0.18 }], 0.4), targetKind: "energy", dropBias: 1, shuffle: false };
    case "shuffle":
      return { w: { curve: 0, tempo: 1, key: 1, energyJump: 1, artist: 1 }, target: null, targetKind: null, dropBias: 1, shuffle: true };
    case "custom":
      return { w: { ...c.weights }, target: c.weights.curve > 0 ? curve : null, targetKind: c.weights.curve > 0 ? "energy" : null, dropBias: 1, shuffle: false };
  }
}

const tempoCost = (d: number | null) => (d === null ? 0.3 : Math.min(1, d / 30));
const keyCost = (d: number | null) => (d === null ? 0.3 : d === 0 ? 0 : d === 1 ? 0.2 : d === 2 ? 0.6 : 1);

export function arrange(tracks: readonly ArchTrack[], feats: readonly TrackFeatures[], cfg: ArrangeConfig): ArrangeResult {
  const n = tracks.length;
  const spec = modeSpec(cfg);
  const c = cfg.constraints;
  const conflicts: string[] = [];
  const artistsOf = tracks.map((t) => t.artists.map((a) => a.toLowerCase()));
  const sep = new Set(c.separateArtists.map((a) => a.toLowerCase()));
  const durations = tracks.map((t) => Math.max(1, t.durationMs || 180000));

  // ---- Pins and units ----
  const pinned = new Set(c.pinned.filter((i) => i >= 0 && i < n));
  if (c.lockFirst && n) pinned.add(0);
  if (c.lockLast && n) pinned.add(n - 1);
  const used = new Set<number>(pinned);
  const units: number[][] = [];
  for (const g of c.groups) {
    const members = g.filter((i) => i >= 0 && i < n && !used.has(i));
    if (g.some((i) => pinned.has(i))) conflicts.push("A pinned track was taken out of its keep-together group.");
    if (members.length) {
      members.forEach((i) => used.add(i));
      units.push(members);
    }
  }
  if (c.preserveAlbums) {
    let run: number[] = [];
    const albumKey = (i: number) => tracks[i]!.albumUri ?? (tracks[i]!.album ? `${tracks[i]!.album}|${artistsOf[i]![0] ?? ""}` : `#${i}`);
    const flush = () => {
      if (run.length) units.push(run);
      run = [];
    };
    for (let i = 0; i < n; i++) {
      if (used.has(i)) {
        flush();
        continue;
      }
      if (run.length && albumKey(run[run.length - 1]!) !== albumKey(i)) flush();
      run.push(i);
      used.add(i);
    }
    flush();
  }
  for (let i = 0; i < n; i++) if (!used.has(i)) units.push([i]);

  // ---- Layout: units fill the free slots in order ----
  const freeSlots: number[] = [];
  for (let p = 0; p < n; p++) if (!pinned.has(p)) freeSlots.push(p);
  const layout = (unitOrder: readonly number[]): number[] => {
    const seq = new Array<number>(n);
    for (const p of pinned) seq[p] = p;
    let k = 0;
    for (const u of unitOrder) for (const i of units[u]!) seq[freeSlots[k++]!] = i;
    return seq;
  };

  // ---- Cost ----
  const total = durations.reduce((a, b) => a + b, 0);
  const placeValue = (i: number): number | null => (spec.targetKind === "familiarity" ? feats[i]!.familiarity : feats[i]!.energy);
  const random = rng(cfg.seed >>> 0 || 1);
  const shufflePos = new Float64Array(n);
  if (spec.shuffle) {
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [perm[i], perm[j]] = [perm[j]!, perm[i]!];
    }
    perm.forEach((track, pos) => (shufflePos[track] = pos / Math.max(1, n - 1)));
  }
  const pairCost = (a: number, b: number): number => {
    const fa = feats[a]!;
    const fb = feats[b]!;
    const td = tempoDistance(fa.bpm, fb.bpm);
    const kd = keyDistance(fa.camelot, fb.camelot);
    const step = fa.energy !== null && fb.energy !== null ? fb.energy - fa.energy : null;
    const sameArtist = artistsOf[a]!.some((x) => artistsOf[b]!.includes(x));
    const keptApart = sep.size > 0 && artistsOf[a]!.some((x) => sep.has(x)) && artistsOf[b]!.some((x) => sep.has(x));
    let cost = 0;
    if (spec.shuffle) {
      // Only jarring transitions matter.
      if (td !== null && td > 25) cost += spec.w.tempo * (td - 25) / 30;
      if (kd !== null && kd >= 4) cost += spec.w.key * 0.6;
      if (step !== null && Math.abs(step) > 0.35) cost += spec.w.energyJump * (Math.abs(step) - 0.35) * 3;
    } else {
      cost += spec.w.tempo * tempoCost(td) + spec.w.key * keyCost(kd);
      if (step !== null) cost += spec.w.energyJump * (Math.abs(step) + (step < 0 ? (spec.dropBias - 1) * -step : 0));
      else cost += spec.w.energyJump * 0.15;
    }
    if (sameArtist) cost += c.avoidRepeatArtists ? 25 : spec.w.artist;
    if (keptApart) cost += 40;
    return cost;
  };
  const cost = (seq: readonly number[]): number => {
    let sum = 0;
    let at = 0;
    for (let p = 0; p < n; p++) {
      const i = seq[p]!;
      const mid = (at + durations[i]! / 2) / total;
      at += durations[i]!;
      if (spec.target) {
        const v = placeValue(i);
        if (v !== null) sum += spec.w.curve * Math.abs(v - spec.target(mid)) * 2;
      }
      const range = c.sections[i];
      if (range) {
        const out = mid < range[0] ? range[0] - mid : mid > range[1] ? mid - range[1] : 0;
        sum += out * 80;
      }
      if (spec.shuffle) sum += Math.abs(p / Math.max(1, n - 1) - shufflePos[i]!) * 6;
      if (p > 0) sum += pairCost(seq[p - 1]!, i);
    }
    return sum;
  };

  // ---- Start: units ranked by value against the target's ranks (or the shuffle / original order) ----
  const U = units.length;
  let order = Array.from({ length: U }, (_, u) => u);
  const unitValue = (u: number) => {
    const vs = units[u]!.map(placeValue).filter((v): v is number => v !== null);
    return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0.5;
  };
  if (spec.shuffle) order.sort((a, b) => shufflePos[units[a]![0]!]! - shufflePos[units[b]![0]!]!);
  else if (spec.target) {
    const targets = order.map((u) => spec.target!((u + 0.5) / U)).sort((a, b) => a - b);
    const byValue = [...order].sort((a, b) => unitValue(a) - unitValue(b));
    const slotsByTarget = Array.from({ length: U }, (_, k) => k).sort((a, b) => spec.target!((a + 0.5) / U) - spec.target!((b + 0.5) / U));
    const next = new Array<number>(U);
    byValue.forEach((u, r) => (next[slotsByTarget[r]!] = u));
    void targets;
    order = next;
  } else {
    // Flow: start from a seeded shuffle so different seeds explore different neighbourhoods.
    for (let i = U - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
  }

  // ---- Simulated annealing over unit order ----
  let curSeq = layout(order);
  let cur = cost(curSeq);
  let best = order.slice();
  let bestCost = cur;
  const iters = U < 2 ? 0 : Math.min(16000, Math.max(3000, 60 * U));
  let temp = Math.max(0.5, cur / Math.max(1, n) / 2);
  const cool = Math.pow(0.002 / temp, 1 / Math.max(1, iters));
  for (let it = 0; it < iters; it++) {
    const a = Math.floor(random() * U);
    const b = Math.floor(random() * U);
    if (a === b) continue;
    const cand = order.slice();
    if (random() < 0.5) [cand[a], cand[b]] = [cand[b]!, cand[a]!];
    else cand.splice(b, 0, cand.splice(a, 1)[0]!);
    const seq = layout(cand);
    const cc = cost(seq);
    if (cc <= cur || random() < Math.exp((cur - cc) / temp)) {
      order = cand;
      cur = cc;
      curSeq = seq;
      if (cc < bestCost) (bestCost = cc), (best = cand.slice());
    }
    temp *= cool;
  }
  const finalSeq = layout(best);
  void curSeq;

  // ---- Report ----
  const metrics = (seq: readonly number[]): Metrics => {
    let fit = 0;
    let fitN = 0;
    let at = 0;
    let tOk = 0;
    let tN = 0;
    let kOk = 0;
    let kN = 0;
    let repeats = 0;
    let maxDrop: number | null = null;
    let stepSum = 0;
    let stepN = 0;
    for (let p = 0; p < seq.length; p++) {
      const i = seq[p]!;
      const mid = (at + durations[i]! / 2) / total;
      at += durations[i]!;
      const v = placeValue(i);
      if (spec.target && v !== null) (fit += Math.abs(v - spec.target(mid))), fitN++;
      if (p === 0) continue;
      const j = seq[p - 1]!;
      const td = tempoDistance(feats[j]!.bpm, feats[i]!.bpm);
      if (td !== null) (tN++, td <= 8 && tOk++);
      const kd = keyDistance(feats[j]!.camelot, feats[i]!.camelot);
      if (kd !== null) (kN++, kd <= 1 && kOk++);
      if (artistsOf[j]!.some((x) => artistsOf[i]!.includes(x))) repeats++;
      const ej = feats[j]!.energy;
      const ei = feats[i]!.energy;
      if (ej !== null && ei !== null) {
        maxDrop = Math.max(maxDrop ?? 0, ej - ei);
        stepSum += Math.abs(ei - ej);
        stepN++;
      }
    }
    return { curveFit: fitN ? fit / fitN : null, smoothTempo: tN ? tOk / tN : null, keyCompat: kN ? kOk / kN : null, artistRepeats: repeats, maxDrop, meanStep: stepN ? stepSum / stepN : null };
  };
  const original = Array.from({ length: n }, (_, i) => i);
  const before = metrics(original);
  const after = metrics(finalSeq);

  // Constraint check on the result.
  const posOf = new Map(finalSeq.map((i, p) => [i, p]));
  let satisfied = true;
  for (const p of pinned) if (finalSeq[p] !== p) satisfied = false;
  for (const g of c.groups) {
    const members = g.filter((i) => !pinned.has(i));
    for (let k = 1; k < members.length; k++) {
      if (posOf.get(members[k]!)! !== posOf.get(members[k - 1]!)! + 1) {
        const between = posOf.get(members[k]!)! - posOf.get(members[k - 1]!)! - 1;
        if (between > 0 && [...Array(between)].every((_, d) => pinned.has(posOf.get(members[k - 1]!)! + 1 + d))) conflicts.push(`“${tracks[members[0]!]!.title}” group is split by a pinned track.`);
        else satisfied = false;
      }
    }
  }
  if (c.avoidRepeatArtists && after.artistRepeats > 0) conflicts.push(`${after.artistRepeats} back-to-back artist repeat${after.artistRepeats === 1 ? "" : "s"} could not be avoided (too many songs by the same artist, or pinned/grouped tracks).`);
  let at2 = 0;
  for (const i of finalSeq) {
    const mid = (at2 + durations[i]! / 2) / total;
    at2 += durations[i]!;
    const r = c.sections[i];
    if (r && (mid < r[0] - 0.02 || mid > r[1] + 0.02)) conflicts.push(`“${tracks[i]!.title}” couldn't be placed inside its section.`);
  }
  for (let p = 1; p < n; p++) {
    const a = finalSeq[p - 1]!;
    const b = finalSeq[p]!;
    if (sep.size && artistsOf[a]!.some((x) => sep.has(x)) && artistsOf[b]!.some((x) => sep.has(x))) conflicts.push(`Kept-apart artists ended up next to each other at position ${p} (not enough other songs to place between them).`);
  }

  const coverage = { energy: feats.filter((f) => f.energy !== null).length, bpm: feats.filter((f) => f.bpm !== null).length, key: feats.filter((f) => f.camelot !== null).length, total: n };
  const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
  const explanation: string[] = [];
  const modeInfo = MODES.find((m) => m.id === cfg.mode)!;
  explanation.push(modeInfo.hint);
  if (spec.targetKind === "energy" && after.curveFit !== null && before.curveFit !== null) explanation.push(`Distance from the target curve: ${before.curveFit.toFixed(2)} before → ${after.curveFit.toFixed(2)} after (0 = exactly on the curve).`);
  if (spec.targetKind === "familiarity") explanation.push(`Familiarity comes from your plays and charts in spotify!mania; ${feats.filter((f) => f.familiarity > 0).length} of ${n} songs have some.`);
  if (after.smoothTempo !== null) explanation.push(`Tempo hand-offs within 8 BPM (or half/double time): ${pct(before.smoothTempo)} → ${pct(after.smoothTempo)}.`);
  if (after.keyCompat !== null) explanation.push(`Harmonically compatible neighbours (Camelot): ${pct(before.keyCompat)} → ${pct(after.keyCompat)}.`);
  explanation.push(`Same artist back to back: ${before.artistRepeats} → ${after.artistRepeats}.`);
  explanation.push(`Data: energy and tempo are estimates from Spotify's audio analysis (${coverage.energy} of ${n} tracks), key where Spotify is confident (${coverage.key} of ${n}). No genre data is used. Tracks without analysis are placed by metadata only.`);

  return { order: finalSeq, before, after, target: spec.target, targetKind: spec.targetKind, coverage, explanation, conflicts: [...new Set(conflicts)], satisfied };
}
