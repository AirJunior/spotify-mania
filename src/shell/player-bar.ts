// The shell's now-playing bar (replaces Spotify's native bar; uses Spotify's
// own playback engine through Spicetify.Player).

import type { CatTrack } from "../integration/spicetify/catalog.ts";
import { controls } from "../integration/spicetify/controls.ts";
import { positionAt, type PlaybackSource } from "../platform/playback.ts";
import { el } from "../ui/dom.ts";
import { getSettings, onSettings, patchSettings } from "../settings/settings.ts";
import { mountLyrics, type LyricsController } from "../lyrics/mount.ts";
import { art, fmt, type ShellCtx } from "./components.ts";

export function mountPlayerBar(host: HTMLElement, source: PlaybackSource, ctx: ShellCtx): () => void {
  const artBox = el("div", { className: "sm-pb-art" });
  const title = el("button", { type: "button", className: "sm-pb-title sm-link" });
  const artist = el("div", { className: "sm-pb-artist" });
  const like = el("button", { type: "button", className: "sm-pb-icon", title: "Save to Liked Songs", "aria-label": "Like" }, "♡");
  const shuffle = el("button", { type: "button", className: "sm-pb-icon", title: "Shuffle", "aria-label": "Shuffle" }, "⇄");
  const prev = el("button", { type: "button", className: "sm-pb-icon", title: "Previous", "aria-label": "Previous" }, "⏮");
  const playPause = el("button", { type: "button", className: "sm-pb-play", "aria-label": "Play or pause" });
  const next = el("button", { type: "button", className: "sm-pb-icon", title: "Next", "aria-label": "Next" }, "⏭");
  const repeat = el("button", { type: "button", className: "sm-pb-icon", title: "Repeat", "aria-label": "Repeat" }, "↻");
  const seek = el("input", { type: "range", className: "sm-pb-seek", min: 0, max: 1000, step: 1, "aria-label": "Seek" });
  const tNow = el("span", { className: "sm-pb-time" });
  const tEnd = el("span", { className: "sm-pb-time" });
  const playChart = el("button", { type: "button", className: "smania-btn is-play sm-pb-chart" }, "Play chart");
  const lyricsBtn = el("button", { type: "button", className: "sm-pb-text" }, "Lyrics");
  const queueBtn = el("button", { type: "button", className: "sm-pb-text" }, "Queue");
  const miniBtn = el("button", { type: "button", className: "sm-pb-icon sm-pb-mini", title: "Lyrics while you listen (small panel above the player)", "aria-label": "Mini lyrics" }, "♪");
  const volume = el("input", { type: "range", className: "sm-pb-vol", min: 0, max: 100, step: 1, "aria-label": "Volume" });

  const eq = el("span", { className: "smania-eq sm-pb-eq", "aria-hidden": "true" }, el("i"), el("i"), el("i"));
  const bar = el(
    "div",
    { className: "sm-pb" },
    el("div", { className: "sm-pb-left" }, artBox, el("div", { className: "sm-pb-meta" }, title, artist), eq, like),
      el("div", { className: "sm-pb-center" }, el("div", { className: "sm-pb-buttons" }, shuffle, prev, playPause, next, repeat), el("div", { className: "sm-pb-seekrow" }, tNow, seek, tEnd)),
      el("div", { className: "sm-pb-right" }, playChart, miniBtn, lyricsBtn, queueBtn, volume),
  );
  host.append(bar);

  // ---------- Mini lyrics: the same engine as the lyrics page, two lines above the player ----------
  const miniPanel = el("button", { type: "button", className: "lxm", hidden: true, title: "Open the lyrics page" });
  host.append(miniPanel);
  let miniView: LyricsController | null = null;
  let miniHasLyrics = false;
  const syncMini = () => {
    const want = getSettings().lyricsPlayer;
    miniBtn.classList.toggle("is-on", want);
    if (want && !miniView) {
      miniView = mountLyrics(miniPanel, source, { variant: "mini", onStatus: (st) => ((miniHasLyrics = st === "synced"), placeMini()) });
    } else if (!want && miniView) {
      miniView.dispose();
      miniView = null;
      miniHasLyrics = false;
    }
    placeMini();
  };
  const placeMini = () => {
    const onPage = !!document.querySelector(".is-lyrics-page, .sm-studio") || !!document.querySelector(".sm-shell.is-playing");
    const show = !!miniView && miniHasLyrics && !onPage;
    if (miniPanel.hidden === show) miniPanel.hidden = !show;
  };
  miniPanel.addEventListener("click", () => ctx.router.toggleLyrics());
  miniBtn.addEventListener("click", () => patchSettings({ lyricsPlayer: !getSettings().lyricsPlayer }));
  const offMini = onSettings(syncMini);
  syncMini();

  /** Marks rows of the playing track anywhere in the shell (song lists and the song wheel). */
  let markedUri: string | null = null;
  const markNowPlaying = (uri: string | null) => {
    if (uri !== markedUri) {
      for (const n of document.querySelectorAll(".is-now[data-uri]")) n.classList.remove("is-now");
      markedUri = uri;
    }
    if (uri) for (const n of document.querySelectorAll(`[data-uri="${CSS.escape(uri)}"]:not(.is-now)`)) n.classList.add("is-now");
  };

  let dragging = false;
  let lastUri: string | null = null;
  const current = (): CatTrack | null => {
    const t = source.snapshot().track;
    return t ? { uri: t.uri, title: t.title, artists: t.artists, artistUris: [], album: t.album ?? "", albumUri: null, artUrl: t.artUrl, durationMs: t.durationMs, playable: true } : null;
  };

  const setText = (n: HTMLElement, t: string) => {
    if (n.textContent !== t) n.textContent = t;
  };
  const setOn = (n: HTMLElement, on: boolean) => {
    if (n.classList.contains("is-on") !== on) n.classList.toggle("is-on", on);
  };
  const render = () => {
    // Hidden during gameplay: skip DOM work so the game has the frame to itself.
    if (bar.closest(".sm-shell.is-playing")) return;
    const s = source.snapshot();
    const t = s.track;
    if (t?.uri !== lastUri) {
      lastUri = t?.uri ?? null;
      artBox.replaceChildren(art(t?.artUrl ?? null, "sm-pb-img", t?.title ?? "♪"));
      title.textContent = t?.title ?? (s.available ? "Nothing playing" : "Spotify unavailable");
      // Artists are links (as in Spotify), when the player gives their uris.
      const list = t?.artistList?.filter((a) => a.uri.startsWith("spotify:artist:")) ?? [];
      if (list.length) {
        artist.replaceChildren();
        list.forEach((a, i) => {
          if (i) artist.append(", ");
          const b = el("button", { type: "button", className: "sm-link sm-pb-artist-link", title: `Go to ${a.name}` }, a.name);
          b.addEventListener("click", () => ctx.router.go({ v: "artist", uri: a.uri }));
          artist.append(b);
        });
      } else artist.textContent = t?.artists ?? "";
      playChart.disabled = !t || t.isLocal;
    }
    setText(playPause, s.playing ? "❚❚" : "▶");
    playPause.setAttribute("aria-label", s.playing ? "Pause" : "Play");
    if (bar.classList.contains("is-playing") !== s.playing) bar.classList.toggle("is-playing", s.playing);
    markNowPlaying(t?.uri ?? null);
    const liked = controls.liked();
    setText(like, liked ? "♥" : "♡");
    setOn(like, liked);
    setOn(shuffle, controls.shuffle());
    const rep = controls.repeat();
    setOn(repeat, rep > 0);
    setText(repeat, rep === 2 ? "↻¹" : "↻");
    const dur = t?.durationMs ?? 0;
    const pos = positionAt(s, performance.now());
    if (!dragging) seek.value = String(dur ? Math.round((pos / dur) * 1000) : 0);
    setText(tNow, fmt(dragging ? (Number(seek.value) / 1000) * dur : pos));
    setText(tEnd, dur ? fmt(dur) : "0:00");
    if (document.activeElement !== volume) volume.value = String(Math.round(controls.volume() * 100));
  };

  playPause.addEventListener("click", () => controls.togglePlay());
  next.addEventListener("click", () => controls.next());
  prev.addEventListener("click", () => controls.back());
  shuffle.addEventListener("click", () => controls.toggleShuffle());
  repeat.addEventListener("click", () => controls.toggleRepeat());
  like.addEventListener("click", () => controls.toggleLike());
  seek.addEventListener("input", () => (dragging = true));
  seek.addEventListener("change", () => {
    const dur = source.snapshot().track?.durationMs ?? 0;
    controls.seek((Number(seek.value) / 1000) * dur);
    dragging = false;
  });
  volume.addEventListener("input", () => controls.setVolume(Number(volume.value) / 100));
  title.addEventListener("click", () => ctx.router.toggleLyrics());
  lyricsBtn.addEventListener("click", () => ctx.router.toggleLyrics());
  queueBtn.addEventListener("click", () => ctx.router.toggle("queue"));
  playChart.addEventListener("click", () => {
    const t = current();
    if (t) ctx.playInMania("Now playing", [t], t.uri);
  });

  const unsub = source.subscribe(() => render());
  const timer = setInterval(() => (render(), placeMini()), 250);
  render();
  return () => {
    clearInterval(timer);
    offMini();
    miniView?.dispose();
    unsub();
    host.replaceChildren();
  };
}
