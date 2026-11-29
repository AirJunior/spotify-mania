// Canvas playfield renderer. Reads game state; never mutates it.
// Everything expensive (note sprites with glow, gradients, fonts) is built in
// layout(), which only runs on resize or config change. draw() makes no
// per-frame allocations: effects use fixed-size typed arrays.

import { LANE_COUNT, type Lane } from "../core/chart/chart.ts";
import type { Game } from "../core/gameplay/game.ts";
import { NoteState, type NotePart } from "../core/gameplay/session.ts";
import { JUDGEMENTS, type Judgement } from "../core/judgement/judgement.ts";
import type { EffectsLevel } from "../settings/settings.ts";
import { DEFAULT_SKIN, getSkin, type NoteGeom, type Skin } from "./skins/index.ts";
import { buildSkin } from "./skins/custom.ts";
import { onSkinAsset, skinImage } from "../skins/assets.ts";
import type { SkinDef } from "../skins/def.ts";
import { GREY, easeOut, hexAlpha } from "./skins/skin.ts";

export interface PlayfieldConfig {
  /** Width of one lane in CSS px (the playfield shrinks to fit if needed). */
  laneWidth: number;
  /** Playfield height as a fraction of the canvas height. */
  heightRatio: number;
  /** Scroll speed in playfield heights per second. */
  scrollSpeed: number;
  /** Judgement line distance from the playfield bottom, as a fraction of its height. */
  judgeLineOffset: number;
  /** Gap between lanes (px). */
  laneGap: number;
  /** Judgement text and hit-effect colours. */
  judgementColors: Readonly<Record<Judgement, string>>;
  /** The hit line. */
  judgeLineColor: string;
  /** Font stack and weight for judgement / combo text. */
  fontPlay: string;
  playWeight: number;
  laneColors: readonly string[];
  keyLabels: readonly string[];
  effects: EffectsLevel;
  laneBackgrounds: boolean;
  showOffset: boolean;
  /** UI accent (progress bar, judgement-line glow). */
  accent: string;
  /** Display-lag compensation (ms): positive draws notes that much ahead. */
  visualOffsetMs: number;
  /** Note thickness multiplier. */
  noteScale: number;
  /** Opacity of the playfield background and lanes, 0–1. */
  laneOpacity: number;
  holdStyle: "solid" | "outline" | "striped";
  /** Note skin id (see render/skins). Visual only. */
  skin: string;
  /** A skin made in the Skin Studio (overrides `skin` when set). */
  skinDef?: SkinDef | null;
  /** Glow strength 0–1 (0 = none). */
  glow: number;
  hitEffects: boolean;
  particles: boolean;
  showJudgement: boolean;
  showCombo: boolean;
  /** Judgement / combo text size multiplier. */
  judgementScale: number;
  /** Judgement / combo text height (fraction of the playfield, 0 = top). */
  judgementY: number;
  comboY: number;
  /** -1 beside the left edge … 0 centred … 1 beside the right edge. */
  judgementX: number;
  comboX: number;
  /** Pulse the judgement line on the chart's beat (when BPM is known). */
  beatPulse: boolean;
  /** Hidden / Sudden mods: mask notes near the line or near the top. */
  fade?: "hidden" | "sudden" | null;
}

/** Symmetric two-tone palette: outer lanes amber, inner lanes magenta. */
export const DEFAULT_PLAYFIELD: Readonly<PlayfieldConfig> = Object.freeze({
  laneWidth: 92,
  heightRatio: 1,
  scrollSpeed: 1.3,
  judgeLineOffset: 0.14,
  laneGap: 0,
  judgementColors: { perfect: "#fff1c9", great: "#7dffb2", good: "#7ec8ff", miss: "#ff5c7a" },
  judgeLineColor: "rgba(255,244,222,0.95)",
  fontPlay: "\"Baloo 2\", sans-serif",
  playWeight: 800,
  laneColors: Object.freeze(["#ffb43d", "#ff4fa3", "#ff4fa3", "#ffb43d"]),
  keyLabels: Object.freeze(["D", "F", "J", "K"]),
  effects: "full",
  laneBackgrounds: true,
  accent: "#ffb43d",
  visualOffsetMs: 0,
  noteScale: 1,
  laneOpacity: 0.92,
  holdStyle: "solid",
  skin: DEFAULT_SKIN,
  glow: 0.6,
  hitEffects: true,
  particles: true,
  showJudgement: true,
  showCombo: true,
  judgementScale: 1,
  judgementY: 0.47,
  comboY: 0.34,
  judgementX: 0,
  comboX: 0,
  beatPulse: true,
  showOffset: true,
});

export const JUDGEMENT_COLORS: Readonly<Record<Judgement, string>> = Object.freeze({
  perfect: "#fff1c9",
  great: "#7dffb2",
  good: "#7ec8ff",
  miss: "#ff5c7a",
});
const JUDGEMENT_LABELS: Record<Judgement, string> = { perfect: "PERFECT", great: "GREAT", good: "GOOD", miss: "MISS" };

const FLASH_MS = 140;
const MISS_MS = 260;
const TEXT_MS = 520;
const COMBO_PULSE_MS = 130;
const MAX_PARTICLES = 128;
const SPARK_INTERVAL_MS = 55;
const MAX_HEADS = 256;
/** Distance from the playfield edge to the centre of side-placed text (px). */
export const SIDE_TEXT_GAP = 110;
/** Extra canvas width on each side so side-placed text fits. */
export const SIDE_TEXT_ROOM = 230;

/** A ghost run prepared for drawing: one entry per judged object, in time order. */
export interface GhostMarks {
  /** When the ghost judged it (chart ms, same clock as the notes). */
  times: Float64Array;
  /** Target time of the note part (where a miss is marked). */
  targets: Float64Array;
  /** Lane as played now (lane mods applied). */
  lanes: Uint8Array;
  /** Index into JUDGEMENTS. */
  judgements: Uint8Array;
  style: "marks" | "receptor" | "none";
  opacity: number;
}

/** Per-frame state from runtime mods (see core/mods/runtime.ts). Defaults change nothing. */
export interface RuntimeView {
  /** Scroll speed multiplier (judging is unaffected). */
  speed: number;
  /** Fade/Stealth: notes are gone by this fraction of the way down (null = off). */
  hidden: number | null;
  /** Sudden: this fraction at the top is hidden (null = off). */
  sudden: number | null;
  /** Flash: beat pulse strength 0–1, and whether flashes are kept soft. */
  flash: number;
  softFlash: boolean;
  /** Announcement over the playfield (lane switch, upcoming Chaos change). */
  banner: { text: string; alpha: number } | null;
}
export const NEUTRAL_RUNTIME: Readonly<RuntimeView> = Object.freeze({ speed: 1, hidden: null, sudden: null, flash: 0, softFlash: true, banner: null });

export class PlayfieldRenderer {
  /** Set by the game every frame when runtime mods are on. */
  runtime: RuntimeView = { ...NEUTRAL_RUNTIME };
  config: PlayfieldConfig;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly observer: ResizeObserver;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  // Layout.
  private x = 0;
  private y = 0;
  private w = 0;
  private h = 0;
  private laneW = 0;
  /** Lane width plus gap: lane i starts at x + i * stride. */
  private stride = 0;
  private judgeY = 0;
  private noteH = 0;
  private pad = 0;
  private font = "sans-serif";
  /** Rounded display face for combo, judgements and countdown. */
  private display = "sans-serif";
  private skin: Skin = getSkin(DEFAULT_SKIN);
  private noteSprites: HTMLCanvasElement[] = [];
  private greySprites: HTMLCanvasElement[] = [];
  private recIdle: HTMLCanvasElement[] = [];
  private recDown: HTMLCanvasElement[] = [];
  /** Receptor geometry per lane (screen space), handed to the skin's live effects. */
  private geoms: NoteGeom[] = [];
  private readonly impactTail = new Uint8Array(LANE_COUNT);
  /** Hit strength by judgement (perfect 1 … good 0.45): sizes effects. */
  private readonly impactPow = new Float32Array(LANE_COUNT);
  // Receptor press/release animation.
  private readonly pressAt = new Float64Array(LANE_COUNT).fill(-Infinity);
  private readonly releaseAt = new Float64Array(LANE_COUNT).fill(-Infinity);
  private readonly prevDown = new Uint8Array(LANE_COUNT);
  private readonly reduced: boolean;
  private introAt = -1;
  private finishedAt = -1;
  private milestoneAt = -Infinity;
  // Beat pulse (chart BPM) and song intensity (upcoming note density).
  private beatT: number[] = [];
  private beatMs: number[] = [];
  private densitySession: unknown = null;
  private densityTimes: Float64Array = new Float64Array(0);
  private densLo = 0;
  private densHi = 0;
  private intensity = 0;
  private ambient: CanvasGradient | null = null;
  private beam: CanvasGradient | null = null;
  // Visible note heads, drawn after bodies and chord links (fixed buffers).
  private readonly headX = new Float32Array(MAX_HEADS);
  private readonly headY = new Float32Array(MAX_HEADS);
  private readonly headT = new Float64Array(MAX_HEADS);
  private readonly headLane = new Uint8Array(MAX_HEADS);
  private readonly headDropped = new Uint8Array(MAX_HEADS);
  private spritePad = 0;
  private pressGradients: CanvasGradient[] = [];
  private laneBg: CanvasGradient[] = [];
  private lineGlow: CanvasGradient | null = null;
  private missGradient: CanvasGradient | null = null;
  private bodyIdle: string[] = [];
  private bodyHeld: string[] = [];
  private edgeHeld: string[] = [];
  // Effects state (fixed-size).
  private readonly flashAt = new Float64Array(LANE_COUNT).fill(-Infinity);
  private readonly impactAt = new Float64Array(LANE_COUNT).fill(-Infinity);
  private readonly impactJ: (Judgement | null)[] = [null, null, null, null];
  private readonly missAt = new Float64Array(LANE_COUNT).fill(-Infinity);
  private readonly sparkAt = new Float64Array(LANE_COUNT).fill(-Infinity);
  private lastJudgement: Judgement | null = null;
  private lastJudgementAt = -Infinity;
  private lastDelta = 0;
  private lastPart: NotePart = "tap";
  private lastCombo = 0;
  private comboText = "";
  private comboChangedAt = -Infinity;
  private comboBreakAt = -Infinity;
  private brokenComboText = "";
  private lastDrawAt = -1;
  // Particles: struct-of-arrays pool.
  private readonly pX = new Float32Array(MAX_PARTICLES);
  private readonly pY = new Float32Array(MAX_PARTICLES);
  private readonly pVX = new Float32Array(MAX_PARTICLES);
  private readonly pVY = new Float32Array(MAX_PARTICLES);
  private readonly pLife = new Float32Array(MAX_PARTICLES);
  private readonly pMax = new Float32Array(MAX_PARTICLES);
  private readonly pLane = new Uint8Array(MAX_PARTICLES);
  private pNext = 0;
  private seed = 1;
  private readonly renderStart = new Int32Array(LANE_COUNT);
  private onResize: (() => void) | null = null;

  constructor(container: HTMLElement, config: PlayfieldConfig = DEFAULT_PLAYFIELD) {
    this.config = config;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "smania-canvas";
    container.append(this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available.");
    this.ctx = ctx;
    this.reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.font = getComputedStyle(container).fontFamily || this.font;
    this.display = `"Baloo 2", ${this.font}`;
    this.observer = new ResizeObserver(() => {
      this.resize(container);
      this.onResize?.();
    });
    this.observer.observe(container);
    this.resize(container);
  }

  setResizeHandler(fn: (() => void) | null): void {
    this.onResize = fn;
  }

  /** A resume countdown run by the caller (Spotify-synced runs stay paused until it ends). */
  private resumeAt = 0;
  setResumeCountdown(untilPerf: number | null): void {
    this.resumeAt = untilPerf ?? 0;
  }

  private fadeCanvas: HTMLCanvasElement | null = null;
  /** Offscreen note layer for Hidden / Sudden, sized like the main canvas. */
  private fadeLayer(): CanvasRenderingContext2D | null {
    const cv = (this.fadeCanvas ??= document.createElement("canvas"));
    if (cv.width !== this.canvas.width || cv.height !== this.canvas.height) {
      cv.width = this.canvas.width;
      cv.height = this.canvas.height;
    }
    return cv.getContext("2d");
  }

  private ghost: GhostMarks | null = null;
  private ghostCursor = 0;
  private ghostLastT = -Infinity;
  /** The recorded run to draw beside the live one (null = none). Data is prepared by the caller (played lanes, chart times). */
  setGhost(g: GhostMarks | null): void {
    this.ghost = g;
    this.ghostCursor = 0;
    this.ghostLastT = -Infinity;
  }

  setConfig(patch: Partial<PlayfieldConfig>): void {
    this.config = { ...this.config, ...patch };
    this.layout();
  }

  /**
   * Beat grid for the judgement-line pulse: BPM change points (song ms, as in
   * the chart) shifted by the chart offset, like the notes. Empty = no pulse.
   */
  setBeats(points: readonly { t: number; bpm: number }[], offsetMs = 0): void {
    const ok = points.filter((p) => Number.isFinite(p.t) && p.bpm > 0).sort((a, b) => a.t - b.t);
    this.beatT = ok.map((p) => p.t + offsetMs);
    this.beatMs = ok.map((p) => 60000 / p.bpm);
  }

  /** 1 on the beat, decaying to 0 over ~140 ms. */
  private beatPulse(t: number): number {
    let i = this.beatT.length - 1;
    if (i < 0) return 0;
    while (i > 0 && this.beatT[i]! > t) i--;
    const since = t - this.beatT[i]!;
    if (since < 0) return 0;
    return Math.max(0, 1 - (since % this.beatMs[i]!) / 140);
  }

  /** Upcoming note density (0..1), smoothed: drives the ambient glow. */
  private updateIntensity(s: Game["session"], t: number, dt: number): void {
    if (this.densitySession !== s) {
      this.densitySession = s;
      this.densityTimes = Float64Array.from(s.time).sort();
      this.densLo = this.densHi = 0;
    }
    const a = this.densityTimes;
    if (this.densLo > 0 && a[this.densLo - 1]! > t) this.densLo = this.densHi = 0; // time went back
    while (this.densLo < a.length && a[this.densLo]! < t) this.densLo++;
    if (this.densHi < this.densLo) this.densHi = this.densLo;
    while (this.densHi < a.length && a[this.densHi]! < t + 2000) this.densHi++;
    const target = Math.min(1, (this.densHi - this.densLo) / 16); // 8 notes/s = full
    this.intensity += (target - this.intensity) * Math.min(1, dt / 500);
  }

  /** Reset per-run render state (new session). */
  reset(): void {
    this.introAt = -1;
    this.finishedAt = -1;
    this.milestoneAt = -Infinity;
    this.prevDown.fill(0);
    this.intensity = 0;
    this.renderStart.fill(0);
    this.flashAt.fill(-Infinity);
    this.impactAt.fill(-Infinity);
    this.missAt.fill(-Infinity);
    this.pLife.fill(0);
    this.lastJudgement = null;
    this.lastJudgementAt = -Infinity;
    this.lastCombo = 0;
    this.comboBreakAt = -Infinity;
  }

  onJudgement(lane: Lane, j: Judgement, part: NotePart, delta: number, perf: number): void {
    if (j === "miss") {
      this.missAt[lane] = perf;
    } else {
      this.flashAt[lane] = perf;
      this.impactAt[lane] = perf;
      this.impactJ[lane] = j;
      this.impactTail[lane] = part === "tail" ? 1 : 0;
      const pow = j === "perfect" ? 1 : j === "great" ? 0.7 : 0.45;
      this.impactPow[lane] = pow;
      // Particle count and speed follow the judgement (a Good barely sparks).
      if (this.config.effects === "full" && this.config.particles && this.skin.particles !== "none") {
        this.spawn(lane, Math.round((part === "tail" ? 10 : 8) * pow), (part === "tail" ? 1.3 : 1) * (0.6 + 0.4 * pow));
      }
    }
    this.lastJudgement = j;
    this.lastJudgementAt = perf;
    this.lastDelta = delta;
    this.lastPart = part;
  }

  /** Read-only facts for diagnostics. */
  info(): { cssW: number; cssH: number; dpr: number; effects: EffectsLevel } {
    return { cssW: this.cssW, cssH: this.cssH, dpr: this.dpr, effects: this.config.effects };
  }

  /** Redraws note sprites when a skin image finishes loading. */
  private unsubAssets = onSkinAsset(() => this.config.skinDef && this.layout());

  dispose(): void {
    this.unsubAssets();
    this.observer.disconnect();
    this.canvas.remove();
  }

  private resize(container: HTMLElement): void {
    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (rect.width === this.cssW && rect.height === this.cssH && dpr === this.dpr) return;
    this.cssW = rect.width;
    this.cssH = rect.height;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.canvas.style.width = `${rect.width}px`;
    this.canvas.style.height = `${rect.height}px`;
    this.layout();
  }

  private layout(): void {
    const c = this.config;
    const ctx = this.ctx;
    const gap = Math.max(0, c.laneGap || 0);
    this.w = Math.max(120, Math.min(c.laneWidth * LANE_COUNT + gap * (LANE_COUNT - 1), this.cssW - 8));
    this.laneW = (this.w - gap * (LANE_COUNT - 1)) / LANE_COUNT;
    this.stride = this.laneW + gap;
    this.h = Math.max(200, this.cssH * Math.min(1, Math.max(0.4, c.heightRatio)));
    this.x = Math.round((this.cssW - this.w) / 2);
    this.y = Math.round(this.cssH - this.h); // anchored to the bottom
    this.judgeY = Math.round(this.y + this.h * (1 - c.judgeLineOffset));
    this.pad = Math.max(3, Math.round(this.laneW * 0.06));
    const sk = (this.skin = c.skinDef ? buildSkin(c.skinDef, skinImage) : getSkin(c.skin));
    const nw = this.laneW - this.pad * 2;
    this.noteH = Math.round(Math.max(6, Math.min(sk.maxH * Math.max(1, c.noteScale), nw, nw * sk.aspect * c.noteScale)));

    // Notes and receptors are drawn once by the skin into sprites (glow baked in).
    const glowAmt = c.effects !== "off" ? c.glow * sk.glow : 0;
    this.spritePad = Math.ceil(4 + (glowAmt > 0 ? 12 * glowAmt : 0));
    const sp = this.spritePad;
    const local = (lane: number, color: string): NoteGeom => ({ lane, cx: sp + nw / 2, cy: sp + this.noteH / 2, w: nw, h: this.noteH, color });
    const sprite = (glowColor: string | null, draw: (g: CanvasRenderingContext2D) => void) => this.makeSprite(nw, glowColor ? glowAmt : 0, glowColor, draw);
    const lit = glowAmt > 0;
    this.noteSprites = c.laneColors.map((col, l) => sprite(lit ? col : null, (g) => sk.note(g, local(l, col))));
    this.greySprites = c.laneColors.map((_, l) => sprite(null, (g) => sk.note(g, local(l, GREY))));
    this.recIdle = c.laneColors.map((col, l) => sprite(null, (g) => sk.receptor(g, local(l, col), false)));
    this.recDown = c.laneColors.map((col, l) => sprite(lit ? col : null, (g) => sk.receptor(g, local(l, col), true)));
    this.geoms = c.laneColors.map((col, l) => ({ lane: l, cx: this.x + l * this.stride + this.laneW / 2, cy: this.judgeY, w: nw, h: this.noteH, color: col }));

    this.pressGradients = c.laneColors.map((col) => {
      const g = ctx.createLinearGradient(0, this.judgeY, 0, this.judgeY - this.h * 0.55);
      g.addColorStop(0, hexAlpha(col, Math.round(26 * sk.laneFlash) / 100));
      g.addColorStop(1, hexAlpha(col, 0));
      return g;
    });
    this.laneBg = c.laneColors.map((col) => {
      const g = ctx.createLinearGradient(0, this.judgeY, 0, this.y);
      g.addColorStop(0, hexAlpha(col, 0.045));
      g.addColorStop(1, hexAlpha(col, 0));
      return g;
    });
    const lg = ctx.createLinearGradient(0, this.judgeY - 14, 0, this.judgeY + 14);
    lg.addColorStop(0, hexAlpha(c.accent, 0));
    lg.addColorStop(0.5, hexAlpha(c.accent, Math.round(0.27 * c.glow * 1000) / 1000));
    lg.addColorStop(1, hexAlpha(c.accent, 0));
    this.lineGlow = lg;
    const mg = ctx.createLinearGradient(0, this.judgeY, 0, this.judgeY - this.h * 0.09);
    mg.addColorStop(0, `rgba(255,70,100,${Math.round(28 * sk.missWash) / 100})`);
    mg.addColorStop(1, "rgba(255,70,100,0)");
    this.missGradient = mg;
    const am = ctx.createLinearGradient(0, this.y + this.h, 0, this.y + this.h * 0.35);
    am.addColorStop(0, hexAlpha(c.laneColors[1] ?? c.accent, 0.2));
    am.addColorStop(1, hexAlpha(c.laneColors[1] ?? c.accent, 0));
    this.ambient = am;
    const bm = ctx.createLinearGradient(0, this.judgeY, 0, this.judgeY - this.h * 0.28);
    bm.addColorStop(0, "rgba(255,248,230,0.55)");
    bm.addColorStop(1, "rgba(255,248,230,0)");
    this.beam = bm;
    this.bodyIdle = c.laneColors.map((col) => hexAlpha(col, 0.26));
    this.bodyHeld = c.laneColors.map((col) => hexAlpha(col, 0.5));
    this.edgeHeld = c.laneColors.map((col) => hexAlpha(col, 0.9));
  }

  /** Pre-renders a note-sized skin drawing (with optional glow) at device resolution. */
  private makeSprite(nw: number, glow: number, glowColor: string | null, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
    const p = this.spritePad;
    const s = document.createElement("canvas");
    s.width = Math.ceil((nw + p * 2) * this.dpr);
    s.height = Math.ceil((this.noteH + p * 2) * this.dpr);
    const g = s.getContext("2d")!;
    g.scale(this.dpr, this.dpr);
    if (glowColor && glow > 0) {
      g.shadowColor = hexAlpha(glowColor, 0.55);
      g.shadowBlur = 15 * glow;
    }
    draw(g);
    return s;
  }

  private rand(): number {
    // xorshift: deterministic, allocation-free.
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0 || 1;
    return this.seed / 4294967296;
  }

  private spawn(lane: number, count: number, power: number): void {
    const cx = this.x + lane * this.stride + this.laneW / 2;
    for (let n = 0; n < count; n++) {
      const i = this.pNext;
      this.pNext = (i + 1) % MAX_PARTICLES;
      this.pX[i] = cx + (this.rand() - 0.5) * (this.laneW - this.pad * 2);
      this.pY[i] = this.judgeY;
      this.pVX[i] = (this.rand() - 0.5) * 0.12 * power;
      this.pVY[i] = -(0.12 + this.rand() * 0.22) * power;
      this.pMax[i] = this.pLife[i] = 260 + this.rand() * 220;
      this.pLane[i] = lane;
    }
  }

  draw(game: Game, perf: number): void {
    const { x, y, w, h, laneW, judgeY, noteH, pad, config: c } = this;
    const main = this.ctx;
    let ctx = main;
    const s = game.session;
    const t = game.songTime(perf) + c.visualOffsetMs;
    const dt = this.lastDrawAt < 0 ? 16 : Math.min(50, Math.max(0, perf - this.lastDrawAt));
    this.lastDrawAt = perf;
    const fx = c.effects;
    const motion = fx === "full" && !this.reduced; // Reduced keeps flashes, drops motion
    if (this.introAt < 0 && (game.phase === "countdown" || game.phase === "playing")) this.introAt = perf;
    if (game.phase === "finished" && this.finishedAt < 0) this.finishedAt = perf;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // Base, ambient intensity glow, lane backgrounds, press glow and hit flash.
    ctx.globalAlpha = c.laneOpacity;
    ctx.fillStyle = "#0b0918";
    if (c.laneGap) for (let lane = 0; lane < LANE_COUNT; lane++) ctx.fillRect(x + lane * this.stride, y, laneW, h);
    else ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
    if (fx !== "off") {
      this.updateIntensity(s, t, dt);
      if (this.intensity > 0.02 && this.ambient) {
        ctx.globalAlpha = this.intensity * (fx === "full" ? 1 : 0.5);
        ctx.fillStyle = this.ambient;
        ctx.fillRect(x, y + h * 0.35, w, h * 0.65);
        ctx.globalAlpha = 1;
      }
    }
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      const lx = x + lane * this.stride;
      if (c.laneBackgrounds) {
        ctx.fillStyle = this.laneBg[lane]!;
        ctx.fillRect(lx, y, laneW, judgeY - y);
      }
      const flash = fx === "off" ? 1 : 1 - (perf - this.flashAt[lane]!) / FLASH_MS;
      if (game.laneDown[lane] || (fx !== "off" && c.hitEffects && flash > 0)) {
        ctx.globalAlpha = game.laneDown[lane] ? 1 : flash * (0.45 + 0.55 * this.impactPow[lane]!);
        ctx.fillStyle = this.pressGradients[lane]!;
        ctx.fillRect(lx, y, laneW, judgeY - y);
        ctx.globalAlpha = 1;
      }
      const miss = 1 - (perf - this.missAt[lane]!) / MISS_MS;
      if (miss > 0) {
        ctx.globalAlpha = miss * 0.9;
        ctx.fillStyle = this.missGradient!;
        ctx.fillRect(lx, judgeY - h * 0.09, laneW, h * 0.09);
        ctx.globalAlpha = 1;
      }
    }
    // Lane separators and outer frame.
    ctx.fillStyle = "rgba(255,255,255,0.055)";
    if (!c.laneGap) for (let lane = 1; lane < LANE_COUNT; lane++) ctx.fillRect(Math.round(x + lane * laneW), y, 1, h);
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(x - 1, y, 1, h);
    ctx.fillRect(x + w, y, 1, h);

    const rt = this.runtime;
    // Flash: the lanes pulse on the beat (soft: capped and gentle).
    if (rt.flash > 0 && game.phase === "playing" && fx !== "off") {
      const p = this.beatPulse(t);
      if (p > 0) {
        ctx.globalAlpha = p * rt.flash * (rt.softFlash || this.reduced ? 0.08 : 0.24);
        ctx.fillStyle = c.accent;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
      }
    }

    // Notes, clipped to the playfield.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const pxPerMs = (h * c.scrollSpeed * rt.speed) / 1000;
    const aheadMs = (judgeY - y) / pxPerMs + 60;
    const behindMs = (y + h - judgeY) / pxPerMs + 60;
    const nw = laneW - pad * 2;
    const sp = this.spritePad;
    const spriteW = nw + sp * 2;
    const spriteH = noteH + sp * 2;
    const sk = this.skin;
    const bodyW = Math.max(3, Math.round(nw * sk.hold.width));
    let heads = 0;
    // Hidden / Sudden: notes go to a layer that is masked, then composited (through the clip above).
    const hiddenAt = rt.hidden ?? (c.fade === "hidden" ? 0.55 : null);
    const suddenAt = rt.sudden ?? (c.fade === "sudden" ? 0.4 : null);
    const layer = hiddenAt !== null || suddenAt !== null ? this.fadeLayer() : null;
    if (layer) {
      ctx = layer;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.cssW, this.cssH);
    }
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      const list = s.laneNotes[lane]!;
      const cx = x + lane * this.stride + laneW / 2;
      const bx = cx - bodyW / 2;
      let k = this.renderStart[lane]!;
      while (k < list.length) {
        const i = list[k]!;
        const st = s.state[i];
        if ((st === NoteState.Done || st === NoteState.Dropped) && s.endTime[i]! < t - behindMs) k++;
        else break;
      }
      this.renderStart[lane] = k;
      for (; k < list.length; k++) {
        const i = list[k]!;
        const start = s.time[i]!;
        if (start - t > aheadMs) break;
        const st = s.state[i];
        if (st === NoteState.Done) continue;
        let headY = judgeY - (start - t) * pxPerMs;
        const dropped = st === NoteState.Dropped;
        if (s.isHold[i]) {
          const tailY = judgeY - (s.endTime[i]! - t) * pxPerMs;
          const holding = st === NoteState.Holding;
          if (holding) headY = judgeY;
          const len = Math.max(0, headY - tailY);
          ctx.fillStyle = dropped ? "rgba(110,116,130,0.16)" : (holding ? this.bodyHeld : this.bodyIdle)[lane]!;
          if (c.holdStyle === "outline") {
            ctx.globalAlpha = 0.25;
            ctx.fillRect(bx, tailY, bodyW, len);
            ctx.globalAlpha = 1;
          } else if (c.holdStyle === "striped") {
            for (let yy = headY - 4; yy > tailY; yy -= 12) ctx.fillRect(bx, Math.max(tailY, yy - 6), bodyW, Math.min(6, yy - tailY));
          } else if (sk.hold.round) {
            ctx.beginPath();
            ctx.roundRect(bx, tailY - bodyW / 2, bodyW, len + bodyW / 2, bodyW / 2);
            ctx.fill();
          } else ctx.fillRect(bx, tailY, bodyW, len);
          // Body edges: crisp 1px rails, brighter while held.
          if (sk.hold.rails) {
            ctx.fillStyle = dropped ? "rgba(110,116,130,0.3)" : holding ? this.edgeHeld[lane]! : this.bodyHeld[lane]!;
            ctx.fillRect(bx, tailY, 1, len);
            ctx.fillRect(bx + bodyW - 1, tailY, 1, len);
          }
          // Tail cap: skin-specific, visually distinct from the head.
          ctx.save();
          ctx.globalAlpha = dropped ? 0.5 : holding ? 1 : 0.85;
          sk.holdCap(ctx, cx, tailY, bodyW, dropped ? GREY : c.laneColors[lane]!);
          ctx.restore();
          if (holding && fx === "full" && c.particles && sk.particles !== "none" && perf - this.sparkAt[lane]! > SPARK_INTERVAL_MS) {
            this.sparkAt[lane] = perf;
            this.spawn(lane, 1, 0.6);
          }
          if (dropped && headY > judgeY + noteH) continue;
        }
        if (heads < MAX_HEADS) {
          this.headX[heads] = cx;
          this.headY[heads] = headY;
          this.headT[heads] = start;
          this.headLane[heads] = lane;
          this.headDropped[heads] = dropped ? 1 : 0;
          heads++;
        }
      }
    }
    // Ghost: where the recorded run pressed (thin bars in its judgement colour, scrolling with the notes),
    // or a ring at the receptor when it hit. Under the note heads, so notes always win.
    const gh = this.ghost;
    if (gh && gh.style !== "none" && gh.times.length) {
      if (t < this.ghostLastT) this.ghostCursor = 0;
      this.ghostLastT = t;
      const from = t - (gh.style === "receptor" ? 260 : behindMs);
      while (this.ghostCursor < gh.times.length && gh.times[this.ghostCursor]! < from) this.ghostCursor++;
      for (let k = this.ghostCursor; k < gh.times.length; k++) {
        const at = gh.times[k]!;
        if (at - t > aheadMs) break;
        const lane = gh.lanes[k]!;
        const cx = x + lane * this.stride + laneW / 2;
        const col = c.judgementColors[JUDGEMENTS[gh.judgements[k]!]!];
        const miss = gh.judgements[k] === 3;
        if (gh.style === "marks") {
          const y = judgeY - ((miss ? gh.targets[k]! : at) - t) * pxPerMs;
          ctx.globalAlpha = gh.opacity * (miss ? 0.8 : 0.9);
          ctx.fillStyle = col;
          if (miss) {
            // A small cross where the missed note was.
            const r = Math.max(3, nw * 0.07);
            ctx.save();
            ctx.translate(cx, y);
            ctx.rotate(Math.PI / 4);
            ctx.fillRect(-r * 2, -1, r * 4, 2);
            ctx.fillRect(-1, -r * 2, 2, r * 4);
            ctx.restore();
          } else {
            const bw = nw * 0.72;
            ctx.fillRect(cx - bw / 2, y - 1.5, bw, 3);
          }
        } else if (at <= t) {
          const age = (t - at) / 260;
          ctx.globalAlpha = gh.opacity * (1 - age);
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, judgeY, nw * (0.22 + 0.18 * age), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    // Chord links (between neighbouring notes of a chord), under the heads.
    if (sk.chord && fx !== "off") {
      for (let a = 0; a < heads; a++) {
        if (this.headDropped[a] || this.headY[a]! === judgeY) continue;
        for (let b = a + 1; b < heads; b++) {
          if (this.headLane[b]! > this.headLane[a]! && this.headT[b] === this.headT[a] && !this.headDropped[b]) {
            ctx.save();
            sk.chord(ctx, this.headX[a]!, this.headX[b]!, this.headY[a]!, c.accent);
            ctx.restore();
            break;
          }
        }
      }
    }
    for (let k = 0; k < heads; k++) {
      const lane = this.headLane[k]!;
      const dropped = this.headDropped[k] === 1;
      ctx.globalAlpha = dropped ? 0.45 : 1;
      ctx.drawImage(dropped ? this.greySprites[lane]! : this.noteSprites[lane]!, this.headX[k]! - nw / 2 - sp, this.headY[k]! - noteH / 2 - sp, spriteW, spriteH);
    }
    ctx.globalAlpha = 1;
    if (layer) {
      const span = judgeY - y;
      // Erase to 90 %, not 100 %: hold bodies stay faintly readable.
      const erase = (from: number, to: number, fillFrom: number, fillTo: number) => {
        const g = layer.createLinearGradient(0, from, 0, to);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(1, "rgba(0,0,0,0.9)");
        layer.fillStyle = g;
        layer.fillRect(x - 4, fillFrom, w + 8, fillTo - fillFrom);
      };
      layer.globalCompositeOperation = "destination-out";
      if (hiddenAt !== null) {
        const gone = y + span * hiddenAt;
        erase(gone - span * 0.15, gone, gone - span * 0.15, y + h + 4);
      }
      if (suddenAt !== null) {
        const seen = y + span * suddenAt;
        erase(seen, seen - span * 0.12, y - 4, seen);
      }
      layer.globalCompositeOperation = "source-over";
      ctx = main;
      ctx.drawImage(layer.canvas, 0, 0, this.cssW, this.cssH);
    }

    // Judgement line (pulses gently on the chart's beat).
    const pulse = c.beatPulse && fx === "full" && !this.reduced && game.phase === "playing" ? this.beatPulse(t) : 0;
    if (fx !== "off" && this.lineGlow) {
      ctx.globalAlpha = 0.65 + 0.35 * pulse;
      ctx.fillStyle = this.lineGlow;
      ctx.fillRect(x, judgeY - 14 - 4 * pulse, w, 28 + 8 * pulse);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = c.judgeLineColor;
    ctx.fillRect(x, judgeY - 1 - pulse, w, 2 + 2 * pulse);

    // Frame edges flash on combo milestones (accent) and combo breaks (red).
    if (motion) {
      const mp = (perf - this.milestoneAt) / 650;
      const bp = (perf - this.comboBreakAt) / 450;
      const edge = mp >= 0 && mp < 1 ? 1 - mp : bp >= 0 && bp < 1 ? 1 - bp : 0;
      if (edge > 0) {
        ctx.globalAlpha = edge;
        ctx.fillStyle = mp >= 0 && mp < 1 ? c.accent : "#ff5c7a";
        ctx.fillRect(x - 2, y, 3, h);
        ctx.fillRect(x + w - 1, y, 3, h);
        ctx.globalAlpha = 1;
      }
    }

    // Receptors, impacts, key indicators.
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.round(Math.min(15, laneW * 0.17))}px ${this.font}`;
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      const gm = this.geoms[lane]!;
      const color = c.laneColors[lane]!;
      const down = game.laneDown[lane] === 1;
      const holding = s.activeHold[lane] !== -1;
      // Receptor motion: dips on press, springs back on release, pops on hits
      // (bigger for better judgements) and scales in, staggered, at the start.
      if (down && !this.prevDown[lane]) this.pressAt[lane] = perf;
      else if (!down && this.prevDown[lane]) this.releaseAt[lane] = perf;
      this.prevDown[lane] = down ? 1 : 0;
      const age = perf - this.impactAt[lane]!;
      const rp = (perf - this.releaseAt[lane]!) / 220;
      let sc = 1;
      if (motion) {
        if (down) sc = 1 - 0.08 * Math.min(1, (perf - this.pressAt[lane]!) / 50);
        else if (rp >= 0 && rp < 1) sc = 0.92 + 0.08 * backOut(rp);
        const hp = age / 150;
        if (c.hitEffects && hp >= 0 && hp < 1) sc += 0.1 * this.impactPow[lane]! * (1 - hp) * (1 - hp);
        const ip = this.introAt < 0 ? 0 : (perf - this.introAt - lane * 70) / 320;
        if (ip < 1) sc *= ip <= 0 ? 0 : backOut(ip);
      }
      if (sc > 0.01) {
        const dw = spriteW * sc;
        const dh = spriteH * sc;
        ctx.drawImage((down ? this.recDown : this.recIdle)[lane]!, gm.cx - dw / 2, judgeY - dh / 2, dw, dh);
        // Release: the lit receptor fades out instead of switching off.
        if (!down && motion && rp >= 0 && rp < 0.6) {
          ctx.globalAlpha = (1 - rp / 0.6) * (1 - rp / 0.6);
          ctx.drawImage(this.recDown[lane]!, gm.cx - dw / 2, judgeY - dh / 2, dw, dh);
          ctx.globalAlpha = 1;
        }
      }
      if (holding && fx !== "off") {
        ctx.fillStyle = this.edgeHeld[lane]!;
        ctx.fillRect(gm.cx - bodyW / 2, judgeY - 2, bodyW, 4);
      }
      if (fx !== "off" && c.hitEffects && age >= 0 && age < sk.hitMs) {
        const pow = this.impactPow[lane]!;
        // Perfects (and completed holds) send a short beam up the lane.
        if (motion && this.beam && (this.impactJ[lane] === "perfect" || this.impactTail[lane] === 1) && age < 150) {
          const bp = age / 150;
          const bw = (nw * 0.34 + 2) * (1 - bp);
          ctx.globalAlpha = (1 - bp) * 0.8;
          ctx.fillStyle = this.beam;
          ctx.fillRect(gm.cx - bw / 2, judgeY - h * 0.28, bw, h * 0.28);
          ctx.globalAlpha = 1;
        }
        ctx.save();
        if (motion && pow < 1) {
          // Weaker judgements: the same skin effect, smaller.
          const k = 0.78 + 0.22 * pow;
          ctx.translate(gm.cx, judgeY);
          ctx.scale(k, k);
          ctx.translate(-gm.cx, -judgeY);
        }
        sk.hit(ctx, gm, age / sk.hitMs, c.judgementColors[this.impactJ[lane] ?? "perfect"], this.impactTail[lane] === 1);
        ctx.restore();
      }
      const missAge = perf - this.missAt[lane]!;
      if (fx !== "off" && missAge >= 0 && missAge < MISS_MS) {
        ctx.save();
        sk.miss(ctx, gm, missAge / MISS_MS);
        ctx.restore();
      }
      ctx.fillStyle = down ? color : "rgba(255,255,255,0.38)";
      ctx.fillText(c.keyLabels[lane] ?? "", x + lane * this.stride + laneW / 2, judgeY + (y + h - judgeY) / 2);
    }

    // Particles.
    const style = sk.particles;
    if (fx === "full" && c.particles && style !== "none") {
      for (let i = 0; i < MAX_PARTICLES; i++) {
        let life = this.pLife[i]!;
        if (life <= 0) continue;
        life -= dt;
        this.pLife[i] = life;
        if (life <= 0) continue;
        this.pX[i] = this.pX[i]! + this.pVX[i]! * dt;
        this.pY[i] = this.pY[i]! + this.pVY[i]! * dt;
        this.pVY[i] = this.pVY[i]! + 0.0004 * dt;
        ctx.globalAlpha = life / this.pMax[i]!;
        const col = c.laneColors[this.pLane[i]!]!;
        const px = this.pX[i]!;
        const py = this.pY[i]!;
        if (style === "square") {
          ctx.fillStyle = col;
          ctx.fillRect(px - 1, py - 1, 2, 2);
        } else if (style === "dot") {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(px, py, 1.8, 0, Math.PI * 2);
          ctx.fill();
        } else if (style === "shard") {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(px, py - 3);
          ctx.lineTo(px + 2, py);
          ctx.lineTo(px, py + 3);
          ctx.lineTo(px - 2, py);
          ctx.fill();
        } else {
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - this.pVX[i]! * 40, py - this.pVY[i]! * 40);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // Progress (top edge).
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    ctx.fillRect(x, y, w, 2);
    ctx.fillStyle = c.accent;
    ctx.fillRect(x, y, w * game.progress(perf), 2);

    this.drawCombo(game, perf);
    this.drawJudgement(perf);
    if (rt.banner && rt.banner.alpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, rt.banner.alpha);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 ${Math.round(Math.min(22, w * 0.07))}px ${this.font}`;
      const by = y + h * 0.1;
      const tw = ctx.measureText(rt.banner.text).width + 28;
      ctx.fillStyle = "rgba(10,8,22,0.72)";
      ctx.beginPath();
      ctx.roundRect(x + w / 2 - tw / 2, by - 17, tw, 34, 17);
      ctx.fill();
      ctx.fillStyle = c.accent;
      ctx.fillText(rt.banner.text, x + w / 2, by + 1);
      ctx.restore();
    }
    if (game.phase === "countdown") this.drawCountdown(game.countdownRemaining(perf));
    else if (game.phase === "playing" && this.resumeAt > perf) this.drawCountdown(this.resumeAt - perf);
    else if (game.phase === "paused") {
      ctx.fillStyle = "rgba(5,6,9,0.6)";
      ctx.fillRect(x, y, w, h);
    } else if (game.phase === "finished" && this.finishedAt >= 0) {
      // Song end: the playfield settles before results appear.
      ctx.globalAlpha = Math.min(0.55, ((perf - this.finishedAt) / 600) * 0.55);
      ctx.fillStyle = "#0b0918";
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
    }
  }

  private drawCombo(game: Game, perf: number): void {
    // Centred text (the alignment set while drawing receptors is restored away before this).
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    const c = this.config;
    const combo = game.session.score.combo;
    if (combo !== this.lastCombo) {
      if (combo === 0 && this.lastCombo >= 10) {
        this.comboBreakAt = perf;
        this.brokenComboText = this.comboText;
      }
      // Milestones every 50 (a frame flash, a sweep and a bigger pop).
      if (combo > this.lastCombo && combo >= 50 && Math.floor(combo / 50) > Math.floor(this.lastCombo / 50)) this.milestoneAt = perf;
      this.lastCombo = combo;
      this.comboText = String(combo);
      this.comboChangedAt = perf;
    }
    if (!c.showCombo) return;
    const { ctx, x, y, w, h } = this;
    const motion = c.effects === "full" && !this.reduced;
    const cx = x + w / 2 + this.sideOffset(c.comboX);
    const cy = y + h * c.comboY;
    const size = Math.round(Math.min(46, w * 0.13) * c.judgementScale);
    if (combo >= 2) {
      const p = c.effects === "off" ? 1 : Math.min(1, (perf - this.comboChangedAt) / COMBO_PULSE_MS);
      const mp = (perf - this.milestoneAt) / 650;
      const ms = motion && mp >= 0 && mp < 1 ? 1 - mp : 0;
      const scale = motion ? 1 + 0.09 * (1 - p) + 0.32 * ms * ms : 1;
      // The number warms up as the combo grows: white → pink → accent.
      ctx.fillStyle = ms > 0.4 ? c.accent : combo >= 100 ? c.accent : combo >= 50 ? "#ffd2ea" : "rgba(240,242,247,0.94)";
      ctx.font = `${c.playWeight} ${Math.round(size * scale)}px ${c.fontPlay}`;
      ctx.fillText(this.comboText, cx, cy);
      if (ms > 0) {
        // Sweep: two accent lines racing outward from the number.
        const reach = w * 0.42 * easeOut(mp);
        ctx.globalAlpha = ms;
        ctx.fillStyle = c.accent;
        ctx.fillRect(cx - size * 0.9 - reach, cy - 1, reach * 0.6, 2);
        ctx.fillRect(cx + size * 0.9 + reach * 0.4, cy - 1, reach * 0.6, 2);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = combo >= 50 ? hexAlpha(c.accent, 0.75) : "rgba(200,205,215,0.5)";
      ctx.font = `700 10px ${this.font}`;
      ctx.fillText("C O M B O", cx, cy + size * 0.62);
    } else {
      const p = (perf - this.comboBreakAt) / 480;
      if (p >= 0 && p < 1 && c.effects !== "off") {
        // Break: the old number shakes, swells and falls away in red.
        const shake = motion ? Math.sin(p * 38) * 5 * (1 - p) : 0;
        const grow = motion ? 1 + 0.18 * p : 1;
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = "#ff5c7a";
        ctx.font = `${c.playWeight} ${Math.round(size * grow)}px ${c.fontPlay}`;
        ctx.fillText(this.brokenComboText, cx + shake, cy + (motion ? p * 16 : 0));
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawJudgement(perf: number): void {
    // Centred text (the alignment set while drawing receptors is restored away before this).
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    const c = this.config;
    if (!c.showJudgement) return;
    const j = this.lastJudgement;
    if (!j) return;
    const life = j === "good" ? 420 : j === "miss" ? 560 : TEXT_MS;
    const age = perf - this.lastJudgementAt;
    if (age >= life) return;
    const { ctx, x, y, w, h } = this;
    const motion = c.effects === "full" && !this.reduced;
    const p = age / life;
    const cx = x + w / 2 + this.sideOffset(c.judgementX);
    const cy = y + h * c.judgementY;
    let size = Math.min(24, w * 0.07) * c.judgementScale;
    // Each judgement moves differently: Perfect snaps in and tightens, Great
    // pops, Good drifts up quietly, Miss drops, tilts and shudders.
    let scale = 1;
    let dy = 0;
    let dx = 0;
    let rot = 0;
    let spacing = 0;
    if (j === "good") size *= 0.86;
    if (j === "miss") size *= 0.94;
    if (motion) {
      if (j === "perfect") {
        scale = age < 110 ? 1.3 - 0.3 * easeOut(age / 110) : 1;
        spacing = 1 + 5 * Math.max(0, 1 - age / 180);
        dy = -4 * p;
      } else if (j === "great") scale = age < 90 ? 1.16 - 0.16 * easeOut(age / 90) : 1;
      else if (j === "good") dy = -7 * p;
      else {
        dy = 12 * easeOut(p);
        rot = -0.06 * Math.min(1, age / 120);
        dx = age < 150 ? Math.sin(age * 0.28) * 3 * (1 - age / 150) : 0;
      }
    }
    ctx.globalAlpha = p < 0.65 ? 1 : 1 - (p - 0.65) / 0.35;
    ctx.save();
    ctx.translate(cx + dx, cy + dy);
    if (rot) ctx.rotate(rot);
    if (scale !== 1) ctx.scale(scale, scale);
    const ls = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    if ("letterSpacing" in ls) ls.letterSpacing = `${spacing.toFixed(1)}px`;
    ctx.font = `${c.playWeight} ${Math.round(size)}px ${c.fontPlay}`;
    // Dark edge keeps the word readable over notes and lane flashes.
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(10,6,24,0.7)";
    ctx.strokeText(JUDGEMENT_LABELS[j], 0, 0);
    if (j === "perfect" && c.effects === "full" && age < 220) {
      ctx.shadowColor = c.judgementColors.perfect;
      ctx.shadowBlur = 12 * (1 - age / 220);
    }
    ctx.fillStyle = c.judgementColors[j];
    ctx.fillText(JUDGEMENT_LABELS[j], 0, 0);
    ctx.restore();
    const sub = cy + dy + 22 * c.judgementScale;
    if (c.showOffset && j !== "miss") {
      const d = Math.round(this.lastDelta);
      ctx.font = `600 11px ${this.font}`;
      // Early reads cool, late reads warm.
      ctx.fillStyle = d === 0 ? "rgba(200,205,215,0.75)" : d < 0 ? "rgba(126,200,255,0.85)" : "rgba(255,180,61,0.85)";
      const side = d === 0 ? "" : d < 0 ? "EARLY " : "LATE ";
      ctx.fillText(`${this.lastPart === "tail" ? "RELEASE " : ""}${side}${d > 0 ? "+" : ""}${d} ms`, cx, sub);
    } else if (j === "miss" && this.lastPart === "tail") {
      ctx.font = `600 11px ${this.font}`;
      ctx.fillStyle = "rgba(255,140,160,0.8)";
      ctx.fillText(this.lastDelta < 0 ? "RELEASED EARLY" : "HOLD MISSED", cx, sub);
    }
    ctx.globalAlpha = 1;
  }

  /** Text centre offset for a -1…1 position: beyond the playfield edges at ±1. */
  private sideOffset(pos: number): number {
    return pos * (this.w / 2 + SIDE_TEXT_GAP * this.config.judgementScale);
  }

  private drawCountdown(remaining: number): void {
    // Centred text (the alignment set while drawing receptors is restored away before this).
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    const n = Math.ceil(remaining / 1000);
    if (n <= 0 || remaining < 60) return;
    const { ctx, x, y, w, h } = this;
    const frac = (remaining % 1000) / 1000; // 1 → 0 within each second
    ctx.globalAlpha = Math.min(1, frac * 3);
    ctx.fillStyle = "#eef0f5";
    ctx.font = `800 ${Math.round(Math.min(64, w * 0.18) * (0.92 + 0.08 * frac))}px ${this.display}`;
    ctx.fillText(String(n), x + w / 2, y + h * 0.4);
    ctx.globalAlpha = 1;
  }
}

/** Ease-out with a small overshoot (springy settle). */
function backOut(p: number): number {
  const q = p - 1;
  return 1 + 2.70158 * q * q * q + 1.70158 * q * q;
}
