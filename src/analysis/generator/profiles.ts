// Per-difficulty mapping rules. Difficulty changes rhythm depth, density,
// spacing, run length, pattern vocabulary, chords and holds together.
//
// Density is not fixed per difficulty: each section's target is
//   (npsBase + npsRange × section potential) × (0.8 + 0.3 × loudness),
// so a sparse ballad stays near the floor while an intricate section can reach
// the ceiling. Loudness only nudges it (a loud pad is not a reason for notes).

import type { DifficultyName } from "../../core/chart/chart.ts";

export type PatternFamily = "walk" | "alternate" | "stairs" | "trill" | "zigzag" | "roll" | "jumptrill" | "split" | "anchor" | "jumpstream";

export interface Profile {
  /** Deepest grid level used: 0 beats, 1 eighths, 2 sixteenths/triplets. */
  maxLevel: 0 | 1 | 2;
  /** Notes per second for a section with no potential, and the extra at full potential. */
  npsBase: number;
  npsRange: number;
  /** Most notes allowed in any 1 s window. */
  peakNps: number;
  /** Largest share of a section's sounded attacks this difficulty may use (keeps room for the next one). */
  attackShare: number;
  /** Minimum time between successive note times (ms). */
  minGapMs: number;
  /** Fastest allowed repeat in one lane (ms). */
  jackMinMs: number;
  /** Longest run of notes at the finest spacing (scaled up by potential). */
  maxRun: number;
  /** Share of eligible accents that become chords (scaled by potential). */
  chordRate: number;
  maxChord: 1 | 2 | 3;
  /** Chords only at phrase starts (gentle difficulties). */
  chordsAtPhraseStartOnly: boolean;
  /** Share of eligible sustained notes that become holds. */
  holdRate: number;
  minHoldMs: number;
  maxSimultaneousHolds: number;
  families: PatternFamily[];
  /** Families that need a section potential above `technicalFrom`. */
  technical: PatternFamily[];
  technicalFrom: number;
  /** Minimum salience for a grid slot to be considered. */
  salienceFloor: number;
}

export const PROFILES: Record<DifficultyName, Profile> = {
  Beginner: {
    maxLevel: 0, attackShare: 0.22, npsBase: 0.7, npsRange: 0.8, peakNps: 3, minGapMs: 420, jackMinMs: 700, maxRun: 4, chordRate: 0, maxChord: 1, chordsAtPhraseStartOnly: true,
    holdRate: 0.35, minHoldMs: 600, maxSimultaneousHolds: 1, families: ["walk"], technical: [], technicalFrom: 1, salienceFloor: 0.12,
  },
  Easy: {
    maxLevel: 1, attackShare: 0.4, npsBase: 1.2, npsRange: 1.6, peakNps: 5, minGapMs: 250, jackMinMs: 450, maxRun: 4, chordRate: 0.04, maxChord: 2, chordsAtPhraseStartOnly: true,
    holdRate: 0.3, minHoldMs: 450, maxSimultaneousHolds: 1, families: ["walk", "alternate", "stairs"], technical: [], technicalFrom: 1, salienceFloor: 0.1,
  },
  Normal: {
    maxLevel: 2, attackShare: 0.62, npsBase: 1.9, npsRange: 3.2, peakNps: 8, minGapMs: 140, jackMinMs: 300, maxRun: 6, chordRate: 0.09, maxChord: 2, chordsAtPhraseStartOnly: false,
    holdRate: 0.25, minHoldMs: 350, maxSimultaneousHolds: 1, families: ["walk", "alternate", "stairs", "trill", "zigzag", "split"], technical: [], technicalFrom: 1, salienceFloor: 0.07,
  },
  Hard: {
    maxLevel: 2, attackShare: 0.84, npsBase: 2.8, npsRange: 6.2, peakNps: 12, minGapMs: 95, jackMinMs: 200, maxRun: 12, chordRate: 0.14, maxChord: 2, chordsAtPhraseStartOnly: false,
    holdRate: 0.22, minHoldMs: 300, maxSimultaneousHolds: 2, families: ["walk", "alternate", "stairs", "trill", "zigzag", "roll", "split", "anchor"], technical: ["jumptrill", "jumpstream"], technicalFrom: 0.55, salienceFloor: 0.04,
  },
  Expert: {
    maxLevel: 2, attackShare: 1, npsBase: 3.6, npsRange: 9.4, peakNps: 16, minGapMs: 70, jackMinMs: 180, maxRun: 24, chordRate: 0.24, maxChord: 3, chordsAtPhraseStartOnly: false,
    holdRate: 0.2, minHoldMs: 250, maxSimultaneousHolds: 2, families: ["walk", "alternate", "stairs", "trill", "zigzag", "roll", "split", "anchor", "jumptrill"], technical: ["jumpstream"], technicalFrom: 0.4, salienceFloor: 0.025,
  },
};

// ---------- Styles ----------
export type ChartStyle = "balanced" | "rhythm" | "melodic" | "technical" | "flow";
export const CHART_STYLES: ChartStyle[] = ["balanced", "rhythm", "melodic", "technical", "flow"];
export const STYLE_LABELS: Record<ChartStyle, string> = { balanced: "Balanced", rhythm: "Rhythm", melodic: "Melodic", technical: "Technical", flow: "Flow" };
export const STYLE_HINTS: Record<ChartStyle, string> = {
  balanced: "Follows the song: drums and melody, patterns and chords in proportion.",
  rhythm: "Drums first: accents, chords on hits, trills and hand alternation.",
  melodic: "Melody first: lanes follow pitch, more holds, fewer chords.",
  technical: "Denser where the music allows, with anchors, jumpstreams and rolls.",
  flow: "Smooth hand movement: stairs and rolls, fewer jumps and chords.",
};

export interface StyleRules {
  /** Salience weight of percussive attacks vs pitch change. */
  percWeight: number;
  pitchWeight: number;
  /** Multiplies the section potential used for density. */
  potentialScale: number;
  /** Multiplies the share of a section's attacks a difficulty may use. */
  attackScale: number;
  chordScale: number;
  holdScale: number;
  /** Family weight multipliers. */
  family: Partial<Record<PatternFamily, number>>;
  /** Lowers the section potential needed for the technical families. */
  technicalBias: number;
  /** Lanes prefer small steps (flow). */
  smooth: boolean;
}

export const STYLES: Record<ChartStyle, StyleRules> = {
  balanced: { percWeight: 1, pitchWeight: 1, potentialScale: 1, attackScale: 1, chordScale: 1, holdScale: 1, family: {}, technicalBias: 0, smooth: false },
  rhythm: { percWeight: 1.5, pitchWeight: 0.6, potentialScale: 1, attackScale: 1, chordScale: 1.35, holdScale: 0.8, family: { trill: 1.6, alternate: 1.5, jumptrill: 1.6, jumpstream: 1.4, stairs: 0.6, walk: 0.8 }, technicalBias: 0, smooth: false },
  melodic: { percWeight: 0.6, pitchWeight: 1.6, potentialScale: 0.95, attackScale: 0.95, chordScale: 0.55, holdScale: 1.45, family: { walk: 1.6, stairs: 1.5, split: 1.2, trill: 0.6, jumptrill: 0.3, jumpstream: 0.3, anchor: 0.5 }, technicalBias: 0, smooth: false },
  technical: { percWeight: 1.1, pitchWeight: 1, potentialScale: 1.18, attackScale: 1.12, chordScale: 1.2, holdScale: 0.8, family: { anchor: 2.2, jumpstream: 2, jumptrill: 1.5, roll: 1.6, zigzag: 1.5, split: 1.5, walk: 0.5, stairs: 0.7, alternate: 0.7 }, technicalBias: 0.15, smooth: false },
  flow: { percWeight: 0.9, pitchWeight: 1.2, potentialScale: 0.92, attackScale: 0.95, chordScale: 0.6, holdScale: 1.2, family: { stairs: 2.2, walk: 1.5, roll: 0.6, alternate: 0, trill: 0, zigzag: 0, split: 0, anchor: 0, jumptrill: 0, jumpstream: 0 }, technicalBias: 0, smooth: true },
};
