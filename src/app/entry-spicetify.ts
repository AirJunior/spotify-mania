// Spicetify Custom App entry point: mounts the Spotify Mania shell (the whole
// client UI) with Spotify-backed services. Spicetify lazy-loads the app route
// and renders the global `render` (appended by scripts/build.mjs).

import { installErrorCollector } from "./diagnostics.ts";
import { ChartLibrary } from "../charts/chart-library.ts";
import { openChartStore } from "../charts/chart-store.ts";
import { createTestCharts } from "../charts/test-chart.ts";
import { SpotifyLibrary } from "../integration/spicetify/library.ts";
import { SpotifyPlayback } from "../integration/spicetify/spotify-playback.ts";
import { rhythmFromSpotifyAnalysis, trackSummaryFromAnalysis } from "../integration/spicetify/spotify-analysis.ts";
import { SpotifyPlaylistEditor } from "../integration/spicetify/playlist-edit.ts";
import { spotifyPreviewEnv, wireSpotifyPreviewStops } from "../integration/spicetify/preview-source.ts";
import { probeAudioAnalysis, startLiveMonitor, staticChecks, trackSnapshot } from "../integration/spicetify/probe.ts";
import { getPreviewPlayer } from "../preview/preview-player.ts";
import { mountLyrics } from "../lyrics/mount.ts";
import { restoredCount, startDurableStorage } from "../platform/durable.ts";
import { reloadSettings } from "../settings/settings.ts";
import { mountShell } from "../shell/shell.ts";
import { bindPreciseRanges } from "../ui/precise-range.ts";
import type { EnvironmentProbe, NowPlayingSource } from "../ui/game-app.ts";

const nowPlaying: NowPlayingSource = {
  get: () => {
    const t = trackSnapshot();
    return t.uri ? { title: t.name, artist: t.artists, artUrl: t.imageUrl } : null;
  },
  subscribe: (cb) => {
    const handler = () => cb();
    Spicetify.Player?.addEventListener?.("songchange", handler);
    return () => Spicetify.Player?.removeEventListener?.("songchange", handler);
  },
};

const environment: EnvironmentProbe = {
  checks: staticChecks,
  live: startLiveMonitor,
  audioAnalysis: () => probeAudioAnalysis(),
};

// One instance of each service per window, shared by every screen.
const library = new SpotifyLibrary();
const playback = new SpotifyPlayback();
const chartLib = new ChartLibrary(openChartStore(), createTestCharts());

/** Spotify's analysis metadata for any track (no audio is read), mapped for the chart generator. */
async function spotifyAnalysis(uri: string) {
  if (typeof Spicetify.getAudioData !== "function") return null;
  return rhythmFromSpotifyAnalysis(await Spicetify.getAudioData(uri));
}

function AppShell(): unknown {
  const React = Spicetify.React;
  const ref = React.useRef(null) as { current: HTMLElement | null };
  React.useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    installErrorCollector();
    root.classList.add("is-spotify");
    bindPreciseRanges(root.ownerDocument);
    // Settings come back first if Spotify wiped localStorage (platform/durable.ts); then the shell mounts.
    let dispose: (() => void) | null = null;
    let cancelled = false;
    void startDurableStorage().then(() => {
      if (restoredCount() > 0) reloadSettings();
      if (!cancelled) dispose = mount(root);
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);
  return React.createElement("div", { ref, className: "smania-root" });
}

function mount(root: HTMLElement): () => void {
    const preview = getPreviewPlayer(spotifyPreviewEnv);
    wireSpotifyPreviewStops(preview);
    return mountShell(root, {
      playback,
      library,
      preview,
      chartLib,
      history: Spicetify.Platform?.History ?? null,
      architect: { editor: new SpotifyPlaylistEditor(), summary: async (uri: string) => (typeof Spicetify.getAudioData === "function" ? trackSummaryFromAnalysis(await Spicetify.getAudioData(uri)) : null) },
      app: {
        nowPlaying,
        environment,
        spotifyAnalysis,
        lyrics: (host, source) => {
          const view = mountLyrics(host, source, { variant: "game" });
          return () => view.dispose();
        },
      },
    });
}

export default function render(): unknown {
  // Return an element rather than calling AppShell directly so its hooks live
  // in their own component, whatever Spicetify's wrapper does around `render`.
  return Spicetify.React.createElement(AppShell);
}
