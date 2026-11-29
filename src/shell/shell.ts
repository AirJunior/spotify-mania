// Spotify Mania shell: the whole client UI inside Spotify (navigation, pages,
// player bar) around the game (song select, gameplay, results, charts,
// settings, diagnostics). Spotify's native chrome is hidden by the theme.

import type { ChartLibrary, ChartRecord } from "../charts/chart-library.ts";
import { bindContextMenu, closeContextMenu, copy, openContextMenu, setMenusEnabled } from "../ui/context-menu.ts";
import { UPDATE_NOTICE_EVENT, checkForUpdate, skipVersion, type UpdateNoticeDetail } from "../integration/update-check.ts";
import { APP_VERSION, CHANGELOG_URL, REPO_URL } from "../app/version.ts";
import { getSettings } from "../settings/settings.ts";
import { collectionMenu } from "./menus.ts";
import { album as catalogAlbum, artist as catalogArtist } from "../integration/spicetify/catalog.ts";
import { SpotifyPlaylistEditor } from "../integration/spicetify/playlist-edit.ts";
import type { CatTrack } from "../integration/spicetify/catalog.ts";
import { controls } from "../integration/spicetify/controls.ts";
import type { LibrarySource } from "../integration/spicetify/library.ts";
import type { PlaybackSource } from "../platform/playback.ts";
import type { PreviewPlayer } from "../preview/preview-player.ts";
import { el } from "../ui/dom.ts";
import { logo } from "../ui/logo.ts";
import { queryLibrary } from "../ui/library-model.ts";
import type { LibraryItem } from "../integration/spicetify/library.ts";
import { libraryItems, playRandomFrom } from "./pages.ts";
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
  /** Playlist Architect: playlist editing and per-track analysis summaries (Spotify only). */
  architect?: import("./architect-page.ts").ArchitectDeps;
  /** Everything the embedded game app needs (environment, analysis, lyrics…). */
  app: Omit<GameAppOptions, "chartLibrary" | "onScreen" | "library" | "playback" | "preview">;
}

const NAV: { v: Route["v"]; label: string; key: string }[] = [
  { v: "home", label: "Home", key: "H" },
  { v: "search", label: "Search", key: "/" },
  { v: "library", label: "Library", key: "" },
  { v: "architect", label: "Architect", key: "" },
  { v: "play", label: "Play", key: "" },
  { v: "charts", label: "Charts", key: "" },
  { v: "achievements", label: "Progress", key: "" },
  { v: "lyrics", label: "Lyrics", key: "" },
  { v: "queue", label: "Queue", key: "" },
];
const APP_VIEWS: Partial<Record<Route["v"], AppScreen>> = { play: "select", charts: "charts", achievements: "achievements", settings: "settings", studio: "studio", diagnostics: "diagnostics" };
/** Game-app screens → the shell route that owns them (keeps the nav highlight honest). */
const SCREEN_ROUTE: Record<string, Route["v"]> = { select: "play", game: "play", results: "play", charts: "charts", achievements: "achievements", settings: "settings", calibration: "settings", studio: "studio", diagnostics: "diagnostics" };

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
  // The folder this was installed from (written by scripts/install.mjs), so the command works from any folder.
  const installedFrom = () => {
    const p = (globalThis as { __SMANIA_SOURCE?: unknown }).__SMANIA_SOURCE;
    return typeof p === "string" && p && !/["\r\n]/.test(p) ? p : null;
  };
  const updateCommand = () => (installedFrom() ? `npm run update --prefix "${installedFrom()}"` : "npm run update");
  // Update notice (sidebar; the sidebar is hidden during gameplay, so it never interrupts a run).
  const updateBtn = el("button", { type: "button", className: "sm-update", hidden: true, title: "A newer version of Spotify Mania is available" });
  let updateVersion = "";
  let updatePreview = false;
  const showUpdate = (v: string, preview = false) => {
    updateVersion = v;
    updatePreview = preview;
    updateBtn.replaceChildren(el("span", { className: "sm-update-dot", "aria-hidden": "true" }), el("span", null, preview ? "Update available (preview)" : "Update available"), el("b", null, `v${v}`));
    updateBtn.hidden = false;
  };
  const onUpdateNotice = (e: Event) => {
    const d = (e as CustomEvent<UpdateNoticeDetail>).detail;
    if (d?.version) showUpdate(d.version, !!d.preview);
  };
  window.addEventListener(UPDATE_NOTICE_EVENT, onUpdateNotice);
  updateBtn.addEventListener("click", () => {
    const r = updateBtn.getBoundingClientRect();
    const from = installedFrom();
    openContextMenu(r.right + 6, r.top, [
      // Info line: versions, and where the command runs (a disabled item shows its reason underneath).
      { label: `v${APP_VERSION} → v${updateVersion}${updatePreview ? " (preview)" : ""}`, icon: "↑", disabled: from ? `Installed from ${from}. The copied command works in any terminal; then Spotify restarts by itself.` : "Paste the command in a terminal opened in your spotify-mania folder (where you cloned it), not your user folder." },
      "-",
      { label: `What's new in ${updateVersion}`, icon: "✦", action: () => window.open(CHANGELOG_URL, "_blank", "noopener") },
      { label: "Copy update command", icon: "⧉", hint: from ? "any folder" : "in your folder", action: async () => ctx.toast((await copy(updateCommand())) ? (installedFrom() ? "Copied: paste it into a terminal and press Enter" : "Copied: run it in your spotify-mania folder") : `Run: ${updateCommand()}`) },
      { label: "How to update", icon: "?", action: () => window.open(`${REPO_URL}#updating`, "_blank", "noopener") },
      "-",
      { label: "Remind me later", icon: "◷", action: () => (updateBtn.hidden = true) },
      { label: `Skip ${updateVersion}`, icon: "✕", action: () => ((updateBtn.hidden = true), updatePreview || skipVersion(updateVersion)) },
    ]);
  });
  if (getSettings().updateCheck) {
    void checkForUpdate().then((v) => v && showUpdate(v));
  }
  const spotifySettings = el("button", { type: "button", className: "sm-nav-item is-quiet" }, "Spotify settings");
  spotifySettings.addEventListener("click", () => d.history?.push?.("/preferences"));

  // Sidebar shortcuts: Local Charts, Liked Songs and recent playlists, in their own scroll area.
  const railLists = el("div", { className: "sm-rail-lists", role: "list", "aria-label": "Your playlists" });
  const railListsLabel = el("div", { className: "sm-rail-label" }, "Your music");
  const railIndicator = el("span", { className: "sm-rail-ind", "aria-hidden": "true" });
  /** The main nav item the indicator sits on (playlist shortcuts mark themselves). */
  let indicatorFor: HTMLElement | null = null;
  const listButtons = new Map<string, HTMLButtonElement>();
  const railItems = new Map<string, LibraryItem>();
  const railItem = (key: string, name: string, sub: string, img: string | null, cls: string, onClick: () => void) => {
    const b = el(
      "button",
      { type: "button", className: `sm-rail-list ${cls}`, role: "listitem", title: name },
      img ? el("img", { className: "sm-rail-list-art", src: img, alt: "", loading: "lazy" }) : el("span", { className: "sm-rail-list-art is-sleeve", "aria-hidden": "true" }, cls === "is-local" ? "♫" : cls === "is-liked" ? "♥" : (name[0]?.toUpperCase() ?? "♪")),
      el("span", { className: "sm-rail-list-text" }, el("span", { className: "sm-rail-list-name" }, name), el("span", { className: "sm-rail-list-sub" }, sub)),
    );
    b.addEventListener("click", onClick);
    listButtons.set(key, b);
    b.dataset["key"] = key;
    return b;
  };
  /** Double-click a playlist shortcut: play a random song from it. */
  const randomOnDouble = (b: HTMLButtonElement, it: LibraryItem) => {
    b.title = `${it.name} · double-click to play a random song`;
    b.addEventListener("dblclick", () => void playRandomFrom(ctx, d.library, it));
    return b;
  };
  const fillRailLists = (items: LibraryItem[]) => {
    listButtons.clear();
    railItems.clear();
    for (const it of items) railItems.set(it.uri, it);
    const liked = items.find((i) => i.type === "collection");
    const lists = queryLibrary(items.filter((i) => i.type === "playlist"), { filter: "all", sort: "recents", query: "" }).slice(0, 12);
    railLists.replaceChildren(
      railItem("local", "Local charts", "Song browser", null, "is-local", () => ctx.openLocalCharts()),
      ...(liked ? [randomOnDouble(railItem("liked", liked.name, "Playlist", liked.imageUrl, "is-liked", () => router.go({ v: "liked" })), liked)] : []),
      ...lists.map((it) => randomOnDouble(railItem(it.uri, it.name, it.creator ?? "Playlist", it.imageUrl, "", () => router.go({ v: "playlist", uri: it.uri })), it)),
    );
    highlight(router.route);
  };
  // Right-click a sidebar shortcut: open, play a random song from it, listen in Spotify, copy.
  bindContextMenu(
    railLists,
    (b) => {
      const key = b.dataset["key"] ?? "";
      if (key === "local") return [{ label: "Open Local charts", icon: "◎", action: () => ctx.openLocalCharts() }];
      const it = key === "liked" ? [...railItems.values()].find((i) => i.type === "collection") : railItems.get(key);
      return it ? collectionMenu(ctx, { uri: it.uri, name: it.name, kind: it.type }, { playRandom: () => void playRandomFrom(ctx, d.library, it) }) : null;
    },
    ".sm-rail-list",
  );
  fillRailLists([]);
  libraryItems(d.library).then(fillRailLists, () => {});

  // Resizable sidebar: drag its edge (or focus it and use the arrow keys); double-click resets.
  const railHandle = el("div", { className: "sm-rail-resize", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize sidebar", tabindex: "0", title: "Drag to resize · double-click to reset" });

  const shell = el(
    "div",
    { className: "sm-shell" },
    el("div", { className: "sm-drag", "aria-hidden": "true" }),
    el(
      "nav",
      { className: "sm-rail", "aria-label": "Spotify Mania" },
      railIndicator,
      logo("sm-rail-mark"),
      el("div", { className: "sm-rail-label" }, "Listen"),
      ...NAV.filter((n) => n.v !== "play" && n.v !== "charts" && n.v !== "achievements").map((n) => navItem(n.v, n.label)),
      el("div", { className: "sm-rail-label" }, "Game"),
      ...NAV.filter((n) => n.v === "play" || n.v === "charts" || n.v === "achievements").map((n) => navItem(n.v, n.label)),
      railListsLabel,
      railLists,
      updateBtn,
      navItem("settings", "Settings"),
      navItem("studio", "Studio"),
      navItem("diagnostics", "Diagnostics"),
      spotifySettings,
      classic,
    ),
    railHandle,
    el("main", { className: "sm-main" }, pageHost, appHost),
    playerHost,
    toastEl,
  );
  root.replaceChildren(shell);
  // The frame never scrolls (only pages do); undo any stray scroll of it, e.g. from a
  // scrollIntoView elsewhere, which would push the sidebar and player out of place.
  const pinFrame = (e: Event) => {
    const t = e.target as HTMLElement;
    if (t.scrollTop || t.scrollLeft) t.scrollTo(0, 0);
  };
  for (const n of [shell, shell.querySelector(".sm-main")!]) n.addEventListener("scroll", pinFrame);
  const stopRailResize = mountRailResize(shell, railHandle);

  // Chart counts per track (for list badges), refreshed on navigation.
  const chartCounts = new Map<string, number>();
  const chartsByTrack = new Map<string, ChartRecord[]>();
  const refreshCounts = () =>
    d.chartLib.all().then((recs) => {
      chartCounts.clear();
      chartsByTrack.clear();
      for (const r of recs) {
        const id = r.chart.meta.trackId;
        if (!id) continue;
        chartCounts.set(id, (chartCounts.get(id) ?? 0) + 1);
        chartsByTrack.set(id, [...(chartsByTrack.get(id) ?? []), r]);
      }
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
    openLocalCharts: (chartId?: string) => {
      app.openLocalCharts(chartId);
      if (router.route.v !== "play") router.go({ v: "play" });
    },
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
    chartsFor: (uri) => chartsByTrack.get(uri) ?? [],
    nowPlayingUri: () => d.playback.snapshot().track?.uri ?? null,
    playlists: async () => (await libraryItems(d.library)).filter((i) => i.type === "playlist").map((i) => ({ uri: i.uri, name: i.name })),
    tracksOf: async (uri, kind) => {
      if (kind === "album") return (await catalogAlbum(uri)).tracks.filter((t) => t.playable).map((t) => t.uri);
      if (kind === "artist") return (await catalogArtist(uri)).tracks.filter((t) => t.playable).map((t) => t.uri);
      const list = kind === "collection" ? { id: "liked", name: "Liked Songs", kind: "liked" as const } : { id: uri, uri, name: "", kind: "playlist" as const };
      return (await d.library.tracks(list)).map((t) => t.uri);
    },
    createPlaylist: (name) => (d.architect?.editor ?? new SpotifyPlaylistEditor()).create(name),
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
  /** Marks the current section (and playlist) and slides the indicator to it. */
  function highlight(r: Route | Route["v"]): void {
    const route = typeof r === "string" ? ({ v: r } as Route) : r;
    let active: HTMLElement | null = null;
    for (const [k, b] of navButtons) {
      const on = k === route.v;
      b.setAttribute("aria-current", String(on));
      if (on) active = b;
    }
    const listKey = route.v === "liked" ? "liked" : route.v === "playlist" ? route.uri : null;
    for (const [k, b] of listButtons) b.setAttribute("aria-current", String(k === listKey));
    if (route.v === "liked" || route.v === "playlist") active = listButtons.get(listKey ?? "") ?? null;
    // Playlist shortcuts scroll, so they mark themselves; the indicator follows main sections only.
    indicatorFor = active && !active.closest(".sm-rail-lists") ? active : null;
    placeIndicator();
  }
  function placeIndicator(): void {
    railIndicator.classList.toggle("is-on", !!indicatorFor);
    if (!indicatorFor) return;
    railIndicator.style.transform = `translateY(${indicatorFor.offsetTop}px)`;
    railIndicator.style.height = `${indicatorFor.offsetHeight}px`;
  }
  // Items move when the rail resizes or the playlists load: keep the indicator on its item.
  const railResize = new ResizeObserver(() => placeIndicator());
  railResize.observe(shell.querySelector(".sm-rail")!);
  railResize.observe(railLists);
  setMenusEnabled(() => getSettings().uiMenus);
  const render = (r: Route) => {
    closeContextMenu(false);
    d.preview?.stop();
    highlight(r);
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
    else app.release(); // hidden Studio / Settings / Charts screens don't keep running behind pages
    appHost.hidden = true;
    pageHost.hidden = false;
    disposePage?.();
    pageHost.replaceChildren();
    pageHost.scrollTop = 0;
    const page = PAGES[r.v] ?? PAGES.home!;
    disposePage = page(pageHost, { ctx, library: d.library, playback: d.playback, chartLib: d.chartLib, architect: d.architect ?? null }, r);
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
    window.removeEventListener(UPDATE_NOTICE_EVENT, onUpdateNotice);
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
    railResize.disconnect();
    stopRailResize();
    app.dispose();
    router.dispose();
    root.replaceChildren();
  };
}

// ---------- Sidebar width ----------
const RAIL_KEY = "spotify-mania:sidebar-width";
export const RAIL_MIN = 180;
export const RAIL_MAX = 420;
export const RAIL_DEFAULT = 240;
export const clampRail = (w: number) => Math.round(Math.max(RAIL_MIN, Math.min(RAIL_MAX, Number.isFinite(w) ? w : RAIL_DEFAULT)));

function mountRailResize(shell: HTMLElement, handle: HTMLElement): () => void {
  let width = RAIL_DEFAULT;
  try {
    const v = Number(localStorage.getItem(RAIL_KEY));
    if (v) width = clampRail(v);
  } catch {
    /* default */
  }
  const apply = (w: number, save: boolean) => {
    width = clampRail(w);
    shell.style.setProperty("--sm-rail-w", `${width}px`);
    handle.setAttribute("aria-valuenow", String(width));
    if (save) {
      try {
        localStorage.setItem(RAIL_KEY, String(width));
      } catch {
        /* not persisted */
      }
    }
  };
  handle.setAttribute("aria-valuemin", String(RAIL_MIN));
  handle.setAttribute("aria-valuemax", String(RAIL_MAX));
  apply(width, false);
  let startX = 0;
  let startW = 0;
  const move = (e: PointerEvent) => apply(startW + (e.clientX - startX) / (parseFloat(getComputedStyle(shell).zoom) || 1), false);
  const up = () => {
    shell.classList.remove("is-resizing");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    apply(width, true);
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startX = e.clientX;
    startW = width;
    shell.classList.add("is-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 10;
    if (e.key === "ArrowLeft") apply(width - step, true);
    else if (e.key === "ArrowRight") apply(width + step, true);
    else if (e.key === "Home") apply(RAIL_MIN, true);
    else if (e.key === "End") apply(RAIL_MAX, true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const reset = () => apply(RAIL_DEFAULT, true);
  handle.addEventListener("pointerdown", down);
  handle.addEventListener("keydown", key);
  handle.addEventListener("dblclick", reset);
  return () => {
    up();
    handle.removeEventListener("pointerdown", down);
    handle.removeEventListener("keydown", key);
    handle.removeEventListener("dblclick", reset);
  };
}
