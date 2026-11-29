// The lyrics page: the shared lyrics engine (lyrics/mount.ts) over an
// artwork-driven backdrop (lyrics/backdrop.ts), in four layouts:
//   Full        song panel (artwork, controls, up next) beside the lyrics
//   Focus       the lyrics alone, the current line centred
//   Immersive   no interface (it fades away while you watch), optional fullscreen
//   Visualiser  immersive, with beat / loudness bars and particles behind the words
// Styles, colours and motion come from the lyrics settings (Studio → Lyrics).

import * as catalog from "../integration/spicetify/catalog.ts";
import { controls } from "../integration/spicetify/controls.ts";
import type { Lyrics } from "../integration/lyrics.ts";
import { positionAt, type PlaybackSource } from "../platform/playback.ts";
import { getSettings, onSettings, patchSettings, type Settings } from "../settings/settings.ts";
import { openStudioAt } from "../customize/studio.ts";
import { mountBackdrop } from "../lyrics/backdrop.ts";
import { mountLyrics, type LyricsStatus } from "../lyrics/mount.ts";
import { STYLES } from "../lyrics/styles.ts";
import { layersOf, type Item } from "../lyrics/timeline.ts";
import { el } from "../ui/dom.ts";
import { art, fmt, type ShellCtx } from "./components.ts";

const LAYOUTS: { id: Settings["lyricsLayout"]; label: string; hint: string }[] = [
  { id: "full", label: "Full", hint: "Song panel and lyrics" },
  { id: "focus", label: "Focus", hint: "Just the lyrics, current line centred" },
  { id: "immersive", label: "Immersive", hint: "No interface; move the mouse to bring it back (Esc to leave)" },
  { id: "visualiser", label: "Visualiser", hint: "Immersive, with beat and loudness visuals (from Spotify's analysis; no audio is read)" },
];
const PROVIDER_NAMES: Record<string, string> = { spotify: "Spotify", amll: "AMLL TTML DB", lrclib: "LRCLIB" };

export function mountLyricsPage(host: HTMLElement, ctx: ShellCtx, playback: PlaybackSource): () => void {
  host.classList.add("is-lyrics-page");
  const shell = host.closest(".sm-shell");

  // ---------- Song panel ----------
  const artBox = el("div", { className: "lxp-art" });
  const title = el("h1", { className: "lxp-title" });
  const sub = el("div", { className: "lxp-sub" });
  const badge = el("div", { className: "lxp-badge" });
  const playBtn = el("button", { type: "button", className: "lxp-play", "aria-label": "Play or pause" });
  const prevBtn = el("button", { type: "button", className: "lxp-ctl", "aria-label": "Previous", title: "Previous" }, "⏮");
  const nextBtn = el("button", { type: "button", className: "lxp-ctl", "aria-label": "Next", title: "Next" }, "⏭");
  const seek = el("input", { type: "range", className: "lxp-seek", min: 0, max: 1000, step: 1, "aria-label": "Seek" });
  const tNow = el("span", { className: "lxp-time" });
  const tEnd = el("span", { className: "lxp-time" });
  const upNext = el("div", { className: "lxp-next" });
  const side = el("aside", { className: "lxp-side" }, artBox, el("div", { className: "lxp-meta" }, title, sub, badge), el("div", { className: "lxp-controls" }, prevBtn, playBtn, nextBtn), el("div", { className: "lxp-seekrow" }, tNow, seek, tEnd), upNext);
  // Small heading for Focus / Immersive (the panel is hidden there).
  const miniArt = el("div", { className: "lxp-mini-art" });
  const miniTitle = el("div", { className: "lxp-mini-title" });
  const miniPlay = el("button", { type: "button", className: "lxp-ctl is-small", "aria-label": "Play or pause" });
  const mini = el("div", { className: "lxp-mini" }, miniArt, miniTitle, miniPlay);

  // ---------- Toolbar ----------
  const styleSel = el("select", { className: "lxp-select", "aria-label": "Lyric style", title: "Lyric style" }, ...STYLES.map((s) => el("option", { value: s.id, title: s.hint }, s.name)), el("option", { value: "custom" }, "Custom"));
  const layouts = el("div", { className: "lxp-seg", role: "group", "aria-label": "Layout" });
  for (const l of LAYOUTS) {
    const b = el("button", { type: "button", "data-layout": l.id, title: l.hint }, l.label);
    b.addEventListener("click", () => setLayout(l.id));
    layouts.append(b);
  }
  const tog = (label: string, title: string, key: "lyricsTranslation" | "lyricsRoman" | "lyricsBgVocals") => {
    const b = el("button", { type: "button", className: "lxp-chip", title, hidden: true }, label);
    b.addEventListener("click", () => patchSettings({ [key]: !getSettings()[key] } as Partial<Settings>));
    return b;
  };
  const trBtn = tog("Translation", "Show the translation the source provides", "lyricsTranslation");
  const roBtn = tog("Romanisation", "Show romanised lyrics from the source", "lyricsRoman");
  const bgBtn = tog("Backing vocals", "Show background vocals", "lyricsBgVocals");
  const offMinus = el("button", { type: "button", className: "lxp-chip", title: "Lyrics earlier (−100 ms)", "aria-label": "Lyrics earlier" }, "−");
  const offPlus = el("button", { type: "button", className: "lxp-chip", title: "Lyrics later (+100 ms)", "aria-label": "Lyrics later" }, "+");
  const offVal = el("button", { type: "button", className: "lxp-chip is-val", title: "Sync offset · click to reset" });
  const shiftOffset = (d: number) => patchSettings({ lyricsOffsetMs: Math.max(-3000, Math.min(3000, getSettings().lyricsOffsetMs + d)) });
  offMinus.addEventListener("click", () => shiftOffset(-100));
  offPlus.addEventListener("click", () => shiftOffset(100));
  offVal.addEventListener("click", () => patchSettings({ lyricsOffsetMs: 0 }));
  const fsBtn = el("button", { type: "button", className: "lxp-chip", title: "Fullscreen" }, "⛶");
  const customize = el("button", { type: "button", className: "lxp-chip", title: "Customize the lyrics (Studio)" }, "Customize");
  const bar = el("div", { className: "lxp-bar" }, styleSel, layouts, el("span", { className: "lxp-sp" }), trBtn, roBtn, bgBtn, el("span", { className: "lxp-sync", title: "Sync offset" }, offMinus, offVal, offPlus), fsBtn, customize);

  // ---------- Main ----------
  const lyricsHost = el("div", { className: "lxp-lyrics" });
  const state = el("div", { className: "lxp-state", role: "status", "aria-live": "polite" });
  const resumeBtn = el("button", { type: "button", className: "lxp-resume", hidden: true }, "↓  Back to the current line");
  const exitBtn = el("button", { type: "button", className: "lxp-exit", title: "Leave (Esc)" }, "✕  Exit");
  const main = el("section", { className: "lxp-main" }, bar, mini, lyricsHost, state, resumeBtn);
  const root = el("div", { className: "lxp" }, side, main, exitBtn);
  host.append(root);
  const backdrop = mountBackdrop(root, playback, { effects: () => getSettings().lyricsEffects, visualiser: () => getSettings().lyricsLayout === "visualiser" });

  // ---------- Layout / immersive ----------
  let immersive = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const wake = () => {
    root.classList.remove("is-idle");
    clearTimeout(idleTimer);
    if (immersive) idleTimer = setTimeout(() => root.classList.add("is-idle"), 2600);
  };
  const setImmersive = (on: boolean) => {
    if (on === immersive) return;
    immersive = on;
    root.classList.toggle("is-immersive", on);
    shell?.classList.toggle("is-cinema", on);
    if (on) wake();
    else {
      clearTimeout(idleTimer);
      root.classList.remove("is-idle");
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
    }
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void root.requestFullscreen?.().catch(() => {}); // not every client allows it; immersive still hides the interface
  };
  function setLayout(l: Settings["lyricsLayout"]): void {
    patchSettings({ lyricsLayout: l });
    if ((l === "immersive" || l === "visualiser") && getSettings().lyricsFullscreen && !document.fullscreenElement) void root.requestFullscreen?.().catch(() => {});
  }
  const leave = () => patchSettings({ lyricsLayout: "full" });
  exitBtn.addEventListener("click", leave);
  fsBtn.addEventListener("click", fullscreen);
  root.addEventListener("pointermove", wake, { passive: true });
  styleSel.addEventListener("change", () => patchSettings({ lyricsStyle: styleSel.value as Settings["lyricsStyle"] }));
  customize.addEventListener("click", () => {
    openStudioAt("lyrics");
    ctx.router.go({ v: "studio" });
  });

  // ---------- Lyrics ----------
  let layers = { translation: [] as string[], roman: false, bg: false, duet: false, words: false };
  const showState = (st: LyricsStatus, l: Lyrics | null, items: Item[]) => {
    root.dataset["state"] = st;
    layers = layersOf(items);
    const sync = l ? (l.sync === "word" ? "word-synced" : l.sync === "line" ? "line-synced" : "not time-synced") : "";
    badge.textContent = l ? `${l.provider} · ${sync}${layers.duet ? " · duet" : ""}` : "";
    badge.title = l?.sync === "line" ? "This source times whole lines, so lines sweep instead of highlighting individual words." : l?.sync === "none" ? "This source has no timing; scroll to read along." : "";
    syncToolbar();
    const retry = el("button", { type: "button", className: "smania-btn" }, "Try again");
    retry.addEventListener("click", () => view.retry());
    const card = (h: string, p: string, withRetry = false) => state.replaceChildren(el("div", { className: "lxp-card" }, el("b", null, h), el("p", null, p), withRetry ? retry : ""));
    state.hidden = st === "synced" || st === "unsynced";
    if (st === "loading") state.replaceChildren(el("div", { className: "lxp-skeleton", "aria-label": "Loading lyrics" }, el("i"), el("i"), el("i"), el("i")));
    else if (st === "idle") card("Nothing is playing", "Play a song and its lyrics appear here.");
    else if (st === "none") card("No lyrics for this song", `Checked ${getSettings().lyricsProviders.map((p) => PROVIDER_NAMES[p] ?? p).join(", ") || "no sources (all turned off in Studio → Lyrics)"}.`, true);
    else if (st === "instrumental") card("Instrumental", "Nothing to sing along to. Enjoy the music.");
  };
  const view = mountLyrics(lyricsHost, playback, {
    variant: "page",
    onSeek: (ms) => controls.seek(Math.max(0, ms - getSettings().lyricsOffsetMs)),
    onStatus: showState,
    onFollow: (f) => (resumeBtn.hidden = f),
    centre: () => getSettings().lyricsLayout !== "full",
  });
  resumeBtn.addEventListener("click", () => view.resume());

  function syncToolbar(): void {
    const s = getSettings();
    trBtn.hidden = !layers.translation.length;
    roBtn.hidden = !layers.roman;
    bgBtn.hidden = !layers.bg;
    trBtn.setAttribute("aria-pressed", String(s.lyricsTranslation));
    roBtn.setAttribute("aria-pressed", String(s.lyricsRoman));
    bgBtn.setAttribute("aria-pressed", String(s.lyricsBgVocals));
    offVal.textContent = s.lyricsOffsetMs ? `${s.lyricsOffsetMs > 0 ? "+" : ""}${(s.lyricsOffsetMs / 1000).toFixed(1)}s` : "Sync";
  }

  // ---------- Settings → page ----------
  const applySettings = () => {
    const s = getSettings();
    root.dataset["layout"] = s.lyricsLayout;
    root.dataset["style"] = s.lyricsStyle;
    root.classList.toggle("no-side", !s.lyricsArtwork);
    root.style.setProperty("--lxp-blur", `${s.lyricsBlur}px`);
    root.style.setProperty("--lxp-dim", String(s.lyricsDim));
    styleSel.value = s.lyricsStyle;
    for (const b of layouts.querySelectorAll<HTMLElement>("button")) b.setAttribute("aria-pressed", String(b.dataset["layout"] === s.lyricsLayout));
    setImmersive(s.lyricsLayout === "immersive" || s.lyricsLayout === "visualiser");
    backdrop.refresh();
    syncToolbar();
  };

  // ---------- Now playing ----------
  let lastUri: string | null = null;
  let dragging = false;
  const renderTrack = () => {
    const t = playback.snapshot().track;
    if (t?.uri === lastUri) return;
    lastUri = t?.uri ?? null;
    artBox.replaceChildren(art(t?.artUrl ?? null, "lxp-cover", t?.title ?? "♪"));
    miniArt.replaceChildren(art(t?.artUrl ?? null, "lxp-mini-cover", t?.title ?? "♪"));
    title.textContent = t?.title ?? "Nothing playing";
    sub.textContent = [t?.artists, t?.album].filter(Boolean).join(" · ");
    miniTitle.replaceChildren(el("b", null, t?.title ?? ""), el("span", null, t?.artists ?? ""));
    if (lastUri && typeof root.animate === "function" && getSettings().lyricsMotion > 0) artBox.animate([{ opacity: 0, transform: "scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
    renderUpNext();
  };
  const renderUpNext = () => {
    const next = catalog.queue().slice(0, 3);
    upNext.replaceChildren(
      ...(next.length
        ? [el("div", { className: "lxp-next-h" }, "Up next"), ...next.map((n) => {
            const b = el("button", { type: "button", className: "lxp-next-row" }, art(n.artUrl, "lxp-next-art", n.title), el("span", null, el("b", null, n.title), el("i", null, n.artists)));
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
    const glyph = snap.playing ? "❚❚" : "▶";
    playBtn.textContent = glyph;
    miniPlay.textContent = glyph;
    playBtn.setAttribute("aria-label", snap.playing ? "Pause" : "Play");
    if (!dragging) seek.value = String(dur ? Math.round((pos / dur) * 1000) : 0);
    tNow.textContent = fmt(dragging ? (Number(seek.value) / 1000) * dur : pos);
    tEnd.textContent = dur ? fmt(dur) : "0:00";
  };
  playBtn.addEventListener("click", () => controls.togglePlay());
  miniPlay.addEventListener("click", () => controls.togglePlay());
  prevBtn.addEventListener("click", () => controls.back());
  nextBtn.addEventListener("click", () => controls.next());
  seek.addEventListener("input", () => (dragging = true));
  seek.addEventListener("change", () => {
    const dur = playback.snapshot().track?.durationMs ?? 0;
    controls.seek((Number(seek.value) / 1000) * dur);
    dragging = false;
    view.resume();
  });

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
    if (e.key === "Escape" && immersive && !document.fullscreenElement) leave();
  };
  window.addEventListener("keydown", onKey);
  return () => {
    clearInterval(timer);
    clearInterval(queueTimer);
    clearTimeout(idleTimer);
    unsub();
    offSettings();
    view.dispose();
    backdrop.dispose();
    window.removeEventListener("keydown", onKey);
    setImmersive(false);
    host.classList.remove("is-lyrics-page");
  };
}
