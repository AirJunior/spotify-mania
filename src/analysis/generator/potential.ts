// Difficulty potential: how much playable musical material a section (and the
// song) offers, independent of loudness. A loud sustained pad scores low; a
// quiet but intricate, syncopated hi-hat groove scores high.
//
// Each component is measured from the analysis and is 0–1:
//   activity    attacks per second (strength ≥ 0.12), saturating at 10/s
//   subdivision share of eighth- and sixteenth-grid slots that actually sound
//   syncopation share of attack strength on off-beat positions
//   accents     spread of attack strengths (clear accents give structure)
//   melody      average register movement between attacks
//   percussive  average percussiveness of attacks
// Confidence scales the whole thing down when the beat grid is a guess.

import type { RhythmAnalysis } from "../rhythm.ts";
import type { Segmenting, Slot } from "./rhythm-select.ts";

export interface SectionPotential {
  value: number;
  activity: number;
  subdivision: number;
  syncopation: number;
  accents: number;
  melody: number;
  percussive: number;
}

export interface SongPotential {
  /** Per analysis section (same order as the segments). */
  sections: SectionPotential[];
  /** Whole song: between the duration-weighted mean and the busiest sections. */
  value: number;
  label: "low" | "moderate" | "high" | "very high";
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function potentialLabel(v: number): SongPotential["label"] {
  return v < 0.28 ? "low" : v < 0.45 ? "moderate" : v < 0.62 ? "high" : "very high";
}

export function estimatePotential(a: RhythmAnalysis, seg: Segmenting, slots: Slot[]): SongPotential {
  const conf = a.bpm === null ? 0.6 : 0.75 + 0.25 * clamp01(a.bpmConfidence / 0.6);
  const sections = seg.segments.map((sg, si) => {
    const secs = Math.max(0.5, (sg.end - sg.start) / 1000);
    const ons = a.onsets.filter((o) => o.t >= sg.start && o.t < sg.end && o.strength >= 0.12);
    const activity = clamp01(ons.length / secs / 10);
    const mine = slots.filter((s) => s.segment === si);
    const fine = mine.filter((s) => s.level > 0);
    const subdivision = fine.length ? fine.filter((s) => s.onset && s.onset.strength >= 0.12).length / fine.length : 0;
    const hit = mine.filter((s) => s.onset);
    const totalStr = hit.reduce((x, s) => x + s.onset!.strength, 0);
    const syncopation = totalStr > 0 ? hit.filter((s) => s.level > 0).reduce((x, s) => x + s.onset!.strength, 0) / totalStr : 0;
    const strengths = ons.map((o) => o.strength);
    const mean = strengths.reduce((x, y) => x + y, 0) / Math.max(1, strengths.length);
    const sd = Math.sqrt(strengths.reduce((x, y) => x + (y - mean) ** 2, 0) / Math.max(1, strengths.length));
    const accents = clamp01(mean > 0 ? sd / mean : 0);
    let move = 0;
    for (let i = 1; i < ons.length; i++) move += Math.abs((ons[i]!.pitch ?? 0.5) - (ons[i - 1]!.pitch ?? 0.5));
    const melody = clamp01(ons.length > 1 ? (move / (ons.length - 1)) * 4 : 0);
    const percussive = ons.length ? ons.reduce((x, o) => x + (o.perc ?? 0.5), 0) / ons.length : 0;
    const value = clamp01(conf * (0.38 * activity + 0.24 * subdivision + 0.14 * syncopation + 0.08 * accents + 0.1 * melody + 0.06 * percussive));
    return { value, activity, subdivision, syncopation, accents, melody, percussive };
  });
  const weights = seg.segments.map((s) => Math.max(0, s.end - s.start));
  const wsum = weights.reduce((x, y) => x + y, 0) || 1;
  const mean = sections.reduce((x, s, i) => x + s.value * weights[i]!, 0) / wsum;
  // Busiest 30% of the song (by duration).
  const order = sections.map((s, i) => ({ v: s.value, w: weights[i]! })).sort((x, y) => y.v - x.v);
  let acc = 0;
  let top = 0;
  for (const o of order) {
    if (acc >= wsum * 0.3) break;
    const take = Math.min(o.w, wsum * 0.3 - acc);
    top += o.v * take;
    acc += take;
  }
  top = acc > 0 ? top / acc : mean;
  const value = 0.5 * mean + 0.5 * top;
  return { sections, value, label: potentialLabel(value) };
}
