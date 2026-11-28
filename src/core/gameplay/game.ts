// Game state machine: idle → countdown → playing ⇄ paused → finished.
// Pure: every method takes the current performance.now() time.

import { LANE_COUNT, type Chart, type Lane } from "../chart/chart.ts";
import { DEFAULT_WINDOWS, validateWindows, type JudgementWindows } from "../judgement/judgement.ts";
import { DEFAULT_RULES, type ScoringRules } from "../scoring/scoring.ts";
import { SimulatedClock, type SongClock } from "../timing/clock.ts";
import { GameSession, type JudgementListener } from "./session.ts";

export type GamePhase = "idle" | "countdown" | "playing" | "paused" | "finished";

export interface GameOptions {
  windows?: JudgementWindows;
  rules?: ScoringRules;
  /** Lead-in before song time 0, and the countdown after resuming. */
  countdownMs?: number;
  /**
   * Audio offset (ms). Positive = your audio reaches you later than the player
   * reports (output latency, Bluetooth). Notes are judged and drawn that much later.
   */
  audioOffsetMs?: number;
  /** How long after the last note ends the run finishes. */
  endDelayMs?: number;
  /** Hold-release windows = judgement windows × this (default 1.5). */
  tailWindowScale?: number;
  clock?: SongClock;
  /** Count down before resuming (false when an external player drives time). Default true. */
  resumeCountdown?: boolean;
  /** Length of that countdown (default: countdownMs; 0 = resume at once). */
  resumeCountdownMs?: number;
  onJudgement?: JudgementListener;
  onPhaseChange?: (phase: GamePhase) => void;
}

export class Game {
  phase: GamePhase = "idle";
  session: GameSession;
  readonly chart: Chart;
  readonly clock: SongClock;
  readonly countdownMs: number;
  readonly endDelayMs: number;
  readonly audioOffsetMs: number;
  /** Physical key state per lane, tracked in every phase. */
  readonly laneDown = new Uint8Array(LANE_COUNT);
  private readonly opts: GameOptions;
  private readonly windows: JudgementWindows;
  /** True while counting down after a resume (song clock frozen). */
  private resumeCountdown = false;
  private countdownEnd = 0;
  /** Song time the resume countdown leads back to. */
  private resumeTarget = 0;

  constructor(chart: Chart, opts: GameOptions = {}) {
    this.chart = chart;
    this.opts = opts;
    this.windows = opts.windows ?? DEFAULT_WINDOWS;
    const errors = validateWindows(this.windows);
    if (errors.length) throw new Error(errors.join(" "));
    this.clock = opts.clock ?? new SimulatedClock();
    this.countdownMs = opts.countdownMs ?? 3000;
    this.endDelayMs = opts.endDelayMs ?? 1500;
    this.audioOffsetMs = opts.audioOffsetMs ?? 0;
    this.session = this.newSession();
  }

  /** Total length used for progress and the end condition. */
  get durationMs(): number {
    return Math.max(this.chart.meta.durationMs, this.session.lastNoteEnd + this.endDelayMs);
  }

  songTime(perf: number): number {
    return this.clock.time(perf) - this.audioOffsetMs;
  }

  /** Remaining countdown in ms (0 when not counting down). */
  countdownRemaining(perf: number): number {
    if (this.phase !== "countdown") return 0;
    return Math.max(0, this.resumeCountdown ? this.countdownEnd - perf : -this.clock.time(perf) / this.clock.rate);
  }

  progress(perf: number): number {
    return Math.min(1, Math.max(0, this.songTime(perf) / this.durationMs));
  }

  start(perf: number): void {
    if (this.phase !== "idle" && this.phase !== "finished") return;
    if (this.phase === "finished") this.session = this.newSession();
    this.resumeCountdown = false;
    this.clock.set(-this.countdownMs * this.clock.rate, perf, true); // lead-in: notes scroll in during the countdown
    this.setPhase("countdown");
  }

  restart(perf: number): void {
    this.session = this.newSession();
    this.phase = "idle";
    this.start(perf);
  }

  pause(perf: number): void {
    if (this.phase !== "countdown" && this.phase !== "playing") return;
    if (this.resumeCountdown) {
      // Paused again mid-countdown: go back to where the run actually was, not the rewound time.
      this.resumeCountdown = false;
      this.clock.set(this.resumeTarget, perf, false);
      this.setPhase("paused");
      return;
    }
    this.clock.pause(perf);
    this.resumeCountdown = false;
    this.setPhase("paused");
  }

  resume(perf: number): void {
    if (this.phase !== "paused") return;
    if (this.clock.time(perf) < 0) {
      this.clock.resume(perf); // still in the lead-in: just continue it
    } else if (this.opts.resumeCountdown === false || this.opts.resumeCountdownMs === 0) {
      this.clock.resume(perf);
      this.enterPlaying(perf);
      return;
    } else {
      // Rewind by the countdown and let the clock run: the notes scroll back in to the hit line, and judging
      // resumes exactly where you paused (notes before it were already played and stay resolved).
      const ms = this.opts.resumeCountdownMs ?? this.countdownMs;
      this.resumeTarget = this.clock.time(perf);
      this.clock.set(this.resumeTarget - ms * this.clock.rate, perf, true);
      this.resumeCountdown = true;
      this.countdownEnd = perf + ms;
    }
    this.setPhase("countdown");
  }

  togglePause(perf: number): void {
    if (this.phase === "paused") this.resume(perf);
    else this.pause(perf);
  }

  /** Advance game logic to `perf`. Call once per frame, before rendering. */
  tick(perf: number): void {
    if (this.phase === "countdown") {
      if (this.resumeCountdown) {
        if (perf < this.countdownEnd) return;
        this.resumeCountdown = false;
      } else if (this.clock.time(perf) < 0) {
        return;
      }
      this.enterPlaying(perf);
    }
    if (this.phase !== "playing") return;
    const t = this.songTime(perf);
    this.session.update(t);
    if ((this.session.complete && t >= this.session.lastNoteEnd + this.endDelayMs) || t >= this.durationMs) {
      this.session.update(this.durationMs);
      this.clock.pause(perf);
      this.setPhase("finished");
    }
  }

  /**
   * Lane input. `eventPerf` is the KeyboardEvent timestamp; judging uses it
   * rather than the frame time, so frame rate does not affect accuracy.
   */
  input(lane: Lane, down: boolean, eventPerf: number, nowPerf: number): void {
    this.laneDown[lane] = down ? 1 : 0;
    this.tick(nowPerf);
    if (this.phase !== "playing" || !this.clock.running) return; // no judging against a stopped clock
    const t = this.songTime(Math.min(eventPerf, nowPerf));
    if (down) this.session.press(lane, t);
    else this.session.release(lane, t);
  }

  /** Ends the run now (e.g. the song ended first): unplayed notes count as misses. */
  end(perf: number): void {
    if (this.phase === "idle" || this.phase === "finished") return;
    this.session.abandonHolds(this.songTime(perf));
    this.session.update(Infinity);
    this.clock.pause(perf);
    this.setPhase("finished");
  }

  private enterPlaying(perf: number): void {
    this.setPhase("playing");
    // A hold whose key was released while paused ends now.
    const t = this.songTime(perf);
    for (let lane = 0 as Lane; lane < LANE_COUNT; lane = (lane + 1) as Lane) {
      if (this.session.activeHold[lane] !== -1 && !this.laneDown[lane]) this.session.release(lane, t);
    }
  }

  private newSession(): GameSession {
    return new GameSession(this.chart, {
      windows: this.windows,
      rules: this.opts.rules ?? DEFAULT_RULES,
      tailWindowScale: this.opts.tailWindowScale ?? 1.5,
      onJudgement: this.opts.onJudgement,
    });
  }

  private setPhase(phase: GamePhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.opts.onPhaseChange?.(phase);
  }
}
