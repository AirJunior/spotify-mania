// Central judgement module. All timing decisions go through judgeOffset().

export const JUDGEMENTS = ["perfect", "great", "good", "miss"] as const;
export type Judgement = (typeof JUDGEMENTS)[number];

/**
 * Symmetric hit windows in ms (|press − note time|).
 * `earlyMiss`: a press this early (but outside `good`) counts as a Miss on
 * that note instead of a harmless ghost tap. Must be ≥ good.
 */
export interface JudgementWindows {
  perfect: number;
  great: number;
  good: number;
  earlyMiss: number;
}

export const DEFAULT_WINDOWS: Readonly<JudgementWindows> = Object.freeze({
  perfect: 25,
  great: 55,
  good: 95,
  earlyMiss: 140,
});

export function validateWindows(w: JudgementWindows): string[] {
  const errors: string[] = [];
  const vals = [w.perfect, w.great, w.good, w.earlyMiss];
  if (vals.some((v) => !Number.isFinite(v) || v <= 0)) errors.push("All windows must be positive numbers.");
  if (!(w.perfect <= w.great && w.great <= w.good && w.good <= w.earlyMiss)) {
    errors.push("Windows must satisfy perfect ≤ great ≤ good ≤ earlyMiss.");
  }
  return errors;
}

/**
 * Judges a press at `deltaMs = pressTime − noteTime` (negative = early).
 * Returns null when the press is too early to concern this note.
 * Late presses beyond `good` return "miss".
 */
export function judgeOffset(deltaMs: number, w: JudgementWindows): Judgement | null {
  const abs = deltaMs < 0 ? -deltaMs : deltaMs;
  if (abs <= w.perfect) return "perfect";
  if (abs <= w.great) return "great";
  if (abs <= w.good) return "good";
  if (deltaMs > 0) return "miss";
  return -deltaMs <= w.earlyMiss ? "miss" : null;
}
