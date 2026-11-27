// Song clocks. All times are ms; `perfMs` is the performance.now() domain.
// Phase 2 only has a simulated clock; Phase 5/6 add a Spotify-driven one.

export interface SongClock {
  readonly running: boolean;
  /** Song ms per real ms (1 = normal speed). */
  readonly rate: number;
  /** Song position at the given performance.now() time. */
  time(perfMs: number): number;
  set(songMs: number, perfMs: number, running: boolean): void;
  pause(perfMs: number): void;
  resume(perfMs: number): void;
}

export class SimulatedClock implements SongClock {
  running = false;
  rate = 1;
  private anchorSong = 0;
  private anchorPerf = 0;

  time(perfMs: number): number {
    return this.running ? this.anchorSong + (perfMs - this.anchorPerf) * this.rate : this.anchorSong;
  }

  set(songMs: number, perfMs: number, running: boolean): void {
    this.anchorSong = songMs;
    this.anchorPerf = perfMs;
    this.running = running;
  }

  pause(perfMs: number): void {
    if (!this.running) return;
    this.anchorSong = this.time(perfMs);
    this.running = false;
  }

  resume(perfMs: number): void {
    if (this.running) return;
    this.anchorPerf = perfMs;
    this.running = true;
  }
}
