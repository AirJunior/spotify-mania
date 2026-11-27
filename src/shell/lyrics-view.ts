// Time-synced lyrics engine, following the current playback position.
// "page": the full lyrics page (scrolling, seeking, follow / manual scroll).
// "compact": current + next line, used beside the playfield in game.
//
// Timing honesty: word highlighting uses real word timestamps only (enhanced
// LRC). Line-synced lyrics get a line sweep across the line's duration; no
// per-word timing is invented.
//
// Cost: one rAF loop (~30 updates/s) while visible; DOM changes only when the
// active line or word changes, plus one custom property for the sweep.

import { fetchLyrics, lineAt, type Lyrics, type LyricLine } from "../integration/lyrics.ts";
import { positionAt, type PlaybackSource } from "../platform/playback.ts";
import { getSettings } from "../settings/settings.ts";
import { el } from "../ui/dom.ts";

export type LyricsStatus = "idle" | "loading" | "synced" | "unsynced" | "instrumental" | "none" | "error";

export interface LyricsViewHooks {
  /** Scroll container (page mode). */
  scroller?: HTMLElement;
  onStatus?(status: LyricsStatus, lyrics: Lyrics | null): void;
  /** Auto-follow paused (manual scroll) or resumed. */
  onFollow?(following: boolean): void;
}

export interface LyricsViewController {
  dispose(): void;
  /** Scrolls back to the current line and follows again. */
  resume(): void;
  /** Fetches again, bypassing the cache. */
  retry(): void;
}

const DEPTH = 4;
const isGap = (text: string) => !text.trim() || text.trim() === "♪";
const dots = () => el("span", { className: "sm-dots", "aria-label": "Instrumental" }, el("i"), el("i"), el("i"));

interface WordState {
  spans: HTMLElement[];
  times: number[];
  lit: number;
}

function buildWords(p: HTMLElement, line: LyricLine): WordState | null {
  if (!line.words?.length) return null;
  const spans = line.words.map((w) => el("span", { className: "sm-w" }, w.text));
  p.replaceChildren(...spans);
  return { spans, times: line.words.map((w) => w.t), lit: -1 };
}

export function mountLyricsView(host: HTMLElement, source: PlaybackSource, mode: "page" | "compact", onSeek?: (ms: number) => void, hooks: LyricsViewHooks = {}): LyricsViewController {
  const root = el("div", { className: `sm-lyrics is-${mode}` });
  host.append(root);
  if (mode === "compact") {
    // In game the line follows the lyrics settings (mode and highlight colour).
    const ls = getSettings();
    root.dataset["mode"] = ls.lyricsMode;
    root.style.setProperty("--ly-hl", ls.lyricsHighlight === "custom" ? ls.lyricsColor : ls.lyricsHighlight === "album" ? "var(--sm-art-tint, var(--sm-accent))" : "var(--sm-accent)");
  }
  let lyrics: Lyrics | null = null;
  let uri: string | null = null;
  let lineEls: HTMLElement[] = [];
  const words = new Map<number, WordState>();
  let active = -2;
  let disposed = false;
  let raf = 0;
  let lastFrame = 0;
  let following = true;
  let userAt = 0;
  const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const status = (s: LyricsStatus) => hooks.onStatus?.(s, lyrics);
  const clear = () => {
    lineEls = [];
    words.clear();
    root.replaceChildren();
  };

  const load = (fresh = false) => {
    const t = source.snapshot().track;
    if (!t) {
      uri = null;
      lyrics = null;
      clear();
      return status("idle");
    }
    if (t.uri === uri && !fresh) return;
    uri = t.uri;
    lyrics = null;
    active = -2;
    clear();
    status("loading");
    const want = t.uri;
    void fetchLyrics({ title: t.title, artist: t.artists, album: t.album, durationMs: t.durationMs, uri: t.uri }, fetch, { order: getSettings().lyricsProviders, fresh }).then((l) => {
      if (disposed || uri !== want) return;
      lyrics = l;
      if (!l) return status("none");
      if (l.instrumental && !l.synced && !l.plain?.some((x) => x.trim())) return status("instrumental");
      if (!l.synced) {
        if (mode === "page" && l.plain) root.replaceChildren(...l.plain.map((line) => el("p", { className: `sm-lyric is-plain${line.trim() ? "" : " is-blank"}` }, line || " ")));
        return status("unsynced");
      }
      if (mode === "page") {
        lineEls = l.synced.map((line, i) => {
          const p = el("p", { className: `sm-lyric${isGap(line.text) ? " is-gap" : ""}`, "data-i": String(i) }, isGap(line.text) ? dots() : line.text);
          if (onSeek) p.addEventListener("click", () => {
            onSeek(line.t);
            resume();
          });
          return p;
        });
        root.replaceChildren(...lineEls);
      } else {
        lineEls = [el("p", { className: "sm-lyric is-now" }), el("p", { className: "sm-lyric is-next" })];
        root.replaceChildren(...lineEls);
      }
      status("synced");
      frame(performance.now(), true);
    });
  };

  // ---------- Scrolling ----------
  const scroller = hooks.scroller;
  const scrollTo = (i: number, instant: boolean) => {
    const p = lineEls[i];
    if (!scroller || !p) return;
    const top = p.offsetTop - scroller.clientHeight * 0.38 + p.offsetHeight / 2;
    scroller.scrollTo({ top: Math.max(0, top), behavior: instant || reduced() || getSettings().lyricsScroll === "instant" ? "auto" : "smooth" });
  };
  const setFollowing = (f: boolean) => {
    if (f === following) return;
    following = f;
    hooks.onFollow?.(f);
  };
  // Only explicit input counts as manual scrolling (our own smooth scrolls fire scroll events too).
  const userScrolled = () => {
    if (!lineEls.length) return;
    userAt = performance.now();
    setFollowing(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End", " "].includes(e.key)) userScrolled();
  };
  const onPointer = (e: PointerEvent) => {
    if (e.target === scroller) userScrolled(); // grabbing the scrollbar
  };
  if (scroller) {
    scroller.addEventListener("wheel", userScrolled, { passive: true });
    scroller.addEventListener("touchmove", userScrolled, { passive: true });
    scroller.addEventListener("keydown", onKey);
    scroller.addEventListener("pointerdown", onPointer);
  }
  function resume(): void {
    setFollowing(true);
    if (active >= 0) scrollTo(active, false);
  }

  // ---------- Per-frame sync ----------
  const setDepth = (from: number, to: number) => {
    for (let k = from - DEPTH; k <= from + DEPTH; k++) lineEls[k]?.removeAttribute("data-d");
    for (let k = to - DEPTH; k <= to + DEPTH; k++) lineEls[k]?.setAttribute("data-d", String(k - to));
  };

  function frame(now: number, force = false): void {
    const lines = lyrics?.synced;
    if (!lines || !lineEls.length) return;
    if (!force && now - lastFrame < 33) return;
    lastFrame = now;
    const snap = source.snapshot(now);
    root.classList.toggle("is-paused", !snap.playing);
    const t = positionAt(snap, now);
    const i = lineAt(lines, t);
    const start = lines[i]?.t ?? 0;
    const end = lines[i + 1]?.t ?? start + 5000;
    const p = i < 0 ? 0 : Math.max(0, Math.min(1, (t - start) / Math.max(1, end - start)));

    if (mode === "compact") {
      const [now0, next] = lineEls as [HTMLElement, HTMLElement];
      if (i !== active) {
        active = i;
        words.delete(0);
        const line = lines[i];
        if (!line) now0.replaceChildren();
        else if (isGap(line.text)) now0.replaceChildren(dots());
        else {
          const w = buildWords(now0, line);
          if (w) words.set(0, w);
          else now0.textContent = line.text;
        }
        if (!reduced() && i >= 0) now0.animate([{ opacity: 0.2, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
        const n = lines[i + 1]?.text ?? "";
        next.textContent = isGap(n) ? "" : n;
      }
      lightWords(words.get(0), t, end);
      now0.style.setProperty("--p", `${Math.round(p * 100)}%`);
      return;
    }

    if (i !== active) {
      const prev = active;
      lineEls[prev]?.classList.remove("is-active");
      const lo = Math.max(0, Math.min(prev, i));
      const hi = Math.min(lineEls.length - 1, Math.max(prev, i));
      if (prev < -1) lineEls.forEach((el2, k) => el2.classList.toggle("is-past", k < i));
      else for (let k = lo; k <= hi; k++) lineEls[k]!.classList.toggle("is-past", k < i);
      setDepth(prev, i);
      const cur = lineEls[i];
      if (cur) {
        cur.classList.add("is-active");
        const line = lines[i]!;
        if (!words.has(i) && !isGap(line.text)) {
          const w = buildWords(cur, line);
          if (w) words.set(i, w);
        }
      }
      active = i;
      // A jump (seek) scrolls instantly; normal progress scrolls smoothly.
      if (following) scrollTo(Math.max(0, i), prev < -1 || Math.abs(i - prev) > 2);
    }
    if (!following && getSettings().lyricsResume > 0 && now - userAt > getSettings().lyricsResume * 1000) resume();
    const cur = lineEls[i];
    if (cur) {
      cur.style.setProperty("--p", `${Math.round(p * 100)}%`);
      lightWords(words.get(i), t, end);
    }
  }

  /** Lights real-timed words up to t; the current one fills smoothly (CSS transition on --w). */
  function lightWords(w: WordState | undefined, t: number, lineEnd: number): void {
    if (!w) return;
    let lit = -1;
    while (lit + 1 < w.times.length && w.times[lit + 1]! <= t) lit++;
    if (lit !== w.lit) {
      for (let k = 0; k < w.spans.length; k++) {
        const s = w.spans[k]!;
        const on = k < lit;
        if (s.classList.contains("is-lit") !== on) s.classList.toggle("is-lit", on);
        if (s.classList.contains("is-cur") !== (k === lit)) s.classList.toggle("is-cur", k === lit);
      }
      w.lit = lit;
    }
    const cur = w.spans[lit];
    if (cur) {
      const a = w.times[lit]!;
      const b = w.times[lit + 1] ?? lineEnd;
      cur.style.setProperty("--w", `${Math.round(Math.max(0, Math.min(1, (t - a) / Math.max(1, b - a))) * 100)}%`);
    }
  }

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (document.hidden) return;
    frame(now);
  };

  load();
  const unsub = source.subscribe((e) => {
    if (e.type === "track") load();
    if (e.type === "state") frame(performance.now(), true);
  });
  raf = requestAnimationFrame(loop);
  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      unsub();
      if (scroller) {
        scroller.removeEventListener("wheel", userScrolled);
        scroller.removeEventListener("touchmove", userScrolled);
        scroller.removeEventListener("keydown", onKey);
        scroller.removeEventListener("pointerdown", onPointer);
      }
      root.remove();
    },
    resume,
    retry: () => load(true),
  };
}
