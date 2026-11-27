// Per-difficulty mapping rules. Difficulty changes rhythm depth, density,
// spacing, run length, pattern vocabulary, chords and holds together.

import type { DifficultyName } from "../../core/chart/chart.ts";

export type PatternFamily = "walk" | "alternate" | "stairs" | "trill" | "zigzag" | "roll" | "jumptrill";

export interface Profile {
  /** Deepest grid level used: 0 beats, 1 eighths, 2 sixteenths/triplets. */
  maxLevel: 0 | 1 | 2;
  /** Target notes per second at full phrase intensity. */
  nps: number;
  /** Minimum time between successive note times (ms). */
  minGapMs: number;
  /** Fastest allowed repeat in one lane (ms). */
  jackMinMs: number;
  /** Longest run of notes at the finest spacing. */
  maxRun: number;
  /** Share of eligible accents that become chords. */
  chordRate: number;
  maxChord: 1 | 2 | 3;
  /** Chords only at phrase starts (gentle difficulties). */
  chordsAtPhraseStartOnly: boolean;
  /** Share of eligible sustained notes that become holds. */
  holdRate: number;
  minHoldMs: number;
  maxSimultaneousHolds: number;
  families: PatternFamily[];
  /** Minimum salience for a grid slot to be considered. */
  salienceFloor: number;
}

export const PROFILES: Record<DifficultyName, Profile> = {
  Beginner: {
    maxLevel: 0, nps: 1.0, minGapMs: 420, jackMinMs: 700, maxRun: 4, chordRate: 0, maxChord: 1, chordsAtPhraseStartOnly: true,
    holdRate: 0.35, minHoldMs: 600, maxSimultaneousHolds: 1, families: ["walk"], salienceFloor: 0.12,
  },
  Easy: {
    maxLevel: 1, nps: 1.9, minGapMs: 250, jackMinMs: 450, maxRun: 4, chordRate: 0.04, maxChord: 2, chordsAtPhraseStartOnly: true,
    holdRate: 0.3, minHoldMs: 450, maxSimultaneousHolds: 1, families: ["walk", "alternate", "stairs"], salienceFloor: 0.1,
  },
  Normal: {
    maxLevel: 2, nps: 3.1, minGapMs: 140, jackMinMs: 300, maxRun: 6, chordRate: 0.08, maxChord: 2, chordsAtPhraseStartOnly: false,
    holdRate: 0.25, minHoldMs: 350, maxSimultaneousHolds: 1, families: ["walk", "alternate", "stairs", "trill", "zigzag"], salienceFloor: 0.08,
  },
  Hard: {
    maxLevel: 2, nps: 4.8, minGapMs: 100, jackMinMs: 210, maxRun: 12, chordRate: 0.13, maxChord: 2, chordsAtPhraseStartOnly: false,
    holdRate: 0.22, minHoldMs: 300, maxSimultaneousHolds: 2, families: ["walk", "stairs", "trill", "zigzag", "roll"], salienceFloor: 0.05,
  },
  Expert: {
    maxLevel: 2, nps: 6.8, minGapMs: 75, jackMinMs: 160, maxRun: 24, chordRate: 0.19, maxChord: 3, chordsAtPhraseStartOnly: false,
    holdRate: 0.2, minHoldMs: 250, maxSimultaneousHolds: 2, families: ["walk", "stairs", "trill", "zigzag", "roll", "jumptrill"], salienceFloor: 0.03,
  },
};
