// One play-through of a chart: note states, hit resolution, holds, misses.
// Pure and time-driven: callers pass song time explicitly.

import { LANE_COUNT, validateChart, type Chart, type Lane, type Note } from "../chart/chart.ts";
import { judgeOffset, type Judgement, type JudgementWindows } from "../judgement/judgement.ts";
import { ScoreKeeper, type ScoringRules } from "../scoring/scoring.ts";

export const NoteState = {
  Pending: 0,
  /** Hold head hit, key still held. */
  Holding: 1,
  /** Fully resolved; not drawn. */
  Done: 2,
  /** Failed hold (missed start or early release); body stays visible, dimmed. */
  Dropped: 3,
} as const;

export type NotePart = "tap" | "head" | "tail";

/** Called for every judgement. Arguments only, so no per-hit allocation. */
export type JudgementListener = (lane: Lane, judgement: Judgement, part: NotePart, deltaMs: number, noteIndex: number) => void;

export interface SessionOptions {
  windows: JudgementWindows;
  rules: ScoringRules;
  /** Hold releases are judged against the hold end with windows × this factor. */
  tailWindowScale: number;
  onJudgement?: JudgementListener | undefined;
}

export class GameSession {
  readonly notes: readonly Note[];
  /** Effective start time per note (chart offset applied). */
  readonly time: Float64Array;
  /** Effective end time per note (= time for taps). */
  readonly endTime: Float64Array;
  readonly isHold: Uint8Array;
  readonly state: Uint8Array;
  /** Note indices per lane, in time order. */
  readonly laneNotes: Int32Array[];
  /** Per lane: position in laneNotes of the first unresolved note. */
  readonly cursor = new Int32Array(LANE_COUNT);
  /** Per lane: note index of the hold being held, or -1. */
  readonly activeHold = new Int32Array(LANE_COUNT).fill(-1);
  readonly score: ScoreKeeper;
  readonly lastNoteEnd: number;
  /** Notes not yet fully resolved. */
  remaining: number;
  private readonly opts: SessionOptions;
  private readonly tailWindows: JudgementWindows;

  constructor(chart: Chart, opts: SessionOptions) {
    const errors = validateChart(chart);
    if (errors.length) throw new Error(`Invalid chart:\n${errors.slice(0, 5).join("\n")}`);
    this.opts = opts;
    const k = opts.tailWindowScale;
    const w = opts.windows;
    this.tailWindows = { perfect: w.perfect * k, great: w.great * k, good: w.good * k, earlyMiss: w.earlyMiss * k };
    this.notes = chart.notes;
    const n = chart.notes.length;
    const offset = chart.timing.offsetMs;
    this.time = new Float64Array(n);
    this.endTime = new Float64Array(n);
    this.isHold = new Uint8Array(n);
    this.state = new Uint8Array(n);
    const perLane: number[][] = [[], [], [], []];
    let holds = 0;
    let lastEnd = 0;
    chart.notes.forEach((note, i) => {
      this.time[i] = note.t + offset;
      this.endTime[i] = (note.end ?? note.t) + offset;
      if (note.end !== undefined) {
        this.isHold[i] = 1;
        holds++;
      }
      lastEnd = Math.max(lastEnd, this.endTime[i]!);
      perLane[note.lane]!.push(i);
    });
    this.laneNotes = perLane.map((l) => Int32Array.from(l));
    this.lastNoteEnd = lastEnd;
    this.remaining = n;
    this.score = new ScoreKeeper(opts.rules, n + holds);
  }

  get complete(): boolean {
    return this.remaining === 0;
  }

  /** Key pressed in `lane` at song time `t`. */
  press(lane: Lane, t: number): void {
    if (this.activeHold[lane] !== -1) return;
    const list = this.laneNotes[lane]!;
    while (this.cursor[lane]! < list.length) {
      const i = list[this.cursor[lane]!]!;
      const delta = t - this.time[i]!;
      const j = judgeOffset(delta, this.opts.windows);
      if (j === null) return; // too early for any note: ghost tap
      if (j === "miss") {
        this.missNote(lane, i, delta);
        if (delta > 0) continue; // was already late; this press may still hit the next note
        return; // early miss consumes the press
      }
      if (this.isHold[i]) {
        this.state[i] = NoteState.Holding;
        this.activeHold[lane] = i;
        this.emit(lane, j, "head", delta, i);
      } else {
        this.state[i] = NoteState.Done;
        this.advance(lane);
        this.emit(lane, j, "tap", delta, i);
      }
      return;
    }
  }

  /** Key released in `lane` at song time `t`. */
  release(lane: Lane, t: number): void {
    const i = this.activeHold[lane]!;
    if (i === -1) return;
    const delta = t - this.endTime[i]!;
    let j = judgeOffset(delta, this.tailWindows);
    if (j === "miss" && delta > 0) j = "good"; // released late (input arrived after the auto-complete point)
    if (j === null || j === "miss") this.dropHold(lane, i, delta);
    else this.completeHold(lane, i, j, delta);
  }

  /** Advances to song time `t`: misses late notes, completes held-through holds. */
  update(t: number): void {
    for (let lane = 0 as Lane; lane < LANE_COUNT; lane = (lane + 1) as Lane) {
      const held = this.activeHold[lane]!;
      // Held well past the end: resolve as a late release.
      if (held !== -1 && t - this.endTime[held]! > this.tailWindows.good) {
        this.completeHold(lane, held, "good", t - this.endTime[held]!);
      }
      const list = this.laneNotes[lane]!;
      while (this.cursor[lane]! < list.length) {
        const i = list[this.cursor[lane]!]!;
        if (this.state[i] !== NoteState.Pending) break;
        const late = t - this.time[i]!;
        if (late <= this.opts.windows.good) break;
        this.missNote(lane, i, late);
      }
    }
  }

  /**
   * The run is ending early (the song stopped first, or the player ended it):
   * holds still held were not finished, so they drop instead of completing.
   */
  abandonHolds(t: number): void {
    for (let lane = 0 as Lane; lane < LANE_COUNT; lane = (lane + 1) as Lane) {
      const i = this.activeHold[lane]!;
      if (i !== -1) this.dropHold(lane, i, t - this.endTime[i]!);
    }
  }

  private missNote(lane: Lane, i: number, delta: number): void {
    if (this.isHold[i]) {
      this.state[i] = NoteState.Dropped;
      this.advance(lane);
      this.score.recordHold("missed");
      this.emit(lane, "miss", "head", delta, i);
      this.emit(lane, "miss", "tail", 0, i);
    } else {
      this.state[i] = NoteState.Done;
      this.advance(lane);
      this.emit(lane, "miss", "tap", delta, i);
    }
  }

  private completeHold(lane: Lane, i: number, j: Judgement, delta: number): void {
    this.state[i] = NoteState.Done;
    this.activeHold[lane] = -1;
    this.advance(lane);
    this.score.recordHold("completed");
    this.emit(lane, j, "tail", delta, i);
  }

  private dropHold(lane: Lane, i: number, delta: number): void {
    this.state[i] = NoteState.Dropped;
    this.activeHold[lane] = -1;
    this.advance(lane);
    this.score.recordHold("dropped");
    this.emit(lane, "miss", "tail", delta, i);
  }

  private advance(lane: Lane): void {
    this.cursor[lane]!++;
    this.remaining--;
  }

  private emit(lane: Lane, j: Judgement, part: NotePart, delta: number, i: number): void {
    this.score.record(j, delta);
    this.opts.onJudgement?.(lane, j, part, delta, i);
  }
}
