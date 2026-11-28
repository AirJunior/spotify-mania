// Music-reactive gameplay environment: a low-resolution canvas behind the
// playfield, driven by a MusicSignal sampled at the game's song time.
//
// Signals, from most to least direct (the kind is shown in diagnostics and Studio):
// - "live": the real audio of a local audio file, decoded once into a compact
//   spectrogram (20 bands, 30 frames/s) before or while the song plays. Bass,
//   spectrum and loudness are measured from the sound itself. Playback is not
//   touched (no Web Audio routing), so timing is unaffected.
// - "analysis": Spotify's audio analysis for the track (loudness envelope,
//   beats, bars, sections, onsets), precomputed by Spotify. No spectrum exists,
//   so "bass" here is beat strength × loudness, and the spectrum style shows a
//   loudness history instead of frequency bars.
// - "chart": the chart's beat grid and events (downbeats, phrases, onsets of
//   generated charts) with note density as loudness. Beat-driven, not audio.
// Spotify's audio stream itself is DRM-protected and never read.
//
// Cost control: one canvas at 35–100 % resolution, at most 24–60 draws per
// second (performance preset), skipped when nothing is visible; a draw that
// gets slow lowers the resolution by itself. Effects never cover the lanes
// more than the "over lanes" setting allows and never draw over HUD elements.

import type { RhythmAnalysis } from "../analysis/rhythm.ts";
import { fft } from "../analysis/dsp.ts";
import type { Chart } from "../core/chart/chart.ts";

export type SignalKind = "live" | "analysis" | "chart";
export const SIGNAL_LABELS: Record<SignalKind, string> = {
  live: "Live audio (your file)",
  analysis: "Spotify's analysis (loudness, beats, sections)",
  chart: "Chart beat grid (not audio)",
};

/** One moment of the music, every value 0..1. Reused between samples (no allocation per frame). */
export interface SignalFrame {
  energy: number;
  bass: number;
  /** Decays from 1 at each beat. */
  beat: number;
  /** Decays from 1 at each bar start. */
  bar: number;
  /** Decays from 1 at strong attacks. */
  accent: number;
  /** Decays slowly from 1 at phrase / section changes. */
  phrase: number;
  /** Frequency bands (live audio only). */
  bands: Float32Array | null;
}

export const emptyFrame = (): SignalFrame => ({ energy: 0, bass: 0, beat: 0, bar: 0, accent: 0, phrase: 0, bands: null });

export interface MusicSignal {
  readonly kind: SignalKind;
  sample(tMs: number, out: SignalFrame): void;
}

// ---------- Event timelines (beats, bars, accents, phrases) ----------

/** Sorted times with a moving cursor; `since(t)` is ms since the latest event ≤ t (Infinity before the first). */
class Timeline {
  private i = 0;
  readonly times: Float64Array;
  constructor(times: Float64Array) {
    this.times = times;
  }
  since(t: number): number {
    const a = this.times;
    if (!a.length) return Infinity;
    if (this.i >= a.length || (this.i > 0 && a[this.i - 1]! > t)) this.i = 0; // seeked back
    while (this.i < a.length && a[this.i]! <= t) this.i++;
    return this.i === 0 ? Infinity : t - a[this.i - 1]!;
  }
}
const timeline = (xs: Iterable<number>) => new Timeline(Float64Array.from([...xs].filter(Number.isFinite).sort((a, b) => a - b)));
const decay = (since: number, ms: number) => (since >= 0 && since < ms ? 1 - since / ms : 0);

interface Rhythm {
  beats: Timeline;
  bars: Timeline;
  accents: Timeline;
  phrases: Timeline;
}
function sampleRhythm(r: Rhythm, t: number, out: SignalFrame): void {
  out.beat = decay(r.beats.since(t), 220);
  out.bar = decay(r.bars.since(t), 420);
  out.accent = decay(r.accents.since(t), 160);
  out.phrase = decay(r.phrases.since(t), 1600);
}

// ---------- Spotify / audio analysis ----------

export function analysisSignal(a: RhythmAnalysis): MusicSignal {
  const bars = (a.downbeats ?? []).map((i) => a.beats[i]!).filter((x) => x !== undefined);
  const strong = a.onsets.filter((o) => o.strength >= 0.35).map((o) => o.t);
  const r: Rhythm = { beats: timeline(a.beats), bars: timeline(bars.length ? bars : a.beats.filter((_, i) => i % 4 === 0)), accents: timeline(strong), phrases: timeline((a.segments ?? []).slice(1).map((s) => s.start)) };
  const { hopMs, values } = a.energy;
  return {
    kind: "analysis",
    sample(t, out) {
      const k = t / hopMs;
      const i = Math.floor(k);
      const f = k - i;
      out.energy = (values[i] ?? 0) * (1 - f) + (values[i + 1] ?? values[i] ?? 0) * f;
      sampleRhythm(r, t, out);
      out.bass = out.beat * (0.35 + 0.65 * out.energy); // no spectrum: beat strength scaled by loudness
      out.bands = null;
    },
  };
}

// ---------- Chart (beat grid and events) ----------

export function chartSignal(chart: Chart): MusicSignal | null {
  const off = chart.timing.offsetMs ?? 0;
  const end = chart.meta.durationMs;
  const pts = (chart.timing.bpm ?? []).filter((p) => Number.isFinite(p.t) && p.bpm > 0).sort((x, y) => x.t - y.t);
  const beats: number[] = [];
  pts.forEach((p, i) => {
    const step = 60000 / p.bpm;
    const stop = pts[i + 1]?.t ?? end;
    for (let t = p.t; t < stop && beats.length < 20000; t += step) beats.push(t + off);
  });
  const ev = chart.events ?? [];
  const at = (type: string) => ev.filter((e) => e.type === type).map((e) => e.t + off);
  const onsets = ev.filter((e) => e.type === "onset" && (typeof e.value !== "number" || e.value >= 0.35)).map((e) => e.t + off);
  const downbeats = at("downbeat");
  if (beats.length < 8 && !onsets.length && chart.notes.length < 8) return null;
  // Loudness stand-in: note density (250 ms bins, ±0.5 s spread).
  const hop = 250;
  const dens = new Float32Array(Math.ceil(end / hop) + 2);
  for (const n of chart.notes) {
    const k = Math.floor((n.t + off) / hop);
    for (let j = Math.max(0, k - 2); j <= k + 2 && j < dens.length; j++) dens[j]! += 1;
  }
  let max = 1;
  for (const v of dens) max = Math.max(max, v);
  const r: Rhythm = {
    beats: timeline(beats.length >= 8 ? beats : chart.notes.map((n) => n.t + off)),
    bars: timeline(downbeats.length ? downbeats : beats.filter((_, i) => i % 4 === 0)),
    accents: timeline(onsets.length ? onsets : chart.notes.filter((n, i, a) => i > 0 && n.t === a[i - 1]!.t).map((n) => n.t + off)), // chords as accents
    phrases: timeline(at("phrase").slice(1)),
  };
  return {
    kind: "chart",
    sample(t, out) {
      out.energy = (dens[Math.max(0, Math.floor(t / hop))] ?? 0) / max;
      sampleRhythm(r, t, out);
      out.bass = out.beat * (0.35 + 0.65 * out.energy);
      out.bands = null;
    },
  };
}

// ---------- Live audio: spectrogram from the decoded file ----------

export const BANDS = 20;
export const SPEC_FPS = 30;

export interface Spectrogram {
  fps: number;
  frames: number;
  /** frames × BANDS, 0..255. */
  data: Uint8Array;
  /** Band centre frequencies (Hz). */
  centers: number[];
}

/**
 * Compact spectrogram of mono PCM: 20 log-spaced bands from 40 Hz to 12 kHz,
 * 30 frames per second, each band normalised to its own loud level (95th
 * percentile) so quiet bands still move. Yields to the event loop regularly.
 */
export async function computeSpectrogram(samples: Float32Array, sampleRate: number, opts: { yieldEvery?: number } = {}): Promise<Spectrogram> {
  const N = 2048;
  const hop = sampleRate / SPEC_FPS;
  const frames = Math.max(1, Math.floor(samples.length / hop));
  const edges: number[] = [];
  for (let b = 0; b <= BANDS; b++) edges.push(40 * Math.pow(12000 / 40, b / BANDS));
  const centers = edges.slice(0, BANDS).map((lo, b) => Math.sqrt(lo * edges[b + 1]!));
  const binOf = (hz: number) => Math.min(N / 2 - 1, Math.max(1, Math.round((hz * N) / sampleRate)));
  const ranges = edges.slice(0, BANDS).map((lo, b) => [binOf(lo), Math.max(binOf(lo) + 1, binOf(edges[b + 1]!))] as const);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const db = new Float32Array(frames * BANDS);
  const yieldEvery = opts.yieldEvery ?? 300;
  for (let f = 0; f < frames; f++) {
    const start = Math.round(f * hop + hop / 2 - N / 2);
    for (let i = 0; i < N; i++) {
      const s = samples[start + i];
      re[i] = s === undefined ? 0 : s * win[i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < BANDS; b++) {
      const [lo, hi] = ranges[b]!;
      let p = 0;
      for (let k = lo; k < hi; k++) p += re[k]! * re[k]! + im[k]! * im[k]!;
      db[f * BANDS + b] = 10 * Math.log10(p / (hi - lo) + 1e-10);
    }
    if (yieldEvery && f % yieldEvery === yieldEvery - 1) await new Promise((r) => setTimeout(r, 0));
  }
  // Per band: map [p95 − 40 dB, p95] to 0..255.
  const data = new Uint8Array(frames * BANDS);
  const col = new Float32Array(frames);
  for (let b = 0; b < BANDS; b++) {
    for (let f = 0; f < frames; f++) col[f] = db[f * BANDS + b]!;
    const sorted = Float32Array.from(col).sort();
    const top = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    for (let f = 0; f < frames; f++) data[f * BANDS + b] = Math.round(255 * Math.min(1, Math.max(0, (col[f]! - (top - 40)) / 40)));
  }
  return { fps: SPEC_FPS, frames, data, centers };
}

/** Live audio signal: bands, bass and loudness from the spectrogram; beats and phrases from the chart when it has them. */
export function liveSignal(spec: Spectrogram, rhythm: MusicSignal | null): MusicSignal {
  const bands = new Float32Array(BANDS);
  const bassBands = Math.max(1, spec.centers.filter((c) => c < 150).length);
  const tmp = emptyFrame();
  let prevBass = 0;
  let accentAt = -Infinity;
  let lastT = -Infinity;
  return {
    kind: "live",
    sample(t, out) {
      const k = t * (spec.fps / 1000);
      const f = Math.min(spec.frames - 1, Math.max(0, Math.floor(k)));
      const g = Math.min(spec.frames - 1, f + 1);
      const w = Math.min(1, Math.max(0, k - f));
      let sum = 0;
      let bass = 0;
      for (let b = 0; b < BANDS; b++) {
        const v = ((spec.data[f * BANDS + b]! * (1 - w) + spec.data[g * BANDS + b]! * w) / 255) * (t < 0 ? 0 : 1);
        bands[b] = v;
        sum += v;
        if (b < bassBands) bass += v;
      }
      bass /= bassBands;
      if (rhythm) rhythm.sample(t, tmp);
      out.beat = tmp.beat;
      out.bar = tmp.bar;
      out.phrase = tmp.phrase;
      // Accents: a sharp rise in bass (a kick or hit), or the chart's own accents.
      if (t < lastT) accentAt = -Infinity;
      if (bass - prevBass > 0.18 && t - accentAt > 120) accentAt = t;
      lastT = t;
      prevBass = bass;
      out.accent = Math.max(tmp.accent, decay(t - accentAt, 160));
      out.energy = sum / BANDS;
      out.bass = bass;
      out.bands = bands;
    },
  };
}

// ---------- Renderer ----------

export type EnvStyle = "off" | "glow" | "spectrum" | "horizon" | "aurora";
export type EnvQuality = "low" | "balanced" | "high";

export interface EnvConfig {
  style: EnvStyle;
  /** Overall strength 0..1. */
  intensity: number;
  /** How much the background swings with loudness 0..1. */
  background: number;
  bass: number;
  rhythm: number;
  particles: number;
  /** How much shows through the lanes 0..1 (notes stay on top regardless). */
  overLanes: number;
  quality: EnvQuality;
  /** No movement, only gentle brightness changes. */
  reduced: boolean;
  /** Fallback colour when there is no album colour. */
  accent: string;
}

const QUALITY: Record<EnvQuality, { scale: number; fps: number }> = { low: { scale: 0.35, fps: 24 }, balanced: { scale: 0.5, fps: 30 }, high: { scale: 1, fps: 60 } };
type Rgb = [number, number, number];

export class EnvironmentRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private cfg: EnvConfig;
  private signal: MusicSignal | null = null;
  private readonly f = emptyFrame();
  /** Smoothed values (so nothing flickers). */
  private sm = { energy: 0, bass: 0, beat: 0, bar: 0, accent: 0, phrase: 0 };
  private bandsSm = new Float32Array(BANDS);
  private history = new Float32Array(90);
  private historyAt = 0;
  private w = 0;
  private h = 0;
  private scale = 0.5;
  private lastDraw = -Infinity;
  private drawMs = 0;
  private colour: Rgb = [255, 180, 61];
  private colour2: Rgb = [255, 79, 163];
  private field = { x: 0, w: 0, top: 0, bottom: 0 };
  private motes: { x: number; y: number; v: number; life: number }[] = [];
  private endAt = -1;
  private phase = 0;
  /** Diagnostics. */
  readonly stats = { draws: 0, slowFrames: 0, scale: 0.5 };

  constructor(host: HTMLElement, cfg: EnvConfig) {
    this.cfg = cfg;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "smania-env";
    this.canvas.setAttribute("aria-hidden", "true");
    host.prepend(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.scale = QUALITY[cfg.quality].scale;
    this.setColour(cfg.accent);
    this.canvas.hidden = cfg.style === "off" || cfg.intensity <= 0;
  }

  get signalKind(): SignalKind | null {
    return this.signal?.kind ?? null;
  }

  setSignal(s: MusicSignal | null): void {
    this.signal = s;
    this.canvas.dataset["signal"] = s?.kind ?? "none";
  }

  setConfig(patch: Partial<EnvConfig>): void {
    const q = patch.quality && patch.quality !== this.cfg.quality;
    this.cfg = { ...this.cfg, ...patch };
    if (q) this.scale = QUALITY[this.cfg.quality].scale;
    if (patch.accent) this.setColour(patch.accent);
    this.canvas.hidden = this.cfg.style === "off" || this.cfg.intensity <= 0;
  }

  /** Album-art colour (any CSS colour); the second colour is a hue-shifted partner. */
  setColour(css: string): void {
    const rgb = parseColour(css);
    if (!rgb) return;
    this.colour = rgb;
    this.colour2 = shiftHue(rgb, 0.12);
  }

  /** Canvas size (CSS px) and the playfield's horizontal span and lane area inside it. */
  layout(w: number, h: number, field: { x: number; w: number; top: number; bottom: number }): void {
    this.w = w;
    this.h = h;
    this.field = field;
    const s = Math.min(this.scale, (globalThis.devicePixelRatio || 1));
    this.canvas.width = Math.max(1, Math.round(w * s));
    this.canvas.height = Math.max(1, Math.round(h * s));
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  /** Song finished: a short, calm fade-out. */
  finish(perf: number): void {
    if (this.endAt < 0) this.endAt = perf;
  }

  restart(): void {
    this.endAt = -1;
    this.motes.length = 0;
    this.history.fill(0);
  }

  /** Samples the signal at song time tMs and draws, at most at the preset's frame rate. */
  draw(tMs: number, perf: number, playing: boolean): void {
    const c = this.cfg;
    const ctx = this.ctx;
    if (!ctx || c.style === "off" || c.intensity <= 0 || !this.w) return;
    const q = QUALITY[c.quality];
    if (perf - this.lastDraw < 1000 / q.fps - 2) return;
    const dt = Math.min(100, perf - this.lastDraw);
    this.lastDraw = perf;
    const t0 = performance.now();

    const f = this.f;
    if (this.signal && playing) this.signal.sample(tMs, f);
    else (f.beat = f.bar = f.accent = f.phrase = 0), (f.energy *= 0.95), (f.bass *= 0.9);
    // Smoothing: fast attack, slower release; reduced motion smooths everything more (no flashes).
    const sm = this.sm;
    const k = c.reduced ? 0.08 : 0.35;
    const follow = (cur: number, target: number, rel: number) => cur + (target - cur) * (target > cur ? k : rel);
    sm.energy = follow(sm.energy, f.energy, 0.06);
    sm.bass = follow(sm.bass, f.bass, c.reduced ? 0.05 : 0.18);
    sm.beat = follow(sm.beat, f.beat, 0.25);
    sm.bar = follow(sm.bar, f.bar, 0.15);
    sm.accent = follow(sm.accent, f.accent, 0.3);
    sm.phrase = follow(sm.phrase, f.phrase, 0.04);
    if (f.bands) for (let b = 0; b < BANDS; b++) this.bandsSm[b] = follow(this.bandsSm[b]!, f.bands[b]!, 0.2);
    if (perf - this.historyAt > 50) {
      this.historyAt = perf;
      this.history.copyWithin(0, 1);
      this.history[this.history.length - 1] = sm.energy;
    }
    const fade = this.endAt < 0 ? 1 : Math.max(0, 1 - (perf - this.endAt) / 1500);
    const I = c.intensity * fade;
    // Rhythm contributes beat/bar/accent; bass contributes the low-end pulse; background scales loudness.
    const pulse = Math.min(1, c.bass * sm.bass + c.rhythm * (0.6 * sm.beat + 0.4 * sm.bar));
    const level = 0.25 + 0.75 * c.background * sm.energy;
    if (!c.reduced) this.phase += (dt / 1000) * (0.4 + 1.2 * sm.energy);

    const s = this.canvas.width / this.w;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.w, this.h);
    if (I > 0.001) {
      ctx.globalCompositeOperation = "lighter";
      switch (c.style) {
        case "glow":
          this.drawGlow(ctx, I, pulse, level);
          break;
        case "spectrum":
          this.drawSpectrum(ctx, I, pulse, level);
          break;
        case "horizon":
          this.drawHorizon(ctx, I, pulse, level);
          break;
        case "aurora":
          this.drawAurora(ctx, I, pulse, level);
          break;
      }
      // Phrase change: one soft sweep rising behind everything (meaningful only with sections/phrases).
      if (sm.phrase > 0.02 && !c.reduced) {
        const y = this.h * (1 - (1 - sm.phrase) * 1.2);
        const g = ctx.createLinearGradient(0, y - this.h * 0.25, 0, y + this.h * 0.25);
        g.addColorStop(0, rgba(this.colour2, 0));
        g.addColorStop(0.5, rgba(this.colour2, 0.16 * I * sm.phrase));
        g.addColorStop(1, rgba(this.colour2, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, y - this.h * 0.25, this.w, this.h * 0.5);
      }
      if (c.particles > 0 && !c.reduced) this.drawMotes(ctx, I, dt);
      // Keep the lanes clear: erase over the playfield down to the "over lanes" share.
      ctx.globalCompositeOperation = "destination-out";
      const { x, w } = this.field;
      if (w > 0) {
        const edge = Math.min(40, w * 0.15);
        const g = ctx.createLinearGradient(x - edge, 0, x + w + edge, 0);
        const keep = 1 - c.overLanes;
        const r = edge / (w + 2 * edge);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(r, `rgba(0,0,0,${keep})`);
        g.addColorStop(1 - r, `rgba(0,0,0,${keep})`);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x - edge, 0, w + edge * 2, this.h);
      }
      ctx.globalCompositeOperation = "source-over";
    }
    this.stats.draws++;
    // Readable state for diagnostics and tests (cheap: a few times per second).
    if (this.stats.draws % 8 === 0) this.canvas.dataset["pulse"] = `${pulse.toFixed(2)} ${sm.energy.toFixed(2)} ${playing ? "playing" : "idle"}`;
    // Self-protection: a slow draw lowers the resolution (down to the low preset).
    const took = performance.now() - t0;
    this.drawMs = this.drawMs * 0.9 + took * 0.1;
    if (this.drawMs > 4 && this.scale > 0.35) {
      this.stats.slowFrames++;
      this.scale = Math.max(0.35, this.scale * 0.75);
      this.drawMs = 0;
      this.layout(this.w, this.h, this.field);
    }
    this.stats.scale = this.scale;
  }

  private drawGlow(ctx: CanvasRenderingContext2D, I: number, pulse: number, level: number): void {
    const { x, w, bottom } = this.field;
    const cx = x + w / 2;
    const r = Math.max(this.w, this.h) * (0.45 + 0.12 * pulse);
    const g = ctx.createRadialGradient(cx, bottom, 0, cx, bottom, r);
    g.addColorStop(0, rgba(this.colour, (0.3 + 0.45 * pulse) * I * level));
    g.addColorStop(0.55, rgba(this.colour2, (0.12 + 0.1 * pulse) * I * level));
    g.addColorStop(1, rgba(this.colour2, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    // Accents: two side washes beside the playfield.
    const a = this.sm.accent * this.cfg.rhythm;
    if (a > 0.02) {
      for (const side of [-1, 1]) {
        const ex = side < 0 ? x : x + w;
        const sg = ctx.createRadialGradient(ex, bottom, 0, ex, bottom, this.w * 0.3);
        sg.addColorStop(0, rgba(this.colour2, 0.22 * a * I));
        sg.addColorStop(1, rgba(this.colour2, 0));
        ctx.fillStyle = sg;
        ctx.fillRect(0, 0, this.w, this.h);
      }
    }
  }

  private drawSpectrum(ctx: CanvasRenderingContext2D, I: number, pulse: number, level: number): void {
    const { x, w } = this.field;
    const live = this.signal?.kind === "live";
    const n = live ? BANDS : 24;
    const base = this.h; // bars rise from the bottom edge of the screen
    const maxLen = this.h * 0.6;
    // Each side spans from the playfield to the screen edge; in a narrow view (no side room) one
    // mirrored set spans the whole width instead (the lane mask still keeps the lanes clear).
    const roomL = x;
    const roomR = this.w - x - w;
    const narrow = Math.min(roomL, roomR) < 60;
    const spans: [number, number, number][] = narrow
      ? [[this.w / 2, 0, -1], [this.w / 2, this.w, 1]]
      : [[x - 4, 0, -1], [x + w + 4, this.w, 1]]; // [start, end, direction]
    for (const [start, end, dir] of spans) {
      const span = Math.abs(end - start);
      const slot = span / n;
      const gap = Math.max(1.5, slot * 0.22);
      const barW = Math.max(1.5, slot - gap);
      for (let i = 0; i < n; i++) {
        // Live: frequency bands, bass nearest the playfield. Otherwise: loudness history (newest nearest).
        const v = live ? this.bandsSm[i]! : this.history[this.history.length - 1 - i] ?? 0; // history: one bar per 50 ms, newest nearest
        const len = maxLen * Math.min(1, v * (0.6 + 0.6 * this.cfg.background) + (i < 3 ? 0.25 * pulse * this.cfg.bass : 0));
        if (len < 1) continue;
        const alpha = (0.22 + 0.4 * v) * I;
        const bx = dir < 0 ? start - (i + 1) * slot + gap / 2 : start + i * slot + gap / 2;
        const g = ctx.createLinearGradient(0, base, 0, base - len);
        g.addColorStop(0, rgba(i < 4 ? this.colour : this.colour2, alpha));
        g.addColorStop(1, rgba(this.colour2, 0));
        ctx.fillStyle = g;
        ctx.fillRect(bx, base - len, barW, len);
      }
    }
    // A low glow keeps the beat present between bars.
    this.drawGlow(ctx, I * 0.45, pulse, level);
  }

  private drawHorizon(ctx: CanvasRenderingContext2D, I: number, pulse: number, level: number): void {
    const { bottom } = this.field;
    const horizon = this.h * 0.58;
    const floor = Math.max(horizon + 40, bottom);
    const cx = this.field.x + this.field.w / 2;
    ctx.lineWidth = 1.5;
    // Horizontal lines travelling toward the viewer, one per beat (static with reduced motion).
    const p = this.cfg.reduced ? 0 : this.phase % 1;
    for (let i = 0; i < 9; i++) {
      const z = (i + p) / 9;
      const y = horizon + (floor - horizon) * z * z;
      ctx.strokeStyle = rgba(this.colour, (0.08 + 0.3 * z) * I * level * (0.6 + 0.4 * pulse));
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.w, y);
      ctx.stroke();
    }
    // Converging rails.
    for (let i = -6; i <= 6; i++) {
      ctx.strokeStyle = rgba(this.colour2, 0.12 * I * level);
      ctx.beginPath();
      ctx.moveTo(cx + i * 18, horizon);
      ctx.lineTo(cx + i * this.w * 0.16, this.h);
      ctx.stroke();
    }
    // Horizon glow brightens on bass and bars.
    const g = ctx.createLinearGradient(0, horizon - 80, 0, horizon + 30);
    g.addColorStop(0, rgba(this.colour2, 0));
    g.addColorStop(0.75, rgba(this.colour, (0.12 + 0.35 * pulse) * I));
    g.addColorStop(1, rgba(this.colour, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, horizon - 80, this.w, 110);
  }

  private drawAurora(ctx: CanvasRenderingContext2D, I: number, pulse: number, level: number): void {
    const t = this.phase;
    for (let i = 0; i < 3; i++) {
      const cx = this.w * (0.2 + 0.3 * i) + Math.sin(t * 0.5 + i * 2.1) * this.w * 0.08;
      const width = this.w * (0.22 + 0.06 * Math.sin(t * 0.7 + i));
      const col = i === 1 ? this.colour : this.colour2;
      const g = ctx.createLinearGradient(cx - width, 0, cx + width, 0);
      const a = (0.06 + 0.16 * level + 0.12 * pulse * (i === 1 ? 1 : 0.5)) * I;
      g.addColorStop(0, rgba(col, 0));
      g.addColorStop(0.5, rgba(col, a));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(cx - width, 0, width * 2, this.h);
    }
    // Fade the bands toward the top so they read as light from below.
    ctx.globalCompositeOperation = "destination-out";
    const v = ctx.createLinearGradient(0, 0, 0, this.h);
    v.addColorStop(0, "rgba(0,0,0,0.85)");
    v.addColorStop(0.7, "rgba(0,0,0,0)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = "lighter";
  }

  private drawMotes(ctx: CanvasRenderingContext2D, I: number, dt: number): void {
    const c = this.cfg;
    const max = Math.round(40 * c.particles);
    // New motes on accents (none in silence), rising slowly outside the playfield.
    if (this.sm.accent > 0.6 && this.motes.length < max && Math.random() < 0.5) {
      const { x, w } = this.field;
      const left = Math.random() < 0.5;
      const span = left ? x : this.w - x - w;
      if (span > 20) this.motes.push({ x: left ? Math.random() * span : x + w + Math.random() * span, y: this.h * (0.75 + Math.random() * 0.25), v: 20 + Math.random() * 40, life: 1 });
    }
    ctx.fillStyle = rgba(this.colour, 1);
    for (let i = this.motes.length - 1; i >= 0; i--) {
      const m = this.motes[i]!;
      m.y -= (m.v * dt) / 1000;
      m.life -= dt / 3000;
      if (m.life <= 0) {
        this.motes.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = 0.5 * m.life * I * c.particles;
      ctx.fillRect(m.x, m.y, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    this.canvas.remove();
  }
}

// ---------- Colour helpers ----------

/** Any CSS colour → RGB (null when it can't be read). Hex and rgb() are parsed directly. */
export function parseColour(css: string): Rgb | null {
  const s = css.trim();
  let m = /^#([0-9a-f]{6}|[0-9a-f]{3})/i.exec(s);
  if (m) {
    const h = m[1]!.length === 3 ? [...m[1]!].map((x) => x + x).join("") : m[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

const rgba = (c: Rgb, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

function shiftHue([r, g, b]: Rgb, turn: number): Rgb {
  // Rotate around the grey axis (cheap hue shift).
  const a = turn * 2 * Math.PI;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const k = (1 - cos) / 3;
  const s = Math.sqrt(1 / 3) * sin;
  const m = [cos + k, k - s, k + s, k + s, cos + k, k - s, k - s, k + s, cos + k];
  const clamp = (v: number) => Math.round(Math.min(255, Math.max(0, v)));
  return [clamp(r * m[0]! + g * m[1]! + b * m[2]!), clamp(r * m[3]! + g * m[4]! + b * m[5]!), clamp(r * m[6]! + g * m[7]! + b * m[8]!)];
}
