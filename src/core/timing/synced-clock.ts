// A song clock driven by an external player (Spotify). Platform-neutral:
// callers feed it position anchors; it extrapolates between them.
//
// Anchors arrive irregularly. Small disagreements are slewed out gradually so
// notes never visibly jump; large ones are snapped (and reported so the game
// can treat them as a seek). Before the song starts, the clock free-runs
// through the lead-in and then holds at 0 until the player reports playback.

import type { SongClock } from "./clock.ts";

export interface PlayerAnchor {
  /** Song position (ms) at `atPerfMs`. */
  positionMs: number;
  /** performance.now() time of that position. */
  atPerfMs: number;
  /** True only when audio is actually advancing (playing and not buffering). */
  advancing: boolean;
}

export type IngestResult =
  | { kind: "synced" } // first lock or re-lock after pause/lead-in
  | { kind: "ok"; errorMs: number } // within tolerance (slewed)
  | { kind: "snap"; errorMs: number } // moderate correction applied instantly
  | { kind: "jump"; errorMs: number } // large discontinuity: likely a seek
  | { kind: "stopped" }; // player not advancing

export const SYNC = {
  /** Below this error nothing is corrected (noise). */
  deadbandMs: 3,
  /** Fraction of the error removed per anchor when slewing. */
  slew: 0.15,
  /** Above this error the clock snaps instead of slewing. */
  snapMs: 80,
  /** Above this error a snap is reported as a jump (seek). */
  jumpMs: 1000,
} as const;

export class SyncedClock implements SongClock {
  readonly rate = 1;
  private base = 0;
  private basePerf = 0;
  private advancing = false;
  /** "lead-in": free-running before the song; "follow": tracking anchors. */
  private mode: "lead-in" | "follow" = "follow";
  private holdAtZero = false;

  get running(): boolean {
    return this.advancing;
  }

  /** True once the lead-in reached 0 and is waiting for the player to start. */
  waitingForStart(perfMs: number): boolean {
    return this.mode === "lead-in" && this.holdAtZero && this.raw(perfMs) >= 0;
  }

  time(perfMs: number): number {
    const t = this.raw(perfMs);
    return this.mode === "lead-in" && this.holdAtZero && t > 0 ? 0 : t;
  }

  private raw(perfMs: number): number {
    return this.advancing ? this.base + (perfMs - this.basePerf) : this.base;
  }

  /** Game API: a negative start time means a free-running lead-in. */
  set(songMs: number, perfMs: number, running: boolean): void {
    this.base = songMs;
    this.basePerf = perfMs;
    this.advancing = running;
    this.mode = songMs < 0 ? "lead-in" : "follow";
    this.holdAtZero = songMs < 0;
  }

  /** Game pause: freeze where we are. The next anchor re-locks. */
  pause(perfMs: number): void {
    if (!this.advancing) return;
    this.base = this.time(perfMs);
    this.basePerf = perfMs;
    this.advancing = false;
  }

  /** Game resume: during the lead-in keep counting; otherwise wait for an anchor. */
  resume(perfMs: number): void {
    if (this.mode === "lead-in" && !this.advancing) {
      this.basePerf = perfMs;
      this.advancing = true;
    }
  }

  /**
   * The player stopped or moved on at the very end of the song: keep counting on
   * our own from where we are, so the last few notes can still be played.
   */
  coast(perfMs: number): void {
    this.base = this.time(perfMs);
    this.basePerf = perfMs;
    this.advancing = true;
    this.mode = "follow";
  }

  /** Feed the latest player position. */
  ingest(a: PlayerAnchor, perfMs: number): IngestResult {
    const measured = a.advancing ? a.positionMs + (perfMs - a.atPerfMs) : a.positionMs;
    if (!a.advancing) {
      // While waiting at 0 in the lead-in, a paused player must not pull us back.
      if (this.mode === "lead-in") return { kind: "stopped" };
      this.base = measured;
      this.basePerf = perfMs;
      this.advancing = false;
      return { kind: "stopped" };
    }
    if (this.mode === "lead-in" || !this.advancing) {
      this.mode = "follow";
      this.holdAtZero = false;
      this.base = measured;
      this.basePerf = perfMs;
      this.advancing = true;
      return { kind: "synced" };
    }
    const error = measured - this.time(perfMs);
    const abs = Math.abs(error);
    if (abs > SYNC.snapMs) {
      this.base = measured;
      this.basePerf = perfMs;
      return { kind: abs > SYNC.jumpMs ? "jump" : "snap", errorMs: error };
    }
    if (abs > SYNC.deadbandMs) this.base += error * SYNC.slew;
    return { kind: "ok", errorMs: error };
  }
}
