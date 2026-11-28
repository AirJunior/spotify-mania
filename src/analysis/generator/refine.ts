// Stage 5: chart quality control. Prefers moving notes over deleting them, and
// reports every fix so generated charts can be compared and debugged.

import type { Lane } from "../../core/chart/chart.ts";
import type { PlacedNote } from "./patterns.ts";
import type { Profile } from "./profiles.ts";
import type { Slot } from "./rhythm-select.ts";

export interface QcReport {
  holdsFixed: number;
  relaned: number;
  removedUnplayable: number;
  streaksBroken: number;
  oneHandTrillsFixed: number;
  removedForDensity: number;
  chordsReduced: number;
  gapNotesAdded: number;
  mirroredPhrases: number;
  laneShare: number[];
}

interface Ctx {
  slots: Slot[];
  beatMs: number;
  energy: (t: number) => number;
  /** Keep lane distances (flow style): balance only by mirroring. */
  keepAdjacency?: boolean;
}

const cross = (l: number) => (l < 2 ? l + 2 : l - 2);
const sameHand = (a: number, b: number) => (a < 2) === (b < 2);
const sortNotes = (n: PlacedNote[]) => n.sort((a, b) => a.t - b.t || a.lane - b.lane);

/** Re-validates every note in time order; moves invalid notes to a free lane, else drops them. */
function enforcePlayability(notes: PlacedNote[], p: Profile, r: QcReport): PlacedNote[] {
  sortNotes(notes);
  const out: PlacedNote[] = [];
  const laneLast = [-Infinity, -Infinity, -Infinity, -Infinity];
  const busy = [-Infinity, -Infinity, -Infinity, -Infinity];
  let k = 0;
  while (k < notes.length) {
    const t = notes[k]!.t;
    const group: PlacedNote[] = [];
    while (k < notes.length && notes[k]!.t === t) group.push(notes[k++]!);
    const used = new Set<number>();
    for (const n of group) {
      const ok = (l: number) => !used.has(l) && busy[l]! <= t - 40 && t - laneLast[l]! >= p.jackMinMs;
      let lane = n.lane as number;
      if (!ok(lane)) {
        const alt = [lane ^ 1, cross(lane), 3 - lane, 0, 1, 2, 3].find(ok);
        if (alt === undefined) {
          r.removedUnplayable++;
          continue;
        }
        lane = alt;
        r.relaned++;
      }
      used.add(lane);
      const placed = { ...n, lane: lane as Lane };
      if (placed.end !== undefined) busy[lane] = placed.end;
      laneLast[lane] = placed.end ?? t;
      out.push(placed);
    }
  }
  return out;
}

export function refine(input: PlacedNote[], p: Profile, ctx: Ctx): { notes: PlacedNote[]; report: QcReport } {
  const r: QcReport = { holdsFixed: 0, relaned: 0, removedUnplayable: 0, streaksBroken: 0, oneHandTrillsFixed: 0, removedForDensity: 0, chordsReduced: 0, gapNotesAdded: 0, mirroredPhrases: 0, laneShare: [] };
  let notes = sortNotes(input.map((n) => ({ ...n })));
  // Duplicates.
  notes = notes.filter((n, i) => i === 0 || !(n.t === notes[i - 1]!.t && n.lane === notes[i - 1]!.lane));

  // 1. Holds: release before the next note in the lane; cap simultaneous holds.
  for (const h of notes) {
    if (h.end === undefined) continue;
    const next = notes.find((n) => n !== h && n.lane === h.lane && n.t > h.t && n.t <= h.end! + 60);
    if (next) {
      h.end = Math.round(next.t - Math.max(60, ctx.beatMs / 4));
      r.holdsFixed++;
    }
    const active = notes.filter((o) => o !== h && o.end !== undefined && o.t <= h.t && o.end > h.t).length;
    if (h.end - h.t < p.minHoldMs || active >= p.maxSimultaneousHolds) {
      delete h.end;
      r.holdsFixed++;
    }
  }

  notes = enforcePlayability(notes, p, r);

  // 2. Break same-lane streaks (3+ singles in one lane) and one-hand fast trills.
  const singles = () => notes.filter((n, i) => notes[i - 1]?.t !== n.t && notes[i + 1]?.t !== n.t && n.end === undefined);
  {
    const s = singles();
    for (let i = 2; i < s.length; i++) {
      if (s[i]!.lane === s[i - 1]!.lane && s[i - 1]!.lane === s[i - 2]!.lane) {
        s[i - 1]!.lane = cross(s[i - 1]!.lane) as Lane;
        r.streaksBroken++;
      }
    }
    let runStart = 0;
    for (let i = 1; i <= s.length; i++) {
      const cont = i < s.length && s[i]!.t - s[i - 1]!.t < 130 && sameHand(s[i]!.lane, s[i - 1]!.lane) && s[i]!.lane !== s[i - 1]!.lane;
      if (cont) continue;
      if (i - runStart >= 4) {
        for (let k = runStart + 1; k < i; k += 2) s[k]!.lane = cross(s[k]!.lane) as Lane;
        r.oneHandTrillsFixed++;
      }
      runStart = i;
    }
  }

  // 3. Density cap (sliding 1 s window), removing the least salient notes.
  const cap = p.peakNps;
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0, j = 0; i < notes.length; i++) {
      while (notes[i]!.t - notes[j]!.t >= 1000) j++;
      if (i - j + 1 > cap) {
        let weakest = j;
        for (let k = j; k <= i; k++) if (notes[k]!.sal < notes[weakest]!.sal && notes[k]!.end === undefined) weakest = k;
        notes.splice(weakest, 1);
        r.removedForDensity++;
        changed = true;
        break;
      }
    }
  }

  // 4. Chord frequency cap: reduce the weakest chords to single notes.
  const times = new Map<number, PlacedNote[]>();
  for (const n of notes) (times.get(n.t) ?? times.set(n.t, []).get(n.t)!).push(n);
  const chords = [...times.values()].filter((g) => g.length > 1).sort((a, b) => a[0]!.sal - b[0]!.sal);
  const maxChords = Math.floor(times.size * Math.max(p.chordRate * (p.chordsAtPhraseStartOnly ? 1.2 : 1.6), p.maxChord > 1 ? 0.02 : 0));
  for (let i = 0; i < chords.length - maxChords; i++) {
    const g = chords[i]!;
    for (const n of g.slice(1)) notes.splice(notes.indexOf(n), 1);
    r.chordsReduced++;
  }

  // 5. Fill long empty stretches while the music is active, from the strongest beats.
  const gapLimit = Math.max(4 * ctx.beatMs, 2500);
  const add: PlacedNote[] = [];
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1]!;
    const b = notes[i]!;
    if (b.t - (a.end ?? a.t) < gapLimit) continue;
    const mid = (a.t + b.t) / 2;
    if (ctx.energy(mid) < 0.35) continue;
    const every = Math.max(p.minGapMs, ctx.beatMs * (p.maxLevel === 0 ? 2 : 1));
    let last = a.end ?? a.t;
    let lane = cross(a.lane);
    // Fill from real attacks first; plain beats only where the gap has none.
    const inGap = ctx.slots.filter((s) => s.t > (a.end ?? a.t) && s.t < b.t);
    const sounded = inGap.some((s) => s.onset && s.level <= p.maxLevel);
    for (const s of inGap) {
      if (s.t <= last + every || s.t >= b.t - every || (sounded ? !s.onset || s.level > p.maxLevel : s.level > 0)) continue;
      add.push({ t: s.t, lane: lane as Lane, sal: Math.max(0.05, s.sal), segment: s.segment, family: "walk" });
      lane = s.onset && (s.onset.pitch ?? 0.5) > 0.5 ? Math.min(3, lane + 1) : 3 - lane;
      last = s.t;
      r.gapNotesAdded++;
    }
  }
  notes = enforcePlayability([...notes, ...add], p, r);

  // 6. Lane balance: mirror whole phrases (keeps pattern shapes intact).
  const share = () => {
    const c = [0, 0, 0, 0];
    for (const n of notes) c[n.lane]!++;
    return c.map((x) => x / Math.max(1, notes.length));
  };
  // Small charts get a looser tolerance (a few notes swing the shares a lot).
  const tolHi = notes.length >= 40 ? 0.36 : 0.4;
  const tolLo = notes.length >= 40 ? 0.14 : 0.1;
  for (let iter = 0; iter < 6 && notes.length >= 12; iter++) {
    const s = share();
    const imbalance = (x: number[]) => Math.max(...x) - Math.min(...x);
    if (Math.max(...s) <= tolHi && Math.min(...s) >= tolLo) break;
    // Two shape-preserving transforms per phrase: left/right mirror (0↔3, 1↔2),
    // and inner/outer swap within each hand (0↔1, 2↔3), which mirroring can't fix.
    const transforms = ctx.keepAdjacency ? [(l: number) => 3 - l] : [(l: number) => 3 - l, (l: number) => l ^ 1];
    const segs = [...new Set(notes.map((n) => n.segment))];
    let best = -1;
    let bestT = 0;
    let bestVal = imbalance(s);
    for (const sg of segs) {
      for (let ti = 0; ti < transforms.length; ti++) {
        const c = [0, 0, 0, 0];
        for (const n of notes) c[n.segment === sg ? transforms[ti]!(n.lane) : n.lane]!++;
        const v = imbalance(c.map((x) => x / notes.length));
        if (v < bestVal - 0.01) (bestVal = v), (best = sg), (bestT = ti);
      }
    }
    if (best < 0) break;
    for (const n of notes) if (n.segment === best) n.lane = transforms[bestT]!(n.lane) as Lane;
    r.mirroredPhrases++;
  }
  notes = enforcePlayability(notes, p, r);
  r.laneShare = share().map((x) => Math.round(x * 100) / 100);
  return { notes, report: r };
}
