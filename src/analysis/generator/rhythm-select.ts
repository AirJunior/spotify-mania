// Stage 1–3: metrical grid → musical salience → note selection, holds, chords.
// Decides WHEN notes happen (and how big/long), not which lanes.

import type { Onset, RhythmAnalysis } from "../rhythm.ts";
import { energyAt } from "../rhythm.ts";
import { STYLES, type Profile, type StyleRules } from "./profiles.ts";

export interface Slot {
  t: number;
  beat: number;
  /** 0 beat, 1 eighth / triplet, 2 sixteenth. */
  level: 0 | 1 | 2;
  /** Metrical weight: downbeat 1 … sixteenth 0.25. */
  metric: number;
  /** Position key within the bar, for motif comparison. */
  barPos: string;
  bar: number;
  segment: number;
  onset: Onset | null;
  /** Musical importance 0–1 (onset strength, percussiveness, contrast, metre). */
  sal: number;
  beatLen: number;
}

export interface NoteEvent {
  t: number;
  sal: number;
  slot: Slot;
  /** 1 = single note, 2–3 = chord size. */
  size: number;
  holdEnd?: number;
  phraseStart: boolean;
}

export interface Segmenting {
  segments: { start: number; end: number; intensity: number; repeatOf?: number }[];
  segmentOf: (t: number) => number;
}

export function segmenting(a: RhythmAnalysis): Segmenting {
  let segments = a.segments?.length ? a.segments : null;
  if (!segments) {
    // Fallback: 8-second spans with intensity from energy.
    segments = [];
    for (let s = 0; s < a.durationMs; s += 8000) {
      let e = 0;
      let c = 0;
      for (let t = s; t < Math.min(a.durationMs, s + 8000); t += 200) (e += energyAt(a, t)), c++;
      segments.push({ start: s, end: Math.min(a.durationMs, s + 8000), intensity: c ? e / c : 0.5 });
    }
  }
  const segs = segments;
  return {
    segments: segs,
    segmentOf: (t) => {
      for (let i = segs.length - 1; i >= 0; i--) if (t >= segs[i]!.start) return i;
      return 0;
    },
  };
}

/** Builds the metrical grid and scores each slot. */
export function buildSlots(a: RhythmAnalysis, seg: Segmenting, style: StyleRules = STYLES.balanced): { slots: Slot[]; gridded: boolean; beatMs: number } {
  const beatMs = a.bpm ? 60000 / a.bpm : 500;
  const usable = a.beats.length >= 8 && a.bpm !== null;
  const slots: Slot[] = [];
  if (!usable) {
    // No trustworthy beat grid: onsets become slots, levelled by strength.
    for (const o of a.onsets) {
      const level: 0 | 1 | 2 = o.strength > 0.6 ? 0 : o.strength > 0.35 ? 1 : 2;
      const metric = [0.7, 0.45, 0.25][level]!;
      slots.push({ t: Math.round(o.t), beat: 0, level, metric, barPos: "", bar: Math.floor(o.t / (beatMs * 4)), segment: seg.segmentOf(o.t), onset: o, sal: 0.55 * o.strength + 0.2 * (o.perc ?? 0.5) + 0.25 * metric, beatLen: beatMs });
    }
    return { slots, gridded: false, beatMs };
  }
  const beats = a.beats;
  const downs = [...new Set(a.downbeats ?? [])].sort((x, y) => x - y);
  const down = new Set(downs);
  const firstDown = downs[0] ?? 0;
  // Beats per bar: the most common gap between downbeats (3/4, 6/8 … not just 4/4).
  const gaps = new Map<number, number>();
  for (let k = 1; k < downs.length; k++) gaps.set(downs[k]! - downs[k - 1]!, (gaps.get(downs[k]! - downs[k - 1]!) ?? 0) + 1);
  const meter = [...gaps].filter(([g]) => g >= 2 && g <= 7).sort((x, y) => y[1] - x[1])[0]?.[0] ?? 4;
  let di = -1;
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i]!;
    const len = (beats[i + 1] ?? b + (b - (beats[i - 1] ?? b - beatMs))) - b;
    // Bar position counts from the latest real downbeat, so odd bars and drift don't shift the grid.
    while (di + 1 < downs.length && downs[di + 1]! <= i) di++;
    const beatInBar = di >= 0 ? (i - downs[di]!) % meter : (((i - firstDown) % meter) + meter) % meter;
    const bar = di >= 0 ? di : Math.floor((i - firstDown) / meter);
    const strongMid = meter % 2 === 0 && beatInBar === meter / 2;
    const positions: [number, 0 | 1 | 2][] = a.triplet?.[i]
      ? [[0, 0], [1 / 3, 1], [2 / 3, 1]]
      : [[0, 0], [0.25, 2], [0.5, 1], [0.75, 2]];
    for (const [frac, level] of positions) {
      const metric = level === 0 ? (down.has(i) ? 1 : strongMid ? 0.8 : 0.7) : level === 1 ? 0.45 : 0.25;
      const t = Math.round(b + len * frac);
      slots.push({ t, beat: i, level, metric, barPos: `${beatInBar}:${Math.round(frac * 12)}`, bar, segment: seg.segmentOf(t), onset: null, sal: 0, beatLen: len });
    }
  }
  // Attach each onset to its nearest slot (within tolerance); keep the strongest.
  let j = 0;
  for (const o of a.onsets) {
    while (j < slots.length - 1 && slots[j + 1]!.t <= o.t) j++;
    const cands = [slots[j], slots[j + 1]].filter(Boolean) as Slot[];
    let best: Slot | null = null;
    for (const s of cands) {
      const tol = Math.min(70, s.beatLen * (s.level === 2 ? 0.1 : 0.16));
      if (Math.abs(s.t - o.t) <= tol && (!best || Math.abs(s.t - o.t) < Math.abs(best.t - o.t))) best = s;
    }
    if (best && (!best.onset || best.onset.strength < o.strength)) best.onset = o;
  }
  // Salience: onset strength, percussiveness, local contrast, metre.
  for (let k = 0; k < slots.length; k++) {
    const s = slots[k]!;
    if (!s.onset) {
      // Unsounded beats can serve as gentle anchors when the music is active.
      s.sal = s.level === 0 ? 0.12 * s.metric * energyAt(a, s.t) : 0;
      continue;
    }
    let localMax = 0;
    for (let q = k - 4; q <= k + 4; q++) localMax = Math.max(localMax, slots[q]?.onset?.strength ?? 0);
    const contrast = localMax > 0 ? s.onset.strength / localMax : 1;
    // Melodic change since the previous sounded slot (a new note is worth playing even when quiet).
    let prevPitch = s.onset.pitch ?? 0.5;
    for (let q = k - 1; q >= Math.max(0, k - 8); q--) if (slots[q]!.onset) {
      prevPitch = slots[q]!.onset!.pitch ?? prevPitch;
      break;
    }
    const pitchMove = Math.min(1, Math.abs((s.onset.pitch ?? 0.5) - prevPitch) * 4);
    s.sal = Math.min(1, 0.4 * s.onset.strength + 0.16 * (s.onset.perc ?? 0.5) * style.percWeight + 0.08 * pitchMove * style.pitchWeight + 0.13 * contrast + 0.23 * s.metric);
  }
  return { slots, gridded: true, beatMs };
}

/**
 * Picks notes per phrase: strongest slots up to a density set by the section's
 * potential (and only nudged by loudness), with spacing limits; nudges bars
 * toward the phrase's common rhythm so motifs repeat; caps fast runs.
 */
export function selectNotes(slots: Slot[], seg: Segmenting, p: Profile, densityScale = 1, potential: number[] = [], style: StyleRules = STYLES.balanced): Slot[] {
  const chosen: Slot[] = [];
  const bySeg = new Map<number, Slot[]>();
  const allBySeg = new Map<number, Slot[]>();
  for (const s of slots) {
    if (s.level > p.maxLevel) continue;
    (allBySeg.get(s.segment) ?? allBySeg.set(s.segment, []).get(s.segment)!).push(s);
    if (s.sal >= p.salienceFloor) (bySeg.get(s.segment) ?? bySeg.set(s.segment, []).get(s.segment)!).push(s);
  }
  /** Rhythm picked per segment, as "bar within segment|position in bar". */
  const picked = new Map<number, Set<string>>();
  const firstBar = (si: number) => Math.min(...(allBySeg.get(si) ?? []).map((s) => s.bar));
  const posKey = (s: Slot, base: number) => `${s.bar - base}|${s.barPos}`;
  for (const [si, cands] of bySeg) {
    const sg = seg.segments[si]!;
    const secs = Math.max(0.5, (sg.end - sg.start) / 1000);
    const pot = Math.min(1, (potential[si] ?? 0.35) * style.potentialScale);
    // Potential-based density, but never more than this difficulty's share of the attacks that are there.
    const attacks = cands.filter((s) => s.onset).length;
    const byPotential = Math.round((p.npsBase + p.npsRange * pot) * densityScale * secs * (0.8 + 0.3 * sg.intensity));
    // The share cap never goes below the difficulty's base density (easy charts stay musical, not stripped).
    const shareCap = Math.max(Math.ceil(attacks * Math.min(1, p.attackShare * style.attackScale * densityScale)), Math.round(p.npsBase * densityScale * secs));
    const target = Math.max(1, attacks ? Math.min(byPotential, shareCap) : byPotential);
    const ranked = [...cands].sort((a, b) => b.sal - a.sal || a.t - b.t);
    const pick: Slot[] = [];
    const ok = (s: Slot) => pick.every((x) => Math.abs(x.t - s.t) >= p.minGapMs);
    const base = firstBar(si);
    const record = () => picked.set(si, new Set(pick.map((s) => posKey(s, base))));

    // A repeated section (second chorus…) replays the first occurrence's rhythm
    // wherever this one sounds there too, then tops up from its own strongest hits.
    const tmpl = sg.repeatOf !== undefined ? picked.get(sg.repeatOf) : undefined;
    if (tmpl?.size && cands[0]?.barPos) {
      const same = (allBySeg.get(si) ?? []).filter((s) => tmpl.has(posKey(s, base)) && (s.onset || s.level === 0)).sort((a, b) => b.sal - a.sal);
      for (const s of same) if (ok(s)) pick.push(s);
      for (const s of ranked) {
        if (pick.length >= target * 0.9) break;
        if (!pick.includes(s) && ok(s)) pick.push(s);
      }
      record();
      chosen.push(...pick);
      continue;
    }

    for (const s of ranked) {
      if (pick.length >= target) break;
      if (ok(s)) pick.push(s);
    }
    // Motif consistency: positions used in at least half the bars become the
    // phrase's rhythm; rare weak positions are dropped, common ones filled in.
    const bars = new Set(cands.map((s) => s.bar));
    if (bars.size >= 2) {
      const freq = new Map<string, number>();
      for (const s of pick) freq.set(s.barPos, (freq.get(s.barPos) ?? 0) + 1);
      const median = [...pick].map((s) => s.sal).sort((a, b) => a - b)[pick.length >> 1] ?? 0;
      for (let i = pick.length - 1; i >= 0; i--) {
        const s = pick[i]!;
        if ((freq.get(s.barPos) ?? 0) / bars.size < 0.25 && s.sal < median && s.level > 0) pick.splice(i, 1);
      }
      const budget = Math.round(target * 1.15);
      for (const s of cands) {
        if (pick.length >= budget) break;
        if (pick.includes(s) || (freq.get(s.barPos) ?? 0) / bars.size < 0.5) continue;
        if (s.onset && s.sal >= p.salienceFloor * 1.5 && ok(s)) pick.push(s);
      }
    }
    record();
    chosen.push(...pick);
  }
  chosen.sort((a, b) => a.t - b.t);
  const songPot = potential.length ? potential.reduce((x, y) => x + y, 0) / potential.length : 0.35;
  return capRuns(chosen, p, Math.round(p.maxRun * (0.7 + 0.8 * Math.min(1, songPot * style.potentialScale))));
}

/** Limits runs of notes at sixteenth-or-faster spacing to p.maxRun by thinning the weakest. */
function capRuns(notes: Slot[], p: Profile, maxRun = p.maxRun): Slot[] {
  const out = [...notes];
  let changed = true;
  while (changed) {
    changed = false;
    let start = 0;
    for (let i = 1; i <= out.length; i++) {
      const fast = i < out.length && out[i]!.t - out[i - 1]!.t <= out[i]!.beatLen * 0.27;
      if (fast) continue;
      if (i - start > maxRun) {
        let weakest = start + 1;
        for (let k = start + 1; k < i - 1; k++) if (out[k]!.sal < out[weakest]!.sal) weakest = k;
        out.splice(weakest, 1);
        changed = true;
        break;
      }
      start = i;
    }
  }
  return out;
}

/** Marks holds on sustained, mostly harmonic events and chords on strong accents. */
export function shapeEvents(notes: Slot[], seg: Segmenting, p: Profile, rand: () => number, potential: number[] = [], style: StyleRules = STYLES.balanced): NoteEvent[] {
  const events: NoteEvent[] = notes.map((s, i) => ({
    t: s.t,
    sal: s.sal,
    slot: s,
    size: 1,
    phraseStart: i === 0 || notes[i - 1]!.segment !== s.segment,
  }));
  const segCount = new Map<number, number>();
  for (const e of events) segCount.set(e.slot.segment, (segCount.get(e.slot.segment) ?? 0) + 1);

  // Holds: sustain from the analysis, room before the next note, budget per phrase.
  const holdBudget = new Map<number, number>();
  const holdCands = events
    .map((e, i) => ({ e, i, next: events[i + 1]?.t ?? Infinity }))
    .filter(({ e, next }) => (e.slot.onset?.sustain ?? 0) >= p.minHoldMs && next - e.t >= p.minHoldMs + e.slot.beatLen / 4)
    .sort((x, y) => (y.e.slot.onset!.sustain! * y.e.sal) - (x.e.slot.onset!.sustain! * x.e.sal));
  for (const { e, next } of holdCands) {
    const seg = e.slot.segment;
    const used = holdBudget.get(seg) ?? 0;
    if (used >= Math.max(1, Math.round(p.holdRate * style.holdScale * (segCount.get(seg) ?? 0)))) continue;
    const gap = Math.max(e.slot.beatLen / 4, 120);
    const end = Math.round(Math.min(e.t + e.slot.onset!.sustain!, next - gap));
    // Snap the release to the grid (quarter-beat steps from the start).
    const q = e.slot.beatLen / 4;
    const snapped = Math.round(e.t + Math.floor((end - e.t) / q) * q);
    if (snapped - e.t < p.minHoldMs) continue;
    e.holdEnd = snapped;
    holdBudget.set(seg, used + 1);
  }

  // Chords: strong on-beat accents with bass or percussive weight, in loud phrases.
  if (p.maxChord > 1 && p.chordRate > 0) {
    const chordBudget = new Map<number, number>();
    const cands = events
      .filter((e) => {
        const o = e.slot.onset;
        const intensity = seg.segments[e.slot.segment]?.intensity ?? 0.5;
        const pot = potential[e.slot.segment] ?? 0.35;
        // Off-beat accents qualify only on hard charts in sections with real rhythmic material.
        const offbeatOk = e.slot.level === 1 && p.maxChord > 1 && !p.chordsAtPhraseStartOnly && pot >= 0.45 && e.sal >= 0.7;
        if (!o || e.holdEnd !== undefined || (e.slot.level > 0 && !offbeatOk) || intensity < 0.4) return false;
        if (p.chordsAtPhraseStartOnly && !(e.phraseStart && intensity > 0.7)) return false;
        return e.sal >= 0.55 && (o.band === "low" || (o.perc ?? 0) > 0.6);
      })
      .sort((x, y) => Number(y.phraseStart) - Number(x.phraseStart) || y.sal - x.sal);
    // Chords need breathing room: at most one per two beats (one per beat on Expert).
    const chordGapMs = (p.maxChord === 3 ? 1 : 2) * (cands[0]?.slot.beatLen ?? 500) * 0.95;
    const chordTimes: number[] = [];
    for (const e of cands) {
      if (chordTimes.some((t) => Math.abs(t - e.t) < chordGapMs)) continue;
      const segId = e.slot.segment;
      const used = chordBudget.get(segId) ?? 0;
      const rate = p.chordRate * style.chordScale * (0.5 + (potential[segId] ?? 0.35));
      if (used >= Math.max(e.phraseStart ? 1 : 0, Math.round(rate * (segCount.get(segId) ?? 0)))) continue;
      const intensity = seg.segments[segId]?.intensity ?? 0.5;
      e.size = p.maxChord === 3 && e.phraseStart && intensity > 0.85 && rand() < 0.6 ? 3 : 2;
      chordBudget.set(segId, used + 1);
      chordTimes.push(e.t);
    }
  }
  return events;
}
