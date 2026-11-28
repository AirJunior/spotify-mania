// Stage 4: lane assignment with pattern awareness (WHERE notes go).
//
// Notes are grouped into units: evenly spaced fast runs become patterns from a
// difficulty-dependent vocabulary (stairs, trills, zigzags, rolls, hand
// alternation, jumptrills); slower notes follow the melodic contour (register
// of the harmonic content). A rhythm that recurs in a phrase reuses its
// pattern (motif); recurring in a later phrase it is mirrored for variety.
// Every placement respects holds, same-lane speed limits and chord shapes.

import type { Lane } from "../../core/chart/chart.ts";
import type { NoteEvent } from "./rhythm-select.ts";
import { STYLES, type PatternFamily, type Profile, type StyleRules } from "./profiles.ts";
import type { SectionPotential } from "./potential.ts";

export interface PlacedNote {
  t: number;
  lane: Lane;
  end?: number;
  sal: number;
  segment: number;
  /** Pattern family that placed it (for QC and debugging). */
  family: PatternFamily | "chord";
}

interface Motif {
  family: PatternFamily;
  dir: 1 | -1;
  start: number;
}

const BASE_WEIGHT: Record<PatternFamily, number> = { walk: 1, alternate: 1, stairs: 1, trill: 0.8, zigzag: 0.8, roll: 0.6, jumptrill: 0.3, split: 0.7, anchor: 0.5, jumpstream: 0.5 };
/** Families suited to drum-led passages, to melodic passages, and to demanding sections. */
const PERCUSSIVE: PatternFamily[] = ["trill", "jumptrill", "alternate", "jumpstream"];
const MELODIC: PatternFamily[] = ["stairs", "walk", "split", "roll"];
const DEMANDING: PatternFamily[] = ["anchor", "jumpstream", "roll", "split", "jumptrill"];

/** Context for choosing patterns: what the section sounds like and the style. */
export interface PatternContext {
  potential?: SectionPotential[];
  style?: StyleRules;
}
const hand = (l: number) => (l < 2 ? 0 : 1);
const crossPartner = (l: number) => (l < 2 ? l + 2 : l - 2);

/** Lane sequence for a pattern family. */
export function patternLanes(family: PatternFamily, n: number, start: number, dir: 1 | -1): number[] {
  const out: number[] = [];
  switch (family) {
    case "stairs": {
      let l = start;
      let d: number = dir;
      for (let i = 0; i < n; i++) {
        out.push(l);
        if (l + d < 0 || l + d > 3) d = -d;
        l += d;
      }
      return out;
    }
    case "roll": {
      const cyc = dir === 1 ? [0, 1, 2, 3] : [3, 2, 1, 0];
      const k = cyc.indexOf(start);
      for (let i = 0; i < n; i++) out.push(cyc[(k + i) % 4]!);
      return out;
    }
    case "trill": {
      const b = crossPartner(start);
      for (let i = 0; i < n; i++) out.push(i % 2 ? b : start);
      return out;
    }
    case "zigzag": {
      const cyc = dir === 1 ? [0, 2, 1, 3] : [3, 1, 2, 0];
      const k = Math.max(0, cyc.indexOf(start));
      for (let i = 0; i < n; i++) out.push(cyc[(k + i) % 4]!);
      return out;
    }
    case "split": {
      // Outer–inner alternation: 0 3 1 2 (or mirrored).
      const cyc = dir === 1 ? [0, 3, 1, 2] : [3, 0, 2, 1];
      const k = Math.max(0, cyc.indexOf(start));
      for (let i = 0; i < n; i++) out.push(cyc[(k + i) % 4]!);
      return out;
    }
    case "anchor": {
      // One lane on every other note while the other notes walk the remaining lanes.
      const others = [0, 1, 2, 3].filter((l) => l !== start);
      if (dir === -1) others.reverse();
      for (let i = 0; i < n; i++) out.push(i % 2 === 0 ? start : others[(i >> 1) % 3]!);
      return out;
    }
    case "alternate": {
      // Hands alternate; fingers alternate within each hand (1,2,0,3,…).
      const left = [1, 0];
      const right = [2, 3];
      // Start on the finger the run begins with, so short runs reach the outer lanes too.
      let h = hand(start);
      const idx = [start === 0 ? 1 : 0, start === 3 ? 1 : 0];
      for (let i = 0; i < n; i++) {
        out.push(h === 0 ? left[idx[0]!++ % 2]! : right[idx[1]!++ % 2]!);
        h = 1 - h;
      }
      if (dir === -1) return out.map((l) => 3 - l);
      return out;
    }
    default:
      return Array.from({ length: n }, (_, i) => (start + i * dir + 8) % 4);
  }
}

/** Which segment each one repeats, and the bar each segment starts on (for note-for-note copies). */
export interface RepeatInfo {
  of: (segment: number) => number | undefined;
  barBase: (segment: number) => number;
}

export function assignLanes(events: NoteEvent[], p: Profile, rand: () => number, beatMs: number, repeats?: RepeatInfo, pctx: PatternContext = {}): { notes: PlacedNote[]; families: Record<string, number>; motifReuse: number; dropped: number; copied: number } {
  const style = pctx.style ?? STYLES.balanced;
  let lastShape = "";
  const notes: PlacedNote[] = [];
  const busyUntil = [-Infinity, -Infinity, -Infinity, -Infinity];
  const laneLast = [-Infinity, -Infinity, -Infinity, -Infinity];
  const families: Record<string, number> = {};
  let prevLane = -1;
  let prevT = -Infinity;
  let prevPitch = 0.5;
  let lastFamily: PatternFamily | null = null;
  let motifReuse = 0;
  let dropped = 0;
  const segMotifs = new Map<string, Motif>();
  const pastMotifs = new Map<string, Motif>();
  let curSeg = -1;
  // Lanes used per segment by bar position, so a repeated section can copy them.
  const memo = new Map<number, Map<string, number[]>>();
  let tmpl: Map<string, number[]> | undefined;
  let copied = 0;
  const posKey = (e: NoteEvent) => `${e.slot.bar - (repeats?.barBase(e.slot.segment) ?? 0)}|${e.slot.barPos}`;

  const free = (l: number, t: number) => busyUntil[l]! <= t - 40 && t - laneLast[l]! >= p.jackMinMs;
  const fallbackOrder = (l: number) => [l, l ^ 1, crossPartner(l), 3 - l, 0, 1, 2, 3];
  const pickLane = (want: number, t: number, avoid: number[] = []): number => {
    for (const l of fallbackOrder(want)) if (!avoid.includes(l) && free(l, t)) return l;
    return -1;
  };
  const put = (t: number, lane: number, e: NoteEvent, family: PlacedNote["family"]) => {
    const n: PlacedNote = { t, lane: lane as Lane, sal: e.sal, segment: e.slot.segment, family };
    if (e.holdEnd !== undefined && family !== "chord") {
      n.end = e.holdEnd;
      busyUntil[lane] = e.holdEnd;
    }
    laneLast[lane] = n.end ?? t;
    if (repeats && e.slot.barPos) {
      const m = memo.get(e.slot.segment) ?? memo.set(e.slot.segment, new Map()).get(e.slot.segment)!;
      const k = posKey(e);
      m.set(k, [...(m.get(k) ?? []), lane]);
    }
    notes.push(n);
    families[family] = (families[family] ?? 0) + 1;
  };

  const chordShapes = (primary: number): number[][] => {
    const easy = [[0, 3], [1, 2]];
    const normal = [[0, 3], [1, 2], [0, 2], [1, 3]];
    const hard = [...normal, [0, 1], [2, 3]];
    const pool = p.maxChord === 2 && p.families.length <= 3 ? easy : p.families.includes("roll") ? hard : normal;
    return pool.filter((s) => s.includes(primary));
  };

  const placeChord = (e: NoteEvent, primary: number) => {
    let shapes = chordShapes(primary);
    if (e.size === 3) shapes = [[0, 1, 3], [0, 2, 3], [0, 1, 2], [1, 2, 3]].filter((s) => s.includes(primary));
    const valid = shapes.filter((s) => s.every((l) => free(l, e.t)));
    if (!valid.length) {
      put(e.t, primary, e, "walk");
      return;
    }
    const fresh = valid.filter((s2) => s2.join() !== lastShape);
    const pool = fresh.length ? fresh : valid;
    const shape = pool[Math.floor(rand() * pool.length)]!;
    lastShape = shape.join();
    for (const l of shape) put(e.t, l, e, "chord"); // chords never carry holds
    prevLane = primary;
  };

  const walk = (e: NoteEvent) => {
    const pitch = e.slot.onset?.pitch ?? prevPitch;
    const gap = e.t - prevT;
    let want: number;
    if (prevLane < 0 || gap >= 2 * e.slot.beatLen) {
      want = Math.max(0, Math.min(3, Math.floor(pitch * 4)));
      // Flow: after a gap, re-enter next to where the hands were.
      if (style.smooth && prevLane >= 0 && Math.abs(want - prevLane) > 1) want = prevLane + Math.sign(want - prevLane);
      if (e.slot.onset?.band === "low" && e.slot.metric >= 0.8) want = want < 2 ? 0 : 3; // bass accents on the outside
    } else {
      const dp = pitch - prevPitch;
      const step = Math.abs(dp) > 0.04 ? Math.sign(dp) * (Math.abs(dp) > 0.15 ? 2 : 1) : 0;
      // Same register: switch hands (same finger or mirrored finger).
      if (step === 0) want = style.smooth ? (prevLane < 3 && (prevLane === 0 || rand() < 0.5) ? prevLane + 1 : prevLane - 1) : rand() < 0.5 ? crossPartner(prevLane) : 3 - prevLane;
      else want = prevLane + (style.smooth ? Math.sign(step) : step);
      if (want < 0) want = -want;
      if (want > 3) want = 6 - want;
      want = Math.max(0, Math.min(3, want));
      if (want === prevLane) want = crossPartner(prevLane);
    }
    const lane = pickLane(want, e.t, gap < p.jackMinMs * 1.5 && prevLane >= 0 ? [prevLane] : []);
    if (lane < 0) return void dropped++;
    if (e.size > 1) placeChord(e, lane);
    else put(e.t, lane, e, "walk");
    prevLane = lane;
    prevT = e.t;
    prevPitch = pitch;
  };

  let i = 0;
  while (i < events.length) {
    const e = events[i]!;
    if (e.slot.segment !== curSeg) {
      for (const [k, m] of segMotifs) pastMotifs.set(k, m);
      segMotifs.clear();
      curSeg = e.slot.segment;
      const of = repeats?.of(curSeg);
      tmpl = of !== undefined ? memo.get(of) : undefined;
    }
    // Repeated section: same rhythm position → same lanes as the first time.
    const want = tmpl?.get(posKey(e));
    if (want && want.length === e.size && want.every((l) => free(l, e.t)) && !(want.length === 1 && want[0] === prevLane && e.t - prevT < p.jackMinMs)) {
      for (const l of want) put(e.t, l, e, e.size > 1 ? "chord" : "walk");
      prevLane = want[0]!;
      prevT = e.t;
      prevPitch = e.slot.onset?.pitch ?? prevPitch;
      copied++;
      i++;
      continue;
    }
    // A run: an evenly spaced stream of single notes, or (failing that) an uneven
    // burst whose gaps all stay under ~half a beat (syncopated figures).
    let j = i + 1;
    const spacing = (events[i + 1]?.t ?? Infinity) - e.t;
    const single = (x: NoteEvent | undefined) => !!x && x.size === 1 && x.holdEnd === undefined && x.slot.segment === curSeg;
    let even = true;
    if (single(e) && spacing <= e.slot.beatLen * 0.55) {
      while (j < events.length && single(events[j]) && Math.abs(events[j]!.t - events[j - 1]!.t - spacing) <= spacing * 0.12) j++;
      if (j - i < 4) {
        let k = i + 1;
        while (k < events.length && single(events[k]) && events[k]!.t - events[k - 1]!.t <= e.slot.beatLen * 0.55) k++;
        if (k - i >= 4) {
          j = k;
          even = false;
        }
      }
    }
    const n = j - i;
    const sp = pctx.potential?.[curSeg];
    const pot = sp?.value ?? 0.35;
    // A style weight of 0 removes a family (e.g. hand-crossing shapes in flow).
    const allowed = [...p.families, ...(pot >= p.technicalFrom - style.technicalBias ? p.technical : [])].filter((f) => (style.family[f] ?? 1) > 0);
    const runFamilies = allowed.filter((f) => {
      if (f === "walk") return false;
      // Uneven bursts only take shapes that don't rely on a steady pulse.
      if (!even && f !== "alternate" && f !== "stairs" && f !== "split" && f !== "zigzag") return false;
      if (f === "anchor") return n >= 5 && 2 * spacing >= p.jackMinMs;
      if (f === "jumpstream") return n >= 6 && spacing >= 105;
      return f === "alternate" || f === "stairs" ? n >= 3 : f === "roll" ? n >= 6 : n >= 4;
    });
    if (n < 3 || !runFamilies.length) {
      walk(e);
      i++;
      continue;
    }
    const run = events.slice(i, j);
    const key = `${n}|${even ? Math.round((spacing / beatMs) * 12) : "u"}|${e.slot.barPos}`;
    let motif = segMotifs.get(key);
    if (motif) {
      motifReuse++;
      // Repeat with variation: in the second half of each 8-bar phrase a reused motif is mirrored (A A′).
      const barInSeg = e.slot.bar - (repeats?.barBase(curSeg) ?? 0);
      if (Math.floor(barInSeg / 4) % 2 === 1) motif = { ...motif, dir: motif.dir === 1 ? -1 : 1, start: 3 - motif.start };
    }
    else {
      const past = pastMotifs.get(key);
      if (past && runFamilies.includes(past.family)) {
        motif = { ...past, dir: past.dir === 1 ? -1 : 1, start: 3 - past.start }; // mirrored callback
        motifReuse++;
      } else {
        const half = Math.floor(n / 2);
        const pitchOf = (x: NoteEvent) => x.slot.onset?.pitch ?? 0.5;
        const trend = run.slice(half).reduce((a, x) => a + pitchOf(x), 0) / (n - half) - run.slice(0, half).reduce((a, x) => a + pitchOf(x), 0) / Math.max(1, half);
        const dir: 1 | -1 = trend > 0.03 ? 1 : trend < -0.03 ? -1 : rand() < 0.5 ? 1 : -1;
        const ctxW = (f: PatternFamily) => {
          let w = 1;
          if (sp && sp.percussive > 0.6 && PERCUSSIVE.includes(f)) w *= 1.4;
          if (sp && sp.melody > 0.45 && MELODIC.includes(f)) w *= 1.4;
          if (DEMANDING.includes(f)) w *= pot >= 0.55 ? 1.35 : pot < 0.3 ? 0.5 : 1;
          return w * (style.family[f] ?? 1);
        };
        const weights = runFamilies.map((f) => (BASE_WEIGHT[f] ?? 0.5) * ctxW(f) * (f === lastFamily ? 0.35 : 1) * (f === "jumptrill" && spacing < 140 ? 0 : 1));
        let r = rand() * weights.reduce((a, w) => a + w, 0);
        let family = runFamilies[0]!;
        for (let k = 0; k < runFamilies.length; k++) if ((r -= weights[k]!) <= 0) ((family = runFamilies[k]!), (k = 99));
        const start = dir === 1 ? (prevLane === 0 ? 1 : 0) : prevLane === 3 ? 2 : 3;
        motif = { family, dir, start };
      }
      segMotifs.set(key, motif);
    }
    lastFamily = motif.family;
    if (motif.family === "jumpstream") {
      let single = motif.start;
      run.forEach((x, k) => {
        if (k % 2 === 0) {
          const shapes = [[0, 2], [1, 3], [0, 3], [1, 2]].filter((sh) => !sh.includes(single) && sh.join() !== lastShape && sh.every((l) => free(l, x.t)));
          const sh = shapes[Math.floor(rand() * shapes.length)];
          if (sh) {
            lastShape = sh.join();
            for (const l of sh) put(x.t, l, x, "jumpstream");
            return;
          }
          walk(x);
          return;
        }
        single = patternLanes("stairs", 1, (single + motif!.dir + 4) % 4, motif!.dir)[0]!;
        const lane = pickLane(single, x.t, notes.length ? [notes[notes.length - 1]!.lane] : []);
        if (lane < 0) return void dropped++;
        put(x.t, lane, x, "jumpstream");
        single = lane;
      });
      prevLane = notes[notes.length - 1]?.lane ?? prevLane;
    } else if (motif.family === "jumptrill") {
      const shapes = rand() < 0.5 ? [[0, 1], [2, 3]] : [[0, 2], [1, 3]];
      run.forEach((x, k) => {
        const shape = shapes[(k + (motif!.dir === 1 ? 0 : 1)) % 2]!;
        if (shape.every((l) => free(l, x.t))) for (const l of shape) put(x.t, l, x, "jumptrill");
        else walk(x);
      });
      prevLane = notes[notes.length - 1]?.lane ?? prevLane;
    } else {
      const lanes = patternLanes(motif.family, n, motif.start, motif.dir);
      run.forEach((x, k) => {
        const lane = pickLane(lanes[k]!, x.t, prevLane >= 0 && x.t - prevT < p.jackMinMs ? [prevLane] : []);
        if (lane < 0) return void dropped++;
        put(x.t, lane, x, motif!.family);
        prevLane = lane;
        prevT = x.t;
        prevPitch = x.slot.onset?.pitch ?? prevPitch;
      });
    }
    prevT = run[run.length - 1]!.t;
    i = j;
  }
  return { notes, families, motifReuse, dropped, copied };
}
