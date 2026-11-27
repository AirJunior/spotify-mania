// Spotify Mania shell: the whole client UI inside Spotify (navigation, pages,
// player bar) around the game (song select, gameplay, results, charts,
// settings, diagnostics). Spotify's native chrome is hidden by the theme.

import type { ChartLibrary } from "../charts/chart-library.ts";
import type { CatTrack } from "../integration/spicetify/catalog.ts";
import { controls } from "../integration/spicetify/controls.ts";
import type { LibrarySource } from "../integration/spicetify/library.ts";
import type { PlaybackSource } from "../platform/playback.ts";
import type { PreviewPlayer } from "../preview/preview-player.ts";
import { el } from "../ui/dom.ts";
import { logo } from "../ui/logo.ts";
import { mountGameApp, type AppScreen, type GameAppOptions } from "../ui/game-app.ts";
import type { ShellCtx } from "./components.ts";
import { PAGES } from "./pages.ts";
import { mountArtTint } from "./art-tint.ts";
import { mountBackground } from "../customize/backgrounds.ts";
import { mountMusicPulse, pulseFromChart } from "./music-pulse.ts";
import { mountPlayerBar } from "./player-bar.ts";
import { Router, type Route } from "./router.ts";

export interface ShellDeps {
  playback: PlaybackSource;
  library: LibrarySource;
  preview: PreviewPlayer | null;
  chartLib: ChartLibrary;
  /** Spotify's history: only used to open Spotify's own settings and Classic mode. */
  history: { push?: (p: string) => void } | null;
  /** Everything the embedded game app needs (environment, analysis, lyrics…). */
  app: Omit<GameAppOptions, "chartLibrary" | "onScreen" | "library" | "playback" | "preview">;
}

const NAV: { v: Route["v"]; label: string; key: string }[] = [
  { v: "home", label: "Home", key: "H" },
  { v: "search", label: "Search", key: "/" },
  { v: "library", label: "Library", key: "" },
  { v: "play", label: "Play", key: "" },
  { v: "charts", label: "Charts", key: "" },
  { v: "lyrics", label: "Lyrics", key: "" },
  { v: "queue", label: "Queue", key: "" },
];
const APP_VIEWS: Partial<Record<Route["v"], AppScreen>> = { play: "select", charts: "charts", settings: "settings", studio: "studio", diagnostics: "diagnostics" };
/** Game-app screens → the shell route that owns them (keeps the nav highlight honest). */
const SCREEN_ROUTE: Record<string, Route["v"]> = { select: "play", game: "play", results: "play", charts: "charts", settings: "settings", calibration: "settings", studio: "studio", diagnostics: "diagnostics" };

export function mountShell(root: HTMLElement, d: ShellDeps): () => void {
  const router = new Router();
  const pending = router.takePending();
  if (pending) router.go(pending);
  const pageHost = el("div", { className: "sm-page" });
  const appHost = el("div", { className: "sm-apphost" });
  const playerHost = el("footer", { className: "sm-player" });
  const toastEl = el("div", { className: "sm-toast", role: "status", "aria-live": "polite" });
  const navButtons = new Map<string, HTMLButtonElement>();
  const navItem = (v: Route["v"], label: string) => {
    const b = el("button", { type: "button", className: "sm-nav-item", "data-v": v, title: label }, label);
    b.addEventListener("click", () => (v === "lyrics" || v === "queue" ? router.toggle(v) : router.go({ v } as Route)));
    navButtons.set(v, b);
    return b;
  };
  const classic = el("button", { type: "button", className: "sm-nav-item is-quiet", title: "Switch to Spotify's regular interface (switch back from its top bar)" }, "Classic Spotify");
  classic.addEventListener("click", () => {
    // With the theme installed, it owns the mode: ask it to switch (it also
    // navigates to Spotify's home). Without the theme, just leave the app.
    const themed = document.documentElement.classList.contains("smania-theme") || document.documentElement.classList.contains("smania-regular");
    if (themed) window.dispatchEvent(new CustomEvent("smania:set-mode", { detail: "regular" }));
    else d.history?.push?.("/");
  });
  const spotifySettings = el("button", { type: "button", className: "sm-nav-item is-quiet" }, "Spotify settings");
  spotifySettings.addEventListener("click", () => d.history?.push?.("/preferences"));

  const shell = el(
    "div",
    { className: "sm-shell" },
    el("div", { className: "sm-drag", "aria-hidden": "true" }),
    el(
      "nav",
      { className: "sm-rail", "aria-label": "Spotify Mania" },
      logo("sm-rail-mark"),
      el("div", { className: "sm-rail-label" }, "Listen"),
      ...NAV.filter((n) => n.v !== "play" && n.v !== "charts").map((n) => navItem(n.v, n.label)),
      el("div", { className: "sm-rail-label" }, "Game"),
      ...NAV.filter((n) => n.v === "play" || n.v === "charts").map((n) => navItem(n.v, n.label)),
      el("div", { className: "sm-rail-spacer" }),
      navItem("settings", "Settings"),
      navItem("studio", "Studio"),
      navItem("diagnostics", "Diagnostics"),
      spotifySettings,
      classic,
    ),
    el("main", { className: "sm-main" }, pageHost, appHost),
    playerHost,
    toastEl,
  );
  root.replaceChildren(shell);

  // Chart counts per track (for list badges), refreshed on navigation.
  const chartCounts = new Map<string, number>();
  const refreshCounts = () =>
    d.chartLib.all().then((recs) => {
      chartCounts.clear();
      for (const r of recs) if (r.chart.meta.trackId) chartCounts.set(r.chart.meta.trackId, (chartCounts.get(r.chart.meta.trackId) ?? 0) + 1);
    });

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let appScreen = "select";
  const app = mountGameApp(appHost, {
    ...d.app,
    library: d.library,
    playback: d.playback,
    ...(d.preview ? { preview: d.preview } : {}),
    chartLibrary: d.chartLib,
    onScreen: (name) => {
      appScreen = name;
      const v = SCREEN_ROUTE[name];
      if (v && v !== router.route.v && APP_VIEWS[router.route.v]) {
        router.replace({ v } as Route);
        highlight(v);
      }
      shell.classList.toggle("is-playing", name === "game");
      if (name === "results" || name === "select") void refreshCounts();
    },
  });

  const ctx: ShellCtx = {
    router,
    playInMania: (listName: string, tracks: CatTrack[], focusUri?: string, contextUri?: string) => {
      app.openTrackList(listName, tracks, focusUri, contextUri);
      if (router.route.v !== "play") router.go({ v: "play" });
    },
    listen: (uri, contextUri) => {
      controls.play(uri, contextUri).catch((e: unknown) => ctx.toast(`Couldn't play: ${e instanceof Error ? e.message : String(e)}`, true));
    },
    enqueue: (uri) => {
      controls
        .addToQueue(uri)
        .then(() => ctx.toast("Added to queue"))
        .catch((e: unknown) => ctx.toast(`Couldn't add to queue: ${e instanceof Error ? e.message : String(e)}`, true));
    },
    chartCount: (uri) => chartCounts.get(uri) ?? 0,
    preview: d.preview,
    toast: (msg, error = false) => {
      toastEl.textContent = msg;
      toastEl.classList.toggle("is-error", error);
      toastEl.classList.add("is-on");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove("is-on"), 2600);
    },
  };

  const stopPlayer = mountPlayerBar(playerHost, d.playback, ctx);
  // Beat/loudness-reactive accents from Spotify analysis metadata (no audio is read).
  const stopPulse = mountMusicPulse(shell, d.playback, d.app.spotifyAnalysis, async (uri) => {
    for (const r of await d.chartLib.all()) {
      if (r.chart.meta.trackId !== uri) continue;
      const est = pulseFromChart(r.chart);
      if (est) return est;
    }
    return null;
  });
  // Faint background glows take a colour from the playing song's cover.
  const stopTint = mountArtTint(shell, d.playback);
  // Client-wide background from the look (menus layer, which inherits the global one).
  const stopBg = mountBackground(shell, "menus");
  let disposePage: (() => void) | void;
  function highlight(v: Route["v"]): void {
    for (const [k, b] of navButtons) b.setAttribute("aria-current", String(k === v));
  }
  const render = (r: Route) => {
    d.preview?.stop();
    highlight(r.v);
    const appView = APP_VIEWS[r.v];
    if (appView) {
      disposePage?.();
      disposePage = undefined;
      pageHost.replaceChildren();
      pageHost.hidden = true;
      appHost.hidden = false;
      // Keep the current game/song-select state when returning to Play.
      if (!(appView === "select" && (appScreen === "select" || appScreen === "game" || appScreen === "results"))) app.show(appView);
      return;
    }
    if (appScreen === "game") app.show("select"); // leaving a game ends it
    appHost.hidden = true;
    pageHost.hidden = false;
    disposePage?.();
    pageHost.replaceChildren();
    pageHost.scrollTop = 0;
    const page = PAGES[r.v] ?? PAGES.home!;
    disposePage = page(pageHost, { ctx, library: d.library, playback: d.playback, chartLib: d.chartLib }, r);
  };
  const unsub = router.subscribe(render);
  void refreshCounts().then(() => render(router.route));

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || appScreen === "game" || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === "/" && !APP_VIEWS[router.route.v]) {
      e.preventDefault();
      router.go({ v: "search" });
    }
  };
  window.addEventListener("keydown", onKey);
  // Mouse back/forward buttons, and deep links the theme hands over later.
  const onMouse = (e: MouseEvent) => {
    if (appScreen === "game") return;
    if (e.button === 3) (e.preventDefault(), router.back());
    if (e.button === 4) (e.preventDefault(), router.forward());
  };
  window.addEventListener("mouseup", onMouse);
  const pendingTimer = setInterval(() => {
    const r = router.takePending();
    if (r) router.go(r);
  }, 500);

  return () => {
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("mouseup", onMouse);
    clearInterval(pendingTimer);
    clearTimeout(toastTimer);
    unsub();
    disposePage?.();
    stopPlayer();
    stopPulse();
    stopTint();
    stopBg();
    app.dispose();
    router.dispose();
    root.replaceChildren();
  };
}
