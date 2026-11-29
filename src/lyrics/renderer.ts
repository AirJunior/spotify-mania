// The lyrics renderer: one engine for the lyrics page, the mini player panel,
// the in-game lyrics and the Studio preview.
//
// Lines are absolutely positioned and moved with springs (transform only), so
// the current line glides into place and neighbours follow with a slight
// stagger. Opacity / blur / colour change only when a line's distance from the
// current one changes (CSS transitions do the easing). Per frame, only the
// line(s) being sung update their words: one custom property on the current
// word (or a few letters of a long held word). Nothing else is touched.

import { activeItems, itemAt, itemProgress, pickTranslation, wordProgress, type Item, type TimedWord } from "./timeline.ts";
import type { LyricStyle } from "./styles.ts";
import { el } from "../ui/dom.ts";

export type Variant = "page" | "mini" | "game" | "preview";

export interface RenderGlobals {
  /** Highlight colour (CSS colour). */
  hl: string;
  /** Opacity of lines that aren't being sung (0..1). */
  inactive: number;
  /** Motion intensity 0..1 (0 = no movement). */
  motion: number;
  /** Size multiplier on top of the style. */
  size: number;
  translation: boolean;
  lang: string;
  roman: boolean;
  bgVocals: boolean;
  /** Smooth (springs) or instant movement. */
  smooth: boolean;
  /** Seconds after manual scrolling before following again (0 = only by request). */
  resumeAfter: number;
  /** Page layout "focus" / "immersive" centre the current line. */
  centre: boolean;
}

export interface RendererHooks {
  /** Click a line / word: seek there (only offered for timed lyrics). */
  onSeek?(ms: number): void;
  /** Following playback was paused by manual scrolling (false) or resumed (true). */
  onFollow?(following: boolean): void;
}

interface WordNode {
  el: HTMLElement;
  w: TimedWord;
  chars: HTMLElement[] | null;
  /** 0 upcoming · 1 singing · 2 sung */
  state: number;
  litChars: number;
}
interface LineNode {
  item: Item;
  el: HTMLElement;
  main: HTMLElement;
  words: WordNode[];
  bgEl: HTMLElement | null;
  bgWords: WordNode[];
  dots: HTMLElement | null;
  h: number;
  y: number;
  vy: number;
  target: number;
  next: number;
  nextAt: number;
  s: number;
  dist: number;
  hidden: boolean;
  activeNow: boolean;
}

const fontStack: Record<LyricStyle["font"], string> = {
  display: "var(--sm-display, 'Baloo 2'), system-ui, sans-serif",
  ui: "var(--sm-ui, Rubik), system-ui, sans-serif",
  mono: "Consolas, 'Cascadia Mono', 'SF Mono', ui-monospace, monospace",
  serif: "Georgia, 'Times New Roman', serif",
};

export class LyricsRenderer {
  readonly el: HTMLElement;
  private stage: HTMLElement;
  private nodes: LineNode[] = [];
  private items: Item[] = [];
  private plain = false;
  private style!: LyricStyle;
  private g!: RenderGlobals;
  private hooks: RendererHooks;
  private variant: Variant;
  private cur = -2;
  private active: number[] = [];
  private stageH = 0;
  private stageW = 0;
  private gap = 16;
  private manual = 0;
  private following = true;
  private userAt = 0;
  private lastNow = 0;
  private resize: ResizeObserver | null = null;
  private needMeasure = true;
  private ys: number[] = [];
  /** Nothing moved in the last frame (springs settled, no word being sung). */
  still = false;

  constructor(host: HTMLElement, variant: Variant, hooks: RendererHooks = {}) {
    this.variant = variant;
    this.hooks = hooks;
    this.stage = el("div", { className: "lx-stage", tabindex: variant === "page" ? "0" : "-1", "aria-label": "Lyrics" });
    this.el = el("div", { className: `lx is-${variant}` }, this.stage);
    host.append(this.el);
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => (this.needMeasure = true));
      this.resize.observe(this.stage);
    }
    if (variant === "page" || variant === "preview") {
      this.stage.addEventListener("wheel", this.onWheel, { passive: false });
      this.stage.addEventListener("keydown", this.onKey);
    }
  }

  // ---------- Content ----------

  /** Timed lyrics (items) or unsynced text (plain). */
  setContent(items: Item[], plain: string[] | null = null): void {
    this.items = items;
    this.plain = !items.length && !!plain?.length;
    this.cur = -2;
    this.active = [];
    this.manual = 0;
    this.setFollowing(true);
    this.stage.classList.toggle("is-plain", this.plain);
    this.stage.scrollTop = 0;
    if (this.plain) {
      this.nodes = [];
      this.stage.replaceChildren(...plain!.map((line) => el("p", { className: `lx-plain${line.trim() ? "" : " is-blank"}` }, line || " ")));
      return;
    }
    this.nodes = items.map((it, i) => this.buildLine(it, i));
    this.stage.replaceChildren(...this.nodes.map((n) => n.el));
    this.needMeasure = true;
  }

  private buildWords(words: TimedWord[], host: HTMLElement): WordNode[] {
    const out: WordNode[] = [];
    words.forEach((w, i) => {
      const text = w.text.replace(/\s+$/, "");
      const trailing = w.text.length > text.length;
      const letters = this.style?.letters && w.held && text.length > 1 && text.length <= 14;
      const span = el("span", { className: `lx-w${w.held ? " is-held" : ""}`, style: `--i:${i}` });
      let chars: HTMLElement[] | null = null;
      if (letters) {
        chars = [...text].map((ch, k) => el("span", { className: "lx-c", style: `--ci:${k}` }, ch));
        span.append(...chars);
      } else span.textContent = text;
      if (this.hooks.onSeek) {
        span.addEventListener("click", (e) => {
          e.stopPropagation();
          this.hooks.onSeek!(w.t);
          this.resume();
        });
      }
      host.append(span);
      if (trailing) host.append(" ");
      out.push({ el: span, w, chars, state: 0, litChars: 0 });
    });
    return out;
  }

  private buildLine(it: Item, i: number): LineNode {
    const line = el("div", { className: `lx-line is-next is-${it.kind}`, "data-side": it.side, "data-i": String(i) });
    const main = el("div", { className: "lx-main" });
    let words: WordNode[] = [];
    let bgEl: HTMLElement | null = null;
    let bgWords: WordNode[] = [];
    let dots: HTMLElement | null = null;
    if (it.kind === "interlude") {
      dots = el("div", { className: "lx-dots", "aria-label": "Instrumental" }, el("i"), el("i"), el("i"));
      main.append(dots);
    } else if (it.words) words = this.buildWords(it.words, main);
    else {
      main.textContent = it.text;
      main.classList.add("is-sweep");
    }
    line.append(main);
    if (it.bg) {
      bgEl = el("div", { className: "lx-bgv" });
      if (it.bg.words) bgWords = this.buildWords(it.bg.words, bgEl);
      else {
        bgEl.textContent = it.bg.text;
        bgEl.classList.add("is-sweep");
      }
      line.append(bgEl);
    }
    if (it.translations.length) line.append(el("div", { className: "lx-tr" }, pickTranslation(it.translations, this.g?.lang ?? "")));
    if (it.roman) line.append(el("div", { className: "lx-ro" }, it.roman));
    if (this.hooks.onSeek && it.kind === "line") line.addEventListener("click", () => (this.hooks.onSeek!(it.t), this.resume()));
    return { item: it, el: line, main, words, bgEl, bgWords, dots, h: 0, y: 0, vy: 0, target: 0, next: 0, nextAt: 0, s: 1, dist: 99, hidden: false, activeNow: false };
  }

  // ---------- Style ----------

  setStyle(style: LyricStyle, g: RenderGlobals): void {
    const rebuild = !!this.style && (this.style.letters !== style.letters || this.g?.lang !== g.lang);
    this.style = style;
    this.g = g;
    const r = this.el;
    const d = r.dataset;
    d["font"] = style.font;
    d["align"] = style.align;
    d["word"] = style.word;
    d["line"] = style.line;
    d["layout"] = style.layout;
    d["decor"] = style.decor;
    r.classList.toggle("is-upper", style.upper);
    r.classList.toggle("no-tr", !g.translation);
    r.classList.toggle("no-ro", !g.roman);
    r.classList.toggle("no-bgv", !g.bgVocals);
    r.classList.toggle("is-centre", g.centre);
    r.classList.toggle("is-still", g.motion <= 0);
    const c = style.colors;
    const vars: Record<string, string> = {
      "--lx-font": fontStack[style.font],
      "--lx-weight": String(style.weight),
      "--lx-size": String(style.size * g.size),
      "--lx-tracking": `${style.tracking}em`,
      "--lx-wordgap": `${style.wordGap}em`,
      "--lx-width": `${Math.round(style.width * 100)}%`,
      "--lx-hl": c.active ?? g.hl,
      "--lx-upcoming": c.upcoming ?? "var(--sm-text, #fff)",
      "--lx-past": c.past ?? "var(--sm-text, #fff)",
      "--lx-trc": c.translation ?? "var(--sm-muted, #b9b3d6)",
      "--lx-roc": c.roman ?? "var(--sm-muted, #b9b3d6)",
      "--lx-inactive": String(g.inactive),
      "--lx-glow": String(style.glow),
      "--lx-outline": `${style.outline}px`,
      "--lx-shadow": String(style.shadow),
      "--lx-motion": String(g.motion),
      "--lx-speed": String(style.speed),
    };
    for (const [k, v] of Object.entries(vars)) r.style.setProperty(k, v);
    if (rebuild && this.items.length) this.setContent(this.items);
    for (const n of this.nodes) n.dist = 99; // re-apply per-line visuals
    this.needMeasure = true;
  }

  // ---------- Following / manual scroll ----------

  private setFollowing(f: boolean): void {
    if (f === this.following) return;
    this.following = f;
    this.hooks.onFollow?.(f);
  }
  /** Back to the current line (and follow playback again). */
  resume(): void {
    this.manual = 0;
    this.setFollowing(true);
    if (this.plain) return;
  }
  private onWheel = (e: WheelEvent) => {
    if (this.plain || !this.nodes.length) return;
    e.preventDefault();
    this.manual += e.deltaY * (e.deltaMode === 1 ? 32 : 1);
    this.clampManual();
    this.userAt = performance.now();
    this.setFollowing(false);
  };
  private onKey = (e: KeyboardEvent) => {
    if (this.plain) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? 4 : e.key === "PageUp" ? -4 : 0;
    if (!step) return;
    e.preventDefault();
    const h = (this.nodes[Math.max(0, this.cur)]?.h ?? 40) + this.gap;
    this.manual += step * h;
    this.clampManual();
    this.userAt = performance.now();
    this.setFollowing(false);
  };
  private clampManual(): void {
    const total = this.nodes.reduce((a, n) => a + n.h + this.gap, 0);
    this.manual = Math.max(-total, Math.min(total, this.manual));
  }

  // ---------- Frame ----------

  private measure(): void {
    this.needMeasure = false;
    this.stageH = this.stage.clientHeight || 400;
    this.stageW = this.stage.clientWidth || 600;
    const fs = parseFloat(getComputedStyle(this.el).fontSize) || 16;
    this.gap = Math.round(fs * 0.55 * (this.style?.lineGap ?? 1) * (this.variant === "mini" || this.variant === "game" ? 0.6 : 1));
    for (const n of this.nodes) n.h = n.el.offsetHeight || fs * 1.4;
  }

  /** Draws time t (ms, already offset). `now` drives the motion. */
  frame(t: number, now: number): void {
    if (this.plain || !this.nodes.length || !this.style) return;
    if (this.needMeasure) this.measure();
    const dt = Math.min(0.05, Math.max(0, (now - (this.lastNow || now)) / 1000));
    this.lastNow = now;
    const items = this.items;
    const cur = itemAt(items, t);
    const act = activeItems(items, t, cur);
    const focus = Math.max(0, cur);
    if (cur !== this.cur) this.onActiveChange(cur, act, now);
    else if (act.length !== this.active.length || act.some((k, i) => k !== this.active[i])) this.applyActive(act);
    if (!this.following && this.g.resumeAfter > 0 && now - this.userAt > this.g.resumeAfter * 1000) this.resume();

    // Words of the line(s) being sung.
    for (const k of this.active) {
      const n = this.nodes[k]!;
      if (n.dots) n.dots.style.setProperty("--p", itemProgress(n.item, t).toFixed(3));
      else if (n.words.length) this.updateWords(n.words, t);
      else n.main.style.setProperty("--p", `${(itemProgress(n.item, t) * 100).toFixed(1)}%`);
      if (n.item.bg && n.bgEl) {
        if (n.bgWords.length) this.updateWords(n.bgWords, t);
        else n.bgEl.style.setProperty("--p", `${(itemProgress(n.item.bg, t) * 100).toFixed(1)}%`);
      }
    }

    // Layout targets (cheap: a running sum from the focus line).
    const compact = this.variant === "mini" || this.variant === "game";
    const anchor = compact ? 0 : this.stageH * (this.g.centre || this.style.layout === "focus" ? 0.5 : 0.36);
    const fN = this.nodes[focus]!;
    const sc = this.style.scale;
    if (this.ys.length !== this.nodes.length) this.ys = new Array(this.nodes.length).fill(0);
    const ys = this.ys; // reused every frame (no per-frame allocation)
    ys[focus] = (compact ? 0 : anchor - (fN.h * sc) / 2) - this.manual;
    for (let k = focus + 1; k < this.nodes.length; k++) {
      const prev = this.nodes[k - 1]!;
      ys[k] = ys[k - 1]! + prev.h * (k - 1 === focus ? sc : 1) + this.gap;
    }
    for (let k = focus - 1; k >= 0; k--) ys[k] = ys[k + 1]! - this.nodes[k]!.h - this.gap;

    const smooth = this.g.smooth && this.g.motion > 0;
    const stiff = 120 * this.style.speed * (0.6 + 0.4 * this.g.motion);
    const damp = 2 * Math.sqrt(stiff) * (this.style.layout === "float" ? 0.75 : 0.95);
    const vis = compact ? 1 : this.style.visible;
    const W = this.stageW;
    let moving = false;
    for (let k = 0; k < this.nodes.length; k++) {
      const n = this.nodes[k]!;
      const target = ys[k]!;
      if (target !== n.next) {
        n.next = target;
        // Lines further from the current one start moving a little later (a gentle ripple).
        n.nextAt = this.following && smooth ? now + Math.min(6, Math.abs(k - focus)) * 26 / this.style.speed : now;
      }
      if (now >= n.nextAt) n.target = n.next;
      const d = cur < 0 ? k + 1 : k - focus;
      const far = Math.abs(d) > vis + 2;
      if (smooth) {
        // Critically damped spring (two half-steps for stability).
        for (let s = 0; s < 2; s++) {
          const h = dt / 2;
          const a = stiff * (n.target - n.y) - damp * n.vy;
          n.vy += a * h;
          n.y += n.vy * h;
        }
        if (Math.abs(n.target - n.y) < 0.3 && Math.abs(n.vy) < 2) (n.y = n.target), (n.vy = 0);
      } else (n.y = n.target), (n.vy = 0);
      const settled = n.y === n.target && now >= n.nextAt;
      if (!settled || Math.abs(n.s - (n.activeNow ? sc : 1)) > 0.002) moving = true;
      if (far && settled && n.hidden) continue;
      this.applyDistance(n, d, vis);
      const ts = n.activeNow ? sc : this.style.layout === "float" ? 1 - Math.min(3, Math.abs(d)) * 0.04 : 1;
      n.s += (ts - n.s) * (smooth ? Math.min(1, dt * 10 * this.style.speed) : 1);
      let x = 0;
      if (this.style.layout === "float") x = W * 0.05 * Math.sin(k * 2.1) * Math.min(3, Math.abs(d)) / 3 + (this.g.motion > 0 ? Math.sin(now / 2600 + k) * 5 * this.g.motion : 0);
      else if (this.style.layout === "curve") x = (this.style.align === "right" ? -1 : 1) * Math.min(36, d * d * W * 0.006);
      n.el.style.transform = `translate3d(${x.toFixed(1)}px,${n.y.toFixed(1)}px,0) scale(${n.s.toFixed(3)})`;
      const hide = far && settled;
      if (hide !== n.hidden) {
        n.hidden = hide;
        n.el.style.visibility = hide ? "hidden" : "";
      }
    }
    this.markStill(moving || this.style.layout === "float");
  }

  /** Per-line look by distance from the current line (set only when the distance changes). */
  private markStill(moving: boolean): void {
    this.still = !moving;
  }
  private applyDistance(n: LineNode, d: number, vis: number): void {
    if (d === n.dist) return;
    n.dist = d;
    const a = Math.abs(d);
    const st = this.style;
    const op = n.activeNow ? 1 : a > vis ? 0 : Math.max(0.05, this.g.inactive * (1 - st.depth * Math.min(a - 1, 5) / 5));
    n.el.style.opacity = op.toFixed(3);
    const blur = n.activeNow ? 0 : (Math.min(a, 4) / 4) * st.blur * (this.g.motion > 0 ? 1 : 0);
    n.el.style.filter = blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : "";
  }

  private onActiveChange(cur: number, act: number[], now: number): void {
    const jump = this.cur < -1 || Math.abs(cur - this.cur) > 3;
    this.cur = cur;
    this.applyActive(act);
    for (let k = 0; k < this.nodes.length; k++) {
      const n = this.nodes[k]!;
      const past = cur >= 0 && k < cur && !n.activeNow;
      n.el.classList.toggle("is-past", past);
      n.el.classList.toggle("is-next", k > cur && !n.activeNow);
      if (jump) {
        // A seek: no ripple, settle straight away.
        n.nextAt = now;
      }
    }
    if (jump && this.following) for (const n of this.nodes) n.vy = 0;
  }

  private applyActive(act: number[]): void {
    const set = new Set(act);
    for (const k of this.active) {
      if (set.has(k)) continue;
      const n = this.nodes[k];
      if (!n) continue;
      n.activeNow = false;
      n.el.classList.remove("is-active");
      n.dist = 99;
      this.resetWords(n.words, 2);
      this.resetWords(n.bgWords, 2);
    }
    for (const k of act) {
      const n = this.nodes[k]!;
      if (n.activeNow) continue;
      n.activeNow = true;
      n.dist = 99;
      n.el.classList.add("is-active");
      n.el.classList.remove("is-past", "is-next");
      this.resetWords(n.words, 0);
      this.resetWords(n.bgWords, 0);
      if (n.item.kind === "line" && this.g.motion > 0 && typeof n.main.animate === "function") {
        const kf: Record<string, Keyframe[]> = {
          slide: [{ transform: "translateX(-0.4em)", opacity: 0.6 }, { transform: "none", opacity: 1 }],
          zoom: [{ transform: "scale(0.94)", opacity: 0.6 }, { transform: "none", opacity: 1 }],
          fade: [{ opacity: 0.5 }, { opacity: 1 }],
          rise: [{ transform: "translateY(0.35em)", opacity: 0.5 }, { transform: "none", opacity: 1 }],
        };
        n.main.animate(kf[this.style.line]!, { duration: 380 / this.style.speed, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
    }
    this.active = act;
  }

  private resetWords(words: WordNode[], state: number): void {
    for (const w of words) {
      w.state = state;
      w.el.classList.toggle("is-sung", state === 2);
      w.el.classList.remove("is-cur");
      w.el.style.removeProperty("--p");
      if (w.chars) {
        w.litChars = state === 2 ? w.chars.length : 0;
        for (const c of w.chars) c.classList.toggle("is-on", state === 2);
      }
    }
  }

  private updateWords(words: WordNode[], t: number): void {
    let wi = -1;
    for (let k = 0; k < words.length && words[k]!.w.t <= t; k++) wi = k;
    for (let k = 0; k < words.length; k++) {
      const w = words[k]!;
      const p = wordProgress(w.w, t);
      const state = k < wi || p >= 1 ? 2 : k === wi ? 1 : 0;
      if (state !== w.state) {
        w.state = state;
        w.el.classList.toggle("is-sung", state === 2);
        w.el.classList.toggle("is-cur", state === 1);
        if (state !== 1) w.el.style.removeProperty("--p");
        if (w.chars && state !== 1) {
          w.litChars = state === 2 ? w.chars.length : 0;
          for (const c of w.chars) c.classList.toggle("is-on", state === 2);
        }
      }
      if (state === 1) {
        w.el.style.setProperty("--p", `${(p * 100).toFixed(1)}%`);
        if (w.chars) {
          const lit = Math.min(w.chars.length, Math.floor(p * w.chars.length + 0.35));
          if (lit !== w.litChars) {
            for (let c = 0; c < w.chars.length; c++) w.chars[c]!.classList.toggle("is-on", c < lit);
            w.litChars = lit;
          }
        }
      }
    }
  }

  dispose(): void {
    this.resize?.disconnect();
    this.stage.removeEventListener("wheel", this.onWheel);
    this.stage.removeEventListener("keydown", this.onKey);
    this.el.remove();
  }
}
