// Song information block: artwork, title, artist · album, progress, status.
// Reads only the PlaybackSource interface. Text is updated in place.

import { positionAt, type PlaybackSource, type PlaybackSnapshot } from "../platform/playback.ts";
import { el } from "./dom.ts";

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function statusLabel(s: PlaybackSnapshot): { text: string; kind: "playing" | "paused" | "buffering" | "off" } {
  if (!s.available) return { text: "Spotify unavailable", kind: "off" };
  if (!s.track) return { text: "Nothing playing", kind: "off" };
  if (s.buffering) return { text: "Buffering", kind: "buffering" };
  return s.playing ? { text: "Playing", kind: "playing" } : { text: "Paused", kind: "paused" };
}

/** Mounts a live song info block into `host`. Returns a disposer. */
export function mountSongInfo(host: HTMLElement, source: PlaybackSource, opts: { kicker?: string } = {}): () => void {
  const art = el("div", { className: "smania-si-art" });
  const title = el("div", { className: "smania-si-title" });
  const sub = el("div", { className: "smania-si-sub" });
  const status = el("span", { className: "smania-si-status" });
  const time = el("span", { className: "smania-si-time" });
  const fill = el("i");
  const root = el(
    "div",
    { className: "smania-si" },
    art,
    el(
      "div",
      { className: "smania-si-text" },
      opts.kicker ? el("div", { className: "smania-kicker" }, opts.kicker) : null,
      title,
      sub,
      el("div", { className: "smania-si-bar", "aria-hidden": "true" }, fill),
      el("div", { className: "smania-si-meta" }, status, time),
    ),
  );
  host.replaceChildren(root);

  let artUrl: string | null | undefined;
  const renderStatic = () => {
    const s = source.snapshot();
    const t = s.track;
    if (t?.artUrl !== artUrl) {
      artUrl = t?.artUrl;
      art.replaceChildren(
        artUrl ? el("img", { src: artUrl, alt: "" }) : el("span", { className: "is-sleeve", "aria-hidden": "true" }, (t?.title[0] ?? "♪").toUpperCase()),
      );
    }
    title.textContent = t?.title ?? (s.available ? "Nothing playing" : "Spotify unavailable");
    sub.textContent = t ? [t.artists, t.album].filter(Boolean).join(" · ") : (s.reason ?? "Start a song in Spotify.");
    renderLive();
  };
  const renderLive = () => {
    const s = source.snapshot();
    const st = statusLabel(s);
    if (status.textContent !== st.text) status.textContent = st.text;
    status.dataset["kind"] = st.kind;
    const dur = s.track?.durationMs ?? 0;
    const pos = positionAt(s, performance.now());
    const pct = dur > 0 ? `${((pos / dur) * 100).toFixed(2)}%` : "0%";
    if (fill.style.width !== pct) fill.style.width = pct;
    const tt = dur > 0 ? `${fmt(pos)} / ${fmt(dur)}` : "";
    if (time.textContent !== tt) time.textContent = tt;
  };

  renderStatic();
  const unsub = source.subscribe((e) => {
    if (e.type === "track" || e.type === "availability") renderStatic();
    else renderLive();
  });
  const timer = setInterval(renderLive, 250);
  return () => {
    clearInterval(timer);
    unsub();
    root.remove();
  };
}
