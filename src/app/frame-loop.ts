// Single requestAnimationFrame loop. start()/stop() are idempotent, so there
// is never more than one loop running.

export class FrameLoop {
  private raf = 0;
  private readonly frame: (now: number) => void;

  constructor(onFrame: (now: number) => void) {
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick);
      onFrame(now);
    };
    this.frame = tick;
  }

  get running(): boolean {
    return this.raf !== 0;
  }

  start(): void {
    if (this.raf === 0) this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    if (this.raf !== 0) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
