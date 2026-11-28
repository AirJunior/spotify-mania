// The lyrics page: blurred-artwork backdrop, the playing song with controls,
// seek and up-next, and the lyrics engine (lyrics-view.ts) in one of five
// presentation modes. Settings (mode, size, colours, providers…) are shared
// with the Customization Studio.

import * as catalog from "../integration/spicetify/catalog.ts";
import { controls } from "../integration/spicetify/controls.ts";
import type { Lyrics } from "../integration/lyrics.ts";
import { positionAt, type PlaybackSource } from "../platform/playback.ts";
import { getSettings, onSettings, patchSettings, type Settings } from "../settings/settings.ts";
import { openStudioAt } from "../customize/studio.ts";
import { el } from "../ui/dom.ts";
import { art, fmt, type ShellCtx } from "./components.ts";
import { mountLyricsView, type LyricsStatus } from "./lyrics-view.ts";

const MODES: { id: Settings["lyricsMode"]; label: string; hint: string }[] = [
  { id: "classic", label: "Classic", hint: "Clean line-by-line lyrics" },
  { id: "karaoke", label: "Karaoke", hint: "Sweeps through each line; word by word when the source has word timing" },
  { id: "cinema", label: "Cinema", hint: "Fullscreen, artwork-first, minimal interface" },
  { id: "minimal", label: "Minimal", hint: "Plain text, no backdrop or effects" },
  { id: "beat", label: "Beat", hint: "Experimental: the active line and backdrop pulse with the music" },
];

export function mountLyricsPage(host: HTMLElement, ctx: ShellCtx, playback: PlaybackSource): () => void {
  host.classList.add("is-lyrics-page");
  const shell = host.closest(".sm-shell");

  // ---------- Structure ----------
  const bg = el("div", { className: "sm-lyrics-bg", "aria-hidden": "true" });
  const shade = el("div", { className: "sm-ly-shade", "aria-hidden": "true" });
  const artBox = el("div", { className: "sm-ly-art" });
  const title = el("h1", { className: "sm-ly-title" });
  const sub = el("div", { className: "sm-ly-sub" });
  const badge = el("div", { className: "sm-ly-badge" });
  const playBtn = el("button", { type: "button", className: "sm-ly-play", "aria-label": "Play or pause" });
  const prevBtn = el("button", { type: "button", className: "sm-ly-ctl", "aria-label": "Previous", title: "Previous" }, "⏮");
  const nextBtn = el("button", { type: "button", className: "sm-ly-ctl", "aria-label": "Next", title: "Next" }, "⏭");
  const seek = el("input", { type: "range", className: "sm-ly-seek", min: 0, max: 1000, step: 1, "aria-label": "Seek" });
  const tNow = el("span", { className: "sm-ly-time" });
  const tEnd = el("span", { className: "sm-ly-time" });
  const queueBtn = el("button", { type: "button", className: "sm-ly-link" }, "Queue");
  const cinemaBtn = el("button", { type: "button", className: "sm-ly-link" }, "Cinema");
  const customizeBtn = el("button", { type: "button", className: "sm-ly-link" }, "Customize");
  const upNext = el("div", { className: "sm-ly-next" });
  const side = el(
    "aside",
    { className: "sm-ly-side" },
    artBox,
    el("div", { className: "sm-ly-meta" }, title, sub, badge),
    el("div", { className: "sm-ly-controls" }, prevBtn, playBtn, nextBtn),
    el("div", { className: "sm-ly-seekrow" }, tNow, seek, tEnd),
    el("div", { className: "sm-ly-links" }, queueBtn, cinemaBtn, customizeBtn),
    upNext,
  );
  const modes = el("div", { className: "sm-ly-modes", role: "tablist", "aria-label": "Lyrics mode" });
  const lines = el("div", { className: "sm-ly-lines" });
  const scroller = el("div", { className: "sm-ly-scroll", tabindex: "0", "aria-label": "Lyrics" }, lines);
  const state = el("div", { className: "sm-ly-state", role: "status", "aria-live": "polite" });
  const resumeBtn = el("button", { type: "button", className: "sm-ly-resume", hidden: true }, "↓  Back to current line");
  const exitCinema = el("button", { type: "button", className: "sm-ly-exit", title: "Leave cinema (Esc)" }, "✕  Exit cinema");
  const main = el("section", { className: "sm-ly-main" }, modes, scroller, state, resumeBtn);
  const root = el("div", { className: "sm-ly" }, bg, shade, side, main, exitCinema);
  host.append(root);

  // ---------- Settings → presentation ----------
  let s = getSettings();
  const applySettings = () => {
    s = getSettings();
    const mode = s.lyricsMode;
    root.dataset["mode"] = mode;
    root.dataset["align"] = s.lyricsAlign;
    root.dataset["font"] = s.lyricsFont;
    root.classList.toggle("is-mode-beat", mode === "beat");
    root.classList.toggle("no-art", !s.lyricsArtwork);
    const hl = s.lyricsHighlight === "custom" ? s.lyricsColor : s.lyricsHighlight === "album" ? "var(--sm-art-tint, var(--sm-accent))" : "var(--sm-accent)";
    root.style.cssText = `--ly-size:${s.lyricsSize};--ly-blur:${s.lyricsBlur}px;--ly-dim:${s.lyricsDim};--ly-motion:${s.lyricsMotion};--ly-spacing:${s.lyricsSpacing};--ly-inactive:${s.lyricsInactive};--ly-hl:${hl}`;
    for (const b of modes.querySelectorAll<HTMLElement>("button")) b.setAttribute("aria-selected", String(b.dataset["mode"] === mode));
    setCinema(mode === "cinema", false);
  };
  for (const m of MODES) {
    const b = el("button", { type: "button", role: "tab", "data-mode": m.id, title: m.hint }, m.label);
    b.addEventListener("click", () => {
      patchSettings({ lyricsMode: m.id });
      if (m.id === "cinema") enterFullscreen();
    });
    modes.append(b);
  }

  // ---------- Cinema ----------
  let cinema = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const wake = () => {
    root.classList.remove("is-idle");
    clearTimeout(idleTimer);
    if (cinema) idleTimer = setTimeout(() => root.classList.add("is-idle"), 2500);
  };
  function setCinema(on: boolean, fullscreen: boolean): void {
    if (on === cinema) return;
    cinema = on;
    root.classList.toggle("is-cinema", on);
    shell?.classList.toggle("is-cinema", on);
    if (on) {
      wake();
      if (fullscreen) enterFullscreen();
    } else {
      clearTimeout(idleTimer);
      root.classList.remove("is-idle");
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
    }
  }
  function enterFullscreen(): void {
    if (!getSettings().lyricsFullscreen || document.fullscreenElement) return;
    void root.requestFullscreen?.().catch(() => {}); // not every client allows it; cinema still hides the chrome
  }
  const leaveCinema = () => patchSettings({ lyricsMode: s.lyricsMode === "cinema" ? "karaoke" : s.lyricsMode });
  exitCinema.addEventListener("click", leaveCinema);
  cinemaBtn.addEventListener("click", () => {
    patchSettings({ lyricsMode: "cinema" });
    enterFullscreen();
  });
  root.addEventListener("pointermove", wake, { passive: true });

  // ---------- Now playing, controls, up next ----------
  let lastUri: string | null = null;
  let dragging = false;
  const renderTrack = () => {
    const t = playback.snapshot().track;
    if (t?.uri === lastUri) return;
    lastUri = t?.uri ?? null;
    bg.style.backgroundImage = t?.artUrl ? `url("${t.artUrl.replace(/"/g, "%22")}")` : "";
    artBox.replaceChildren(art(t?.artUrl ?? null, "sm-ly-cover", t?.title ?? "♪"));
    title.textContent = t?.title ?? "Nothing playing";
    sub.textContent = [t?.artists, t?.album].filter(Boolean).join(" · ");
    renderUpNext();
  };
  const renderUpNext = () => {
    const next = catalog.queue().slice(0, 3);
    upNext.replaceChildren(
      ...(next.length
        ? [el("div", { className: "sm-ly-next-h" }, "Up next"), ...next.map((n) => {
            const b = el("button", { type: "button", className: "sm-ly-next-row" }, art(n.artUrl, "sm-ly-next-art", n.title), el("span", null, el("b", null, n.title), el("i", null, n.artists)));
            b.addEventListener("click", () => ctx.listen(n.uri));
            return b;
          })]
        : []),
    );
  };
  const tick = () => {
    const snap = playback.snapshot();
    const dur = snap.track?.durationMs ?? 0;
    const pos = positionAt(snap, performance.now());
    playBtn.textContent = snap.playing ? "❚❚" : "▶";
    playBtn.setAttribute("aria-label", snap.playing ? "Pause" : "Play");
    if (!dragging) seek.value = String(dur ? Math.round((pos / dur) * 1000) : 0);
    tNow.textContent = fmt(dragging ? (Number(seek.value) / 1000) * dur : pos);
    tEnd.textContent = dur ? fmt(dur) : "0:00";
  };
  playBtn.addEventListener("click", () => controls.togglePlay());
  prevBtn.addEventListener("click", () => controls.back());
  nextBtn.addEventListener("click", () => controls.next());
  seek.addEventListener("input", () => (dragging = true));
  seek.addEventListener("change", () => {
    const dur = playback.snapshot().track?.durationMs ?? 0;
    controls.seek((Number(seek.value) / 1000) * dur);
    dragging = false;
    view.resume();
  });
  queueBtn.addEventListener("click", () => ctx.router.go({ v: "queue" }));
  customizeBtn.addEventListener("click", () => {
    openStudioAt("lyrics");
    ctx.router.go({ v: "studio" });
  });

  // ---------- Lyrics engine and states ----------
  const showState = (st: LyricsStatus, l: Lyrics | null) => {
    root.dataset["state"] = st;
    const syncLabel = l ? (l.sync === "word" ? "word-synced" : l.sync === "line" ? "line-synced" : "not time-synced") : "";
    badge.textContent = l ? `Lyrics · ${l.provider} · ${syncLabel}` : "";
    badge.title = l?.sync === "line" && getSettings().lyricsMode === "karaoke" ? "This source times whole lines, so karaoke sweeps each line instead of highlighting individual words." : "";
    const retry = el("button", { type: "button", className: "smania-btn" }, "Try again");
    retry.addEventListener("click", () => view.retry());
    const msg = (h: string, p: string, withRetry = false) => state.replaceChildren(el("div", { className: "sm-ly-state-card" }, el("b", null, h), el("p", null, p), withRetry ? retry : ""));
    state.hidden = false;
    if (st === "loading") state.replaceChildren(el("div", { className: "sm-ly-skeleton", "aria-label": "Loading lyrics" }, el("i"), el("i"), el("i"), el("i")));
    else if (st === "idle") msg("Nothing is playing", "Play a song and its lyrics appear here.");
    else if (st === "none") msg("No lyrics for this song", `Checked ${getSettings().lyricsProviders.map((p) => (p === "spotify" ? "Spotify" : p === "amll" ? "AMLL TTML DB" : "LRCLIB")).join(", ") || "no sources (all turned off in Customize)"}.`, true);
    else if (st === "instrumental") msg("Instrumental", "Nothing to sing along to. Enjoy the music.");
    else if (st === "error") msg("Couldn't load lyrics", "The lyrics sources didn't respond.", true);
    else state.hidden = st === "synced" || st === "unsynced";
    if (st === "unsynced") state.hidden = true;
  };
  const view = mountLyricsView(lines, playback, "page", (ms) => controls.seek(ms), {
    scroller,
    onStatus: showState,
    onFollow: (f) => (resumeBtn.hidden = f),
  });
  resumeBtn.addEventListener("click", () => view.resume());

  // ---------- Wiring ----------
  applySettings();
  renderTrack();
  tick();
  const offSettings = onSettings(applySettings);
  const unsub = playback.subscribe((e) => {
    if (e.type === "track") renderTrack();
    tick();
  });
  const timer = setInterval(tick, 250);
  const queueTimer = setInterval(renderUpNext, 5000);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && cinema && !document.fullscreenElement) leaveCinema();
  };
  window.addEventListener("keydown", onKey);
  return () => {
    clearInterval(timer);
    clearInterval(queueTimer);
    clearTimeout(idleTimer);
    unsub();
    offSettings();
    view.dispose();
    window.removeEventListener("keydown", onKey);
    setCinema(false, false);
    host.classList.remove("is-lyrics-page");
  };
}
