// All scoring rules live here. Swap ScoringRules to change how score works.

import type { Judgement } from "../judgement/judgement.ts";

export interface ScoringRules {
  /** Score for a run where every judgement has weight 1. */
  maxScore: number;
  /** Accuracy/score weight per judgement, 0–1. */
  weights: Readonly<Record<Judgement, number>>;
  /** Whether the judgement resets combo. */
  breaksCombo: Readonly<Record<Judgement, boolean>>;
}

export const DEFAULT_RULES: Readonly<ScoringRules> = Object.freeze({
  maxScore: 1_000_000,
  weights: Object.freeze({ perfect: 1, great: 0.75, good: 0.4, miss: 0 }),
  breaksCombo: Object.freeze({ perfect: false, great: false, good: false, miss: true }),
});

export type HoldOutcome = "completed" | "dropped" | "missed";

/**
 * Accumulates judgements. Every tap, hold head and hold tail is one judgement
 * object; `totalObjects` is how many the chart contains.
 */
export class ScoreKeeper {
  readonly rules: ScoringRules;
  readonly totalObjects: number;
  readonly counts: Record<Judgement, number> = { perfect: 0, great: 0, good: 0, miss: 0 };
  readonly holds: Record<HoldOutcome, number> = { completed: 0, dropped: 0, missed: 0 };
  /** Score after each judgement, in order (for a progression graph). */
  readonly progression: number[] = [];
  combo = 0;
  maxCombo = 0;
  judged = 0;
  /** Timing of non-miss judgements: sum of offsets (ms) and count. */
  offsetSum = 0;
  offsetCount = 0;
  /** Non-perfect, non-miss judgements by side. */
  early = 0;
  late = 0;
  private weightSum = 0;

  constructor(rules: ScoringRules, totalObjects: number) {
    this.rules = rules;
    this.totalObjects = totalObjects;
  }

  /** `deltaMs`: input time − target time (negative = early). */
  record(j: Judgement, deltaMs = 0): void {
    this.counts[j]++;
    if (j !== "miss") {
      this.offsetSum += deltaMs;
      this.offsetCount++;
      if (j !== "perfect") {
        if (deltaMs < 0) this.early++;
        else this.late++;
      }
    }
    this.judged++;
    this.weightSum += this.rules.weights[j];
    if (this.rules.breaksCombo[j]) this.combo = 0;
    else if (++this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.progression.push(this.score);
  }

  recordHold(outcome: HoldOutcome): void {
    this.holds[outcome]++;
  }

  /** Grows toward maxScore as the chart is played. */
  get score(): number {
    return this.totalObjects > 0 ? Math.round((this.rules.maxScore * this.weightSum) / this.totalObjects) : 0;
  }

  /** 0–1 over judgements made so far (1 before anything is judged). */
  get accuracy(): number {
    return this.judged > 0 ? this.weightSum / this.judged : 1;
  }

  /** Mean timing offset of hits in ms (negative = early), or 0. */
  get meanOffset(): number {
    return this.offsetCount > 0 ? this.offsetSum / this.offsetCount : 0;
  }

  get fullCombo(): boolean {
    return this.judged > 0 && this.counts.miss === 0;
  }
}

export type Grade = "SS" | "S" | "A" | "B" | "C" | "D";

export function grade(accuracy: number): Grade {
  if (accuracy >= 1) return "SS";
  if (accuracy >= 0.95) return "S";
  if (accuracy >= 0.9) return "A";
  if (accuracy >= 0.8) return "B";
  if (accuracy >= 0.7) return "C";
  return "D";
}
