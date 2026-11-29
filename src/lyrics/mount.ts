// Connects the renderer to playback: fetches lyrics for the playing track
// (providers, fallback and cache in integration/lyrics.ts), follows the
// position (pause, seek and track changes come from the playback source),
// applies the lyrics settings and the sync offset.

import { fetchLyrics, type Lyrics } from "../integration/lyrics.ts";
import { positionAt, type PlaybackSource } from "../platform/playback.ts";
import { getSettings, onSettings, type Settings } from "../settings/settings.ts";
import { LyricsRenderer, type RenderGlobals, type Variant } from "./renderer.ts";
import { styleParams } from "./styles.ts";
import { buildTimeline, layersOf, type Item } from "./timeline.ts";

export type LyricsStatus = "idle" | "loading" | "synced" | "unsynced" | "instrumental" | "none";

export interface MountOptions {
  variant: Variant;
  onSeek?(ms: number): void;
  onStatus?(status: LyricsStatus, lyrics: Lyrics | null, items: Item[]): void;
  onFollow?(following: boolean): void;
  /** Layout override (the page passes its own; others use compact rules). */
  centre?: () => boolean;
}

export interface LyricsController {
  renderer: LyricsRenderer;
  resume(): void;
  retry(): void;
  dispose(): void;
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Settings → renderer globals. */
export function globalsFrom(s: Settings, centre: boolean): RenderGlobals {
  const hl = s.lyricsHighlight === "custom" ? s.lyricsColor : s.lyricsHighlight === "album" ? "var(--sm-art-tint, var(--sm-accent, #ffb43d))" : "var(--sm-accent, #ffb43d)";
  return {
    hl,
    inactive: s.lyricsInactive,
    motion: reducedMotion() ? 0 : s.lyricsMotion,
    size: s.lyricsSize,
    translation: s.lyricsTranslation,
    lang: s.lyricsLang,
    roman: s.lyricsRoman,
    bgVocals: s.lyricsBgVocals,
    smooth: s.lyricsScroll === "smooth",
    resumeAfter: s.lyricsResume,
    centre,
  };
}

export function mountLyrics(host: HTMLElement, source: PlaybackSource, opts: MountOptions): LyricsController {
  const r = new LyricsRenderer(host, opts.variant, { ...(opts.onSeek ? { onSeek: opts.onSeek } : {}), ...(opts.onFollow ? { onFollow: opts.onFollow } : {}) });
  let uri: string | null = null;
  let lyrics: Lyrics | null = null;
  let items: Item[] = [];
  let disposed = false;
  let raf = 0;
  let last = 0;
  const minFrame = opts.variant === "page" ? 0 : 30; // the page animates at full rate; small views at ~30 fps

  const apply = () => {
    const s = getSettings();
    r.setStyle(styleParams(s.lyricsStyle, s.lyricsCustom), globalsFrom(s, opts.centre?.() ?? false));
  };

  const status = (st: LyricsStatus) => opts.onStatus?.(st, lyrics, items);

  const load = (fresh = false) => {
    const t = source.snapshot().track;
    if (!t) {
      uri = null;
      lyrics = null;
      items = [];
      r.setContent([]);
      return status("idle");
    }
    if (t.uri === uri && !fresh) return;
    uri = t.uri;
    lyrics = null;
    items = [];
    r.setContent([]);
    status("loading");
    const want = t.uri;
    void fetchLyrics({ title: t.title, artist: t.artists, album: t.album, durationMs: t.durationMs, uri: t.uri }, fetch, { order: getSettings().lyricsProviders, fresh }).then((l) => {
      if (disposed || uri !== want) return;
      lyrics = l;
      if (!l) return status("none");
      if (l.instrumental && !l.synced && !l.plain?.some((x) => x.trim())) return status("instrumental");
      items = buildTimeline(l, t.durationMs);
      if (!items.length) {
        r.setContent([], l.plain);
        return status(l.plain?.some((x) => x.trim()) ? "unsynced" : "none");
      }
      r.setContent(items);
      wake();
      status("synced");
      tick(performance.now());
    });
  };

  const tick = (now: number) => {
    if (!items.length) return;
    const snap = source.snapshot(now);
    r.el.classList.toggle("is-paused", !snap.playing);
    r.frame(positionAt(snap, now) + getSettings().lyricsOffsetMs, now);
  };
  // The loop sleeps while the lyrics can't be seen (mini panel hidden, page in the background)
  // and slows to a few frames a second when paused with nothing moving.
  let sleep = 0;
  const visible = () => !document.hidden && host.isConnected && host.getClientRects().length > 0;
  const loop = (now: number) => {
    raf = 0;
    if (disposed) return;
    if (!visible() || !items.length) {
      sleep = window.setTimeout(() => ((sleep = 0), (raf = requestAnimationFrame(loop))), 500);
      return;
    }
    const playing = source.snapshot(now).playing;
    if (!playing && r.still) {
      tick(now);
      sleep = window.setTimeout(() => ((sleep = 0), (raf = requestAnimationFrame(loop))), 250);
      return;
    }
    raf = requestAnimationFrame(loop);
    if (now - last < minFrame) return;
    last = now;
    tick(now);
  };
  const wake = () => {
    if (disposed || raf) return;
    if (sleep) clearTimeout(sleep);
    sleep = 0;
    raf = requestAnimationFrame(loop);
  };

  apply();
  load();
  const offSettings = onSettings(apply);
  const unsub = source.subscribe((e) => {
    if (e.type === "track") load();
    else tick(performance.now());
    wake(); // play / seek: back to full rate straight away
  });
  raf = requestAnimationFrame(loop);
  return {
    renderer: r,
    resume: () => (r.resume(), wake()),
    retry: () => load(true),
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      if (sleep) clearTimeout(sleep);
      unsub();
      offSettings();
      r.dispose();
    },
  };
}

export { layersOf };
