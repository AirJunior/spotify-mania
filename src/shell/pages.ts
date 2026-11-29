// Shell pages. Each mounts into a host and returns a disposer. All song
// listings use the shared trackList, so every page launches gameplay the same way.

import { groupBySong, type ChartLibrary, type ChartRecord } from "../charts/chart-library.ts";
import { chartStars, fmtStars, starBand } from "../charts/rating.ts";
import { allRecords, bestFor } from "../ui/best-scores.ts";
import { artFor, rememberArt } from "../ui/art-cache.ts";
import * as catalog from "../integration/spicetify/catalog.ts";
import type { CatEntity, CatTrack } from "../integration/spicetify/catalog.ts";
import type { LibraryItem, LibrarySource, LibraryTrack } from "../integration/spicetify/library.ts";
import type { PlaybackSource } from "../platform/playback.ts";
import { el } from "../ui/dom.ts";
import { TYPE_LABELS, queryLibrary } from "../ui/library-model.ts";
import { art, button, entityStrip, pageHead, status, trackList, type ShellCtx } from "./components.ts";
import { mountLyricsPage } from "./lyrics-page.ts";
import { mountArchitect, type ArchitectDeps } from "./architect-page.ts";
import { bindContextMenu } from "../ui/context-menu.ts";
import { chartCardMenu, collectionMenu } from "./menus.ts";
import { canEditPlaylist, moveInQueue, queueCaps, queuedItems } from "../integration/spicetify/queue.ts";
import type { RowReorder } from "./components.ts";
import { moveItem } from "../ui/selection.ts";
import { addSnapshot } from "../architect/store.ts";
import type { ArchTrack } from "../architect/model.ts";
import type { Route } from "./router.ts";
import { browseState, libraryControls } from "../ui/library-controls.ts";
import { likedContextUri } from "../integration/spicetify/controls.ts";
import { fmtSaves, fmtTotal, playlistDetails, type PlaylistDetails } from "../integration/spicetify/playlist-meta.ts";

export interface PageDeps {
  /** Playlist Architect (Spotify only). */
  architect?: ArchitectDeps | null;
  ctx: ShellCtx;
  library: LibrarySource;
  playback: PlaybackSource;
  chartLib: ChartLibrary;
}

type Page = (host: HTMLElement, deps: PageDeps, route: Route) => (() => void) | void;

const toCat = (t: LibraryTrack): CatTrack => ({ ...t, artistUris: [], albumUri: null, playable: true });

/**
 * Double-click on a playlist, album or Liked Songs: start a random song from it
 * in Spotify (inside that list, so playback continues through it) and open song
 * select on the list, focused on that song.
 */
/**
 * Click opens, double-click does something else. Opening navigates away, which
 * would swallow the second click, so a single click waits briefly first.
 */
function singleOrDouble(node: HTMLElement, single: () => void, double: () => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  node.addEventListener("click", (e) => {
    clearTimeout(timer);
    if (e.detail >= 2) return double();
    timer = setTimeout(single, 240);
  });
}

export async function playRandomFrom(ctx: ShellCtx, library: LibrarySource, it: Pick<LibraryItem, "uri" | "name" | "type">): Promise<void> {
  try {
    let tracks: CatTrack[];
    let contextUri: string | undefined = it.uri;
    if (it.type === "album") tracks = (await catalog.album(it.uri)).tracks;
    else if (it.type === "collection") {
      tracks = (await library.tracks({ id: "liked", name: it.name, kind: "liked" })).map(toCat);
      contextUri = likedContextUri();
    } else tracks = (await library.tracks({ id: it.uri, uri: it.uri, name: it.name, kind: "playlist" })).map(toCat);
    const playable = tracks.filter((t) => t.playable);
    if (!playable.length) return ctx.toast(`“${it.name}” has no songs to play.`);
    const pick = playable[Math.floor(Math.random() * playable.length)]!;
    ctx.listen(pick.uri, contextUri);
    ctx.playInMania(it.name, tracks, pick.uri, contextUri);
    ctx.toast(`Random from ${it.name}: ${pick.title}`);
  } catch (e) {
    ctx.toast(`Couldn't play from “${it.name}”: ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

/** Loads async data into a host with loading / error / retry states. */
function load<T>(host: HTMLElement, fetcher: () => Promise<T>, render: (data: T) => (HTMLElement | string)[], what: string): { alive: boolean } {
  const state = { alive: true };
  const run = () => {
    host.replaceChildren(status(`Loading ${what}…`));
    fetcher()
      .then((d) => state.alive && host.replaceChildren(...render(d)))
      .catch((e: unknown) => state.alive && host.replaceChildren(status(`Couldn't load ${what}: ${e instanceof Error ? e.message : String(e)}`, run)));
  };
  run();
  return state;
}

const libraryCache: { items: Promise<LibraryItem[]> | null } = { items: null };
export const libraryItems = (lib: LibrarySource) => (libraryCache.items ??= lib.items().catch((e) => ((libraryCache.items = null), Promise.reject(e))));

function itemRoute(it: LibraryItem): Route | null {
  if (it.type === "collection") return { v: "liked" };
  if (it.type === "album" || it.type === "artist" || it.type === "playlist") return { v: it.type, uri: it.uri };
  return null;
}

// ---------- Home ----------
const GREETINGS: [number, string][] = [[5, "Late night session"], [12, "Good morning"], [18, "Good afternoon"], [23, "Good evening"], [24, "Late night session"]];
const greeting = () => GREETINGS.find(([h]) => new Date().getHours() < h)![1];
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const starPillEl = (s: number) => el("span", { className: `smania-stars is-${starBand(s)}` }, `★ ${fmtStars(s)}`);

const home: Page = (host, { ctx, library, playback, chartLib }) => {
  bindContextMenu(host, (b) => (b.dataset["chart"] ? chartCardMenu(ctx, { chartId: b.dataset["chart"], trackId: b.dataset["track"] || null, title: b.dataset["title"] ?? "", artist: b.dataset["artist"] ?? "" }) : null), ".sm-play-card, .sm-song-card");
  let records: ChartRecord[] = [];
  const hero = el("section", { className: "sm-hero is-home" });
  const renderHero = () => {
    const t = playback.snapshot().track;
    const kicker = el("div", { className: "smania-kicker" }, t ? `On air · ${greeting()}` : greeting());
    if (!t) {
      hero.style.removeProperty("--hero-art");
      hero.replaceChildren(
        el(
          "div",
          { className: "sm-hero-text" },
          kicker,
          el("h1", { className: "sm-hero-title" }, "Search any song. Play it."),
          el("p", { className: "sm-head-sub" }, "Find a track, generate its charts, and play it in sync with Spotify."),
          el("div", { className: "sm-head-actions" }, button("Song select", "smania-btn is-play", () => ctx.router.go({ v: "play" })), button("Search", "smania-btn", () => ctx.router.go({ v: "search" }))),
        ),
      );
      return;
    }
    const cat: CatTrack = { uri: t.uri, title: t.title, artists: t.artists, artistUris: [], album: t.album ?? "", albumUri: null, artUrl: t.artUrl, durationMs: t.durationMs, playable: !t.isLocal };
    rememberArt(t.uri, t.artUrl);
    if (t.artUrl) hero.style.setProperty("--hero-art", `url("${t.artUrl}")`);
    else hero.style.removeProperty("--hero-art");
    const mine = records.filter((r) => r.chart.meta.trackId === t.uri);
    const best = mine
      .map((r) => ({ r, pb: bestFor(r.chart) }))
      .filter((x) => x.pb)
      .sort((a, b) => b.pb!.best.score - a.pb!.best.score)[0];
    const stars = mine.map((r) => chartStars(r.chart));
    hero.replaceChildren(
      art(t.artUrl, "sm-hero-art", t.title),
      el(
        "div",
        { className: "sm-hero-text" },
        kicker,
        el("h1", { className: "sm-hero-title" }, t.title),
        el("div", { className: "sm-head-sub" }, [t.artists, t.album].filter(Boolean).join(" · ")),
        el(
          "div",
          { className: "sm-hero-facts" },
          mine.length
            ? el("span", null, `${mine.length} chart${mine.length === 1 ? "" : "s"} `, starPillEl(Math.min(...stars)), stars.length > 1 ? " – " : "", stars.length > 1 ? starPillEl(Math.max(...stars)) : "")
            : el("span", null, "No charts for this song yet"),
          best ? el("span", { className: "sm-hero-pb" }, el("b", { className: `smania-pb-chip is-${best.pb!.best.grade.toLowerCase()}` }, best.pb!.best.grade), ` Best ${best.pb!.best.score.toLocaleString("en-US")} on ${best.r.chart.meta.difficulty}`) : "",
        ),
        el("div", { className: "sm-head-actions" }, button(mine.length ? "Play chart" : "Play this song", "smania-btn is-play", () => ctx.playInMania("Now playing", [cat], t.uri)), button("Lyrics", "smania-btn", () => ctx.router.go({ v: "lyrics" }))),
      ),
    );
  };
  renderHero();
  const unsub = playback.subscribe((e) => e.type === "track" && renderHero());

  const searchBox = el("input", { className: "sm-search-input is-home", type: "search", placeholder: "Search any song, artist or album", "aria-label": "Search", spellcheck: "false" });
  searchBox.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && searchBox.value.trim()) ctx.router.go({ v: "search", q: searchBox.value.trim() });
  });

  const tiles = el("section", { className: "sm-home-tiles", "aria-label": "Shortcuts" });
  const plays = el("div");
  const recents = el("div");
  const fresh = el("div");
  host.append(hero, el("div", { className: "sm-home-search" }, searchBox), tiles, plays, recents, fresh);

  const tile = (cls: string, title: string, sub: string, onClick: () => void) => {
    const b = el("button", { type: "button", className: `sm-home-tile ${cls}` }, el("span", { className: "sm-home-tile-ic", "aria-hidden": "true" }), el("b", null, title), el("span", null, sub));
    b.addEventListener("click", onClick);
    return b;
  };
  const renderGame = () => {
    const pbs = allRecords();
    const songs = groupBySong(records);
    const cleared = pbs.length;
    const sRanks = pbs.filter((r) => r.best.grade === "S" || r.best.grade === "SS").length;
    const maxStars = records.length ? Math.max(...records.map((r) => chartStars(r.chart))) : 0;
    tiles.replaceChildren(
      tile("is-select", "Song select", "Your playlists and Liked Songs, ready to play", () => ctx.router.go({ v: "play" })),
      tile("is-local", "Local charts", songs.length ? `${songs.length} song${songs.length === 1 ? "" : "s"} · ${records.length} charts · up to ★ ${fmtStars(maxStars)}` : "Browse every chart by song and difficulty", () => ctx.openLocalCharts()),
      tile("is-pb", "Personal bests", cleared ? `${cleared} chart${cleared === 1 ? "" : "s"} cleared · ${sRanks} S rank${sRanks === 1 ? "" : "s"}` : "Clear a chart to set your first record", () => ctx.openLocalCharts(pbs[0]?.chartId)),
      tile("is-studio", "Studio", "Themes, note skins, presets", () => ctx.router.go({ v: "studio" })),
    );

    // Recent plays: real records only (from the personal-best store).
    const recent = pbs.slice(0, 8);
    plays.replaceChildren(
      el(
        "section",
        { className: "sm-strip" },
        el("div", { className: "sm-strip-head" }, el("h2", { className: "smania-kicker" }, "Recent plays")),
        recent.length
          ? el(
              "div",
              { className: "sm-play-cards" },
              ...recent.map((r) => {
                const b = el(
                  "button",
                  { type: "button", className: "sm-play-card", title: `Open ${r.title} (${r.difficulty}) in Local charts`, "data-chart": r.chartId, "data-track": r.trackId ?? "", "data-title": r.title, "data-artist": r.artist },
                  art(artFor(r.trackId), "sm-play-art", r.title),
                  el("span", { className: `sm-play-grade is-${r.best.grade.toLowerCase()}` }, r.best.grade),
                  el("span", { className: "sm-play-title" }, r.title),
                  el("span", { className: "sm-play-sub" }, `${r.difficulty} · ${r.best.score.toLocaleString("en-US")}`),
                  el("span", { className: "sm-play-meta" }, `${(r.best.accuracy * 100).toFixed(1)}% · ${r.plays} play${r.plays === 1 ? "" : "s"} · ${ago(r.lastPlayed)}`),
                );
                b.addEventListener("click", () => ctx.openLocalCharts(r.chartId));
                return b;
              }),
            )
          : el("div", { className: "sm-empty" }, el("p", null, "No plays yet. Finish a chart (not in practice) and your score, grade and best combo are kept here."), button("Find a chart", "smania-btn", () => ctx.openLocalCharts())),
      ),
    );

    // Fresh charts: the newest songs with charts, one card per song (not per difficulty).
    const newest = songs
      .map((g) => ({ g, at: Math.max(0, ...g.records.map((r) => r.addedAt ?? 0)) }))
      .filter((x) => x.g.records.some((r) => r.origin === "stored"))
      .sort((a, b) => b.at - a.at)
      .slice(0, 8);
    fresh.replaceChildren(
      el(
        "section",
        { className: "sm-strip" },
        el("div", { className: "sm-strip-head" }, el("h2", { className: "smania-kicker" }, "Fresh charts"), newest.length ? button("Manage charts", "smania-btn is-ghost", () => ctx.router.go({ v: "charts" })) : ""),
        newest.length
          ? el(
              "div",
              { className: "sm-song-cards" },
              ...newest.map(({ g }) => {
                const st = g.records.map((r) => chartStars(r.chart)).sort((a, b) => a - b);
                const b = el(
                  "button",
                  { type: "button", className: "sm-song-card", "data-chart": g.records[Math.floor((g.records.length - 1) / 2)]!.chart.id, "data-track": g.trackId ?? "", "data-title": g.title, "data-artist": g.artist },
                  art(artFor(g.trackId), "sm-song-art", g.title),
                  el("span", { className: "sm-song-title" }, g.title),
                  el("span", { className: "sm-song-sub" }, g.artist),
                  el("span", { className: "sm-song-diffs" }, el("span", { className: "smania-diff-dots" }, ...st.map((s) => el("i", { className: `is-${starBand(s)}` }))), `★ ${fmtStars(st[0]!)}${st.length > 1 ? `–${fmtStars(st[st.length - 1]!)}` : ""}`),
                );
                b.addEventListener("click", () => ctx.openLocalCharts(g.records[Math.floor((g.records.length - 1) / 2)]!.chart.id));
                return b;
              }),
            )
          : el("div", { className: "sm-empty" }, el("p", null, "No charts of your own yet. Open any song and press Generate charts, or generate from an audio file."), button("Search songs", "smania-btn", () => ctx.router.go({ v: "search" }))),
      ),
    );
  };
  renderGame();

  const st = load(
    recents,
    () => libraryItems(library),
    (items) => {
      const top = queryLibrary(items, { filter: "all", sort: "recents", query: "" }).slice(0, 12);
      const ents: CatEntity[] = top.filter((i) => itemRoute(i)).map((i) => ({ uri: i.type === "collection" ? "spotify:collection" : i.uri, kind: (i.type === "collection" ? "playlist" : i.type) as CatEntity["kind"], name: i.name, sub: i.creator ?? TYPE_LABELS[i.type], artUrl: i.imageUrl }));
      return [entityStrip({ ...ctx, router: { ...ctx.router, go: (r: Route) => ctx.router.go(r.v === "playlist" && r.uri === "spotify:collection" ? { v: "liked" } : r) } as ShellCtx["router"] }, "Jump back in", ents)];
    },
    "your library",
  );
  void chartLib.all().then((recs) => {
    if (!st.alive) return;
    records = recs;
    renderHero();
    renderGame();
  });
  return () => {
    st.alive = false;
    unsub();
  };
};

// ---------- Search ----------
const RECENT_KEY = "spotify-mania:recent-searches";
const recentSearches = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};
const remember = (q: string) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...recentSearches().filter((x) => x !== q)].slice(0, 8)));
  } catch {
    /* ignore */
  }
};

/** The last query, restored when Search is opened again. */
let lastQuery = "";

const search: Page = (host, { ctx }, route) => {
  const q0 = route.v === "search" ? (route.q ?? lastQuery) : lastQuery;
  const input = el("input", { className: "sm-search-input", type: "search", placeholder: "What do you want to play?", "aria-label": "Search", spellcheck: "false" });
  input.value = q0;
  const results = el("div", { className: "sm-search-results" });
  host.append(el("div", { className: "sm-search-bar" }, input), results);
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (q: string) => {
    const my = ++seq;
    if (!q.trim()) {
      const rec = recentSearches();
      results.replaceChildren(
        rec.length
          ? el(
              "section",
              { className: "sm-strip" },
              el("h2", { className: "smania-kicker" }, "Recent searches"),
              el("div", { className: "smania-chips" }, ...rec.map((r) => button(r, "smania-chip-btn", () => ((input.value = r), run(r))))),
            )
          : status("Search any song on Spotify. You don't need to save it first."),
      );
      return;
    }
    results.replaceChildren(status("Searching…"));
    catalog
      .search(q)
      .then((r) => {
        if (my !== seq) return;
        remember(q.trim());
        lastQuery = q.trim();
        if (!r.tracks.length && !r.albums.length && !r.artists.length && !r.playlists.length) return results.replaceChildren(status(`No results for “${q.trim()}”.`));
        results.replaceChildren(
          el("section", { className: "sm-strip" }, el("h2", { className: "smania-kicker" }, "Songs"), trackList(ctx, r.tracks, { listName: `Search: ${q.trim()}` })),
          entityStrip(ctx, "Artists", r.artists),
          entityStrip(ctx, "Albums", r.albums),
          entityStrip(ctx, "Playlists", r.playlists),
        );
      })
      .catch((e: unknown) => my === seq && results.replaceChildren(status(`Search failed: ${e instanceof Error ? e.message : String(e)}`, () => run(q))));
  };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      ctx.router.replace({ v: "search", q: input.value.trim() });
      run(input.value);
    }, 300);
  });
  run(q0);
  requestAnimationFrame(() => input.focus({ preventScroll: true }));
  return () => {
    clearTimeout(timer);
    seq++;
  };
};

// ---------- Library ----------
/** Library page browsing state (filter, sort and view are remembered). */
const libBrowse = browseState("spotify-mania:library-page", { filter: "all", sort: "recents", view: "grid" });
const libraryPage: Page = (host, { ctx, library, chartLib }) => {
  const featured = el("section", { className: "sm-lib-featured", "aria-label": "Featured" });
  const body = el("div");
  host.append(pageHead({ kicker: "Your library", title: "Library" }), featured, body);

  /** Loads a list's tracks and opens song select on it (gameplay entry from the library). */
  const playList = async (it: LibraryItem, btn: HTMLButtonElement) => {
    btn.disabled = true;
    try {
      if (it.type === "album") {
        const d = await catalog.album(it.uri);
        ctx.playInMania(d.title, d.tracks, undefined, it.uri);
      } else {
        const liked = it.type === "collection";
        const tracks = (await library.tracks(liked ? { id: "liked", name: it.name, kind: "liked" } : { id: it.uri, uri: it.uri, name: it.name, kind: "playlist" })).map(toCat);
        if (!tracks.length) return ctx.toast(`“${it.name}” has no songs to play.`);
        ctx.playInMania(it.name, tracks, undefined, liked ? likedContextUri() : it.uri);
      }
    } catch (e) {
      ctx.toast(`Couldn't open “${it.name}”: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      btn.disabled = false;
    }
  };

  const card = (it: LibraryItem) => {
    const open = () => {
      const r = itemRoute(it);
      if (r) ctx.router.go(r);
      else ctx.listen(it.uri);
    };
    const playable = it.type === "playlist" || it.type === "collection" || it.type === "album";
    const b = el(
      "div",
      { className: `sm-lib-item is-${it.type}`, role: "listitem", "data-uri": it.uri },
      el(
        "button",
        { type: "button", className: "sm-lib-open", title: `Open ${it.name}` },
        art(it.imageUrl, "sm-lib-art", it.name),
        el("span", { className: "sm-tile-name" }, it.name),
        el("span", { className: "sm-tile-sub" }, el("span", { className: "sm-lib-type" }, TYPE_LABELS[it.type].replace(/s$/, "")), it.creator ? ` · ${it.creator}` : ""),
      ),
    );
    const openBtn = b.querySelector<HTMLElement>(".sm-lib-open")!;
    if (it.type === "playlist" || it.type === "album") {
      openBtn.title = `Open ${it.name} · double-click to play a random song`;
      singleOrDouble(openBtn, open, () => void playRandomFrom(ctx, library, it));
    } else openBtn.addEventListener("click", open);
    if (playable) {
      const play = el("button", { type: "button", className: "sm-lib-play", title: `Play “${it.name}” in Mania`, "aria-label": `Play ${it.name} in Mania` });
      play.addEventListener("click", (e) => {
        e.stopPropagation();
        void playList(it, play);
      });
      b.append(play);
    }
    return b;
  };

  // Featured: Liked Songs and Local charts, the two collections you play most from.
  const renderFeatured = (items: LibraryItem[], recs: ChartRecord[]) => {
    const liked = items.find((i) => i.type === "collection");
    const songs = groupBySong(recs);
    const covers = songs.map((g) => artFor(g.trackId)).filter((u): u is string => !!u).slice(0, 4);
    const local = el(
      "button",
      { type: "button", className: "sm-feature is-local", title: "Open the Local charts song browser" },
      el("span", { className: `sm-feature-collage${covers.length >= 4 ? " is-four" : ""}`, "aria-hidden": "true" }, ...(covers.length >= 4 ? covers.map((u) => el("img", { src: u, alt: "" })) : [el("span", null, "♫")])),
      el("span", { className: "sm-feature-text" }, el("span", { className: "smania-kicker" }, "Spotify Mania"), el("b", null, "Local charts"), el("span", null, recs.length ? `${songs.length} song${songs.length === 1 ? "" : "s"} · ${recs.length} charts` : "Every chart you make or import")),
    );
    local.addEventListener("click", () => ctx.openLocalCharts());
    const kids: HTMLElement[] = [local];
    if (liked) {
      const lb = el(
        "div",
        { className: "sm-feature is-liked" },
        el("button", { type: "button", className: "sm-feature-open", title: "Open Liked Songs" }, el("span", { className: "sm-feature-collage is-liked", "aria-hidden": "true" }, el("span", null, "♥")), el("span", { className: "sm-feature-text" }, el("span", { className: "smania-kicker" }, "Playlist"), el("b", null, liked.name), el("span", null, "Your saved songs"))),
      );
      const likedOpen = lb.querySelector<HTMLElement>(".sm-feature-open")!;
      likedOpen.title = "Open Liked Songs · double-click to play a random song";
      singleOrDouble(likedOpen, () => ctx.router.go({ v: "liked" }), () => void playRandomFrom(ctx, library, liked));
      const play = el("button", { type: "button", className: "sm-lib-play", title: "Play Liked Songs in Mania", "aria-label": "Play Liked Songs in Mania" });
      play.addEventListener("click", () => void playList(liked, play));
      lb.append(play);
      kids.push(lb);
    }
    featured.replaceChildren(...kids);
  };
  let recs: ChartRecord[] = [];
  let libItems: LibraryItem[] = [];
  renderFeatured([], []);
  void chartLib.all().then((r) => {
    recs = r;
    renderFeatured(libItems, recs);
  });

  const st = load(
    body,
    () => libraryItems(library),
    (items) => {
      libItems = items;
      renderFeatured(items, recs);
      const grid = el("div", { role: "list" });
      bindContextMenu(
        grid,
        (b) => {
          const it = items.find((x) => x.uri === b.dataset["uri"]);
          if (!it) return null;
          const random = it.type === "playlist" || it.type === "album" || it.type === "collection";
          return collectionMenu(ctx, { uri: it.uri, name: it.name, kind: it.type }, random ? { playRandom: () => void playRandomFrom(ctx, library, it) } : {});
        },
        ".sm-lib-item",
      );
      const controls = libraryControls(libBrowse, { viewStyle: "button", onChange: () => draw() });
      const count = el("span", { className: "sm-lib-count" });
      const controlsRow = el("div", { className: "sm-lib-controls" }, controls.chips, controls.search, controls.sort, controls.view, count);
      const draw = () => {
        const shown = controls.apply(items).filter((i) => i.type !== "collection"); // Liked Songs is featured above
        const q = libBrowse.query;
        grid.className = libBrowse.view === "grid" ? "sm-lib-grid" : "sm-lib-list";
        count.textContent = `${shown.length} item${shown.length === 1 ? "" : "s"}`;
        grid.replaceChildren(...(shown.length ? shown.map(card) : [status(q ? `Nothing matches “${q}”.` : "Nothing here.")]));
      };
      draw();
      return [controlsRow, grid];
    },
    "your library",
  );
  return () => void (st.alive = false);
};

// ---------- Track collections ----------
const liked: Page = (host, { ctx, library }) => {
  const body = el("div");
  host.append(body);
  const st = load(
    body,
    async () => (await library.tracks({ id: "liked", name: "Liked Songs", kind: "liked" })).map(toCat),
    (tracks) => [
      pageHead({ kicker: "Playlist", title: "Liked Songs", sub: `${tracks.length} songs`, artUrl: null, actions: [button("Play in Mania", "smania-btn is-play", () => ctx.playInMania("Liked Songs", tracks, undefined, likedContextUri()))] }),
      trackList(ctx, tracks, { listName: "Liked Songs", ...(likedContextUri() ? { contextUri: likedContextUri()! } : {}) }),
    ],
    "Liked Songs",
  );
  return () => void (st.alive = false);
};

/** Owner (with picture) • saves • songs, total time: Spotify's playlist header line. */
function playlistMetaLine(creator: string | null, d: PlaylistDetails | null, tracks: CatTrack[]): HTMLElement {
  const owner = d?.owner;
  const parts: (HTMLElement | string)[] = [];
  if (owner || creator) parts.push(el("span", { className: "sm-head-owner" }, owner?.imageUrl ? el("img", { className: "sm-head-avatar", src: owner.imageUrl, alt: "" }) : "", el("b", null, owner?.name ?? creator ?? "")));
  if (d?.followers) parts.push(fmtSaves(d.followers));
  const count = d?.totalLength ?? tracks.length;
  const ms = d?.durationMs ?? tracks.reduce((a, t) => a + (t.durationMs || 0), 0);
  parts.push(`${count.toLocaleString("en-US")} song${count === 1 ? "" : "s"}${ms > 0 ? `, ${fmtTotal(ms)}` : ""}`);
  const line = el("div", { className: "sm-head-sub sm-head-meta" });
  parts.forEach((p, i) => (i ? line.append(el("span", { className: "sm-head-dot", "aria-hidden": "true" }, "•"), p) : line.append(p)));
  return line;
}

const playlist: Page = (host, { ctx, library, architect }, route) => {
  if (route.v !== "playlist") return;
  const body = el("div");
  host.append(body);
  const st = load(
    body,
    async () => {
      const [tracks, items, editable, details] = await Promise.all([library.tracks({ id: route.uri, uri: route.uri, name: "", kind: "playlist" }), libraryItems(library).catch(() => [] as LibraryItem[]), canEditPlaylist(route.uri), playlistDetails(route.uri)]);
      // Row ids (needed to move rows) only for playlists you can edit.
      const editor = architect?.editor ?? null;
      let rows: ArchTrack[] | null = null;
      if (editable && editor?.caps().reorder) {
        const r = await editor.rows(route.uri).catch(() => null);
        if (r && r.length === tracks.length && r.every((x, i) => x.uri === tracks[i]!.uri && x.uid)) rows = r;
      }
      return { tracks: tracks.map(toCat), meta: items.find((i) => i.uri === route.uri), rows, editor, details };
    },
    ({ tracks, meta, rows, editor, details }) => {
      const name = meta?.name ?? "Playlist";
      const holder = el("div");
      const reorder: RowReorder | undefined = rows && editor
        ? {
            can: () => true,
            move: async (from, to, after) => {
              const r = rows!;
              addSnapshot(route.uri, { at: Date.now(), reason: "Before dragging a song", uids: r.map((x) => x.uid!), uris: r.map((x) => x.uri) });
              await editor.move(route.uri, { uri: r[from]!.uri, uid: r[from]!.uid! }, after ? { after: { uri: r[to]!.uri, uid: r[to]!.uid! } } : { before: { uri: r[to]!.uri, uid: r[to]!.uid! } });
              rows = moveItem(r, from, to, after);
              tracks = moveItem(tracks, from, to, after);
              draw();
              ctx.toast("Moved (restore earlier orders from Arrange…)");
            },
          }
        : undefined;
      const draw = () => holder.replaceChildren(trackList(ctx, tracks, { listName: name, contextUri: route.uri, reorder }));
      draw();
      return [
        pageHead({
          kicker: details?.isPublic === true ? "Public playlist" : details?.isPublic === false ? "Private playlist" : "Playlist",
          title: name,
          ...(details?.description ? { desc: details.description } : {}),
          meta: playlistMetaLine(meta?.creator ?? null, details, tracks),
          artUrl: meta?.imageUrl ?? tracks[0]?.artUrl ?? null,
          actions: [button("Play in Mania", "smania-btn is-play", () => ctx.playInMania(name, tracks, undefined, route.uri)), button("Listen", "smania-btn", () => tracks[0] && ctx.listen(tracks[0].uri, route.uri)), button("Arrange…", "smania-btn is-ghost", () => ctx.router.go({ v: "architect", uri: route.uri }), "Open in the Playlist Architect: shape the order along an energy curve or a smooth flow")],
        }),
        holder,
      ];
    },
    "this playlist",
  );
  return () => void (st.alive = false);
};

const album: Page = (host, { ctx }, route) => {
  if (route.v !== "album") return;
  const body = el("div");
  host.append(body);
  const st = load(
    body,
    () => catalog.album(route.uri),
    (d) => [
      pageHead({ kicker: "Album", title: d.title, sub: d.sub, artUrl: d.artUrl, actions: [button("Play in Mania", "smania-btn is-play", () => ctx.playInMania(d.title, d.tracks, undefined, route.uri)), button("Listen", "smania-btn", () => d.tracks[0] && ctx.listen(d.tracks[0].uri, route.uri))] }),
      trackList(ctx, d.tracks, { listName: d.title, contextUri: route.uri, numbered: true, showAlbum: false }),
    ],
    "this album",
  );
  return () => void (st.alive = false);
};

const artist: Page = (host, { ctx }, route) => {
  if (route.v !== "artist") return;
  const body = el("div");
  host.append(body);
  const st = load(
    body,
    () => catalog.artist(route.uri),
    (d) => [
      pageHead({ kicker: "Artist", title: d.title, artUrl: d.artUrl, round: true, actions: [button("Play top songs in Mania", "smania-btn is-play", () => ctx.playInMania(`${d.title}: top songs`, d.tracks)), button("Listen", "smania-btn", () => ctx.listen(route.uri))] }),
      el("section", { className: "sm-strip" }, el("h2", { className: "smania-kicker" }, "Popular"), trackList(ctx, d.tracks, { listName: `${d.title}: top songs` })),
      entityStrip(ctx, "Releases", d.related),
    ],
    "this artist",
  );
  return () => void (st.alive = false);
};

const queuePage: Page = (host, { ctx, playback }) => {
  const body = el("div");
  host.append(pageHead({ kicker: "Playback", title: "Queue", sub: queueCaps().reorder ? "Drag songs you queued to reorder them, or right-click → Move." : "" }), body);
  /** Songs you queued come first in "Next up"; only those can be moved (the rest follows the album or playlist). */
  const queueReorder = (next: CatTrack[]): RowReorder | undefined => {
    if (!queueCaps().reorder) return undefined;
    const queued = queuedItems();
    const ok = (i: number) => i < queued.length && queued[i]!.uri === next[i]?.uri;
    return {
      can: ok,
      move: async (from, to, after) => {
        await moveInQueue(queued[from]!, after ? { after: queued[to]! } : { before: queued[to]! });
        ctx.toast("Queue updated");
        draw();
      },
    };
  };
  const draw = () => {
    const now = playback.snapshot().track;
    const next = catalog.queue();
    body.replaceChildren(
      now ? el("section", { className: "sm-strip" }, el("h2", { className: "smania-kicker" }, "Now playing"), trackList(ctx, [{ uri: now.uri, title: now.title, artists: now.artists, artistUris: [], album: now.album ?? "", albumUri: null, artUrl: now.artUrl, durationMs: now.durationMs, playable: !now.isLocal }], { listName: "Now playing" })) : "",
      el("section", { className: "sm-strip" }, el("h2", { className: "smania-kicker" }, "Next up"), next.length ? trackList(ctx, next.slice(0, 50), { listName: "Queue", queue: true, reorder: queueReorder(next) }) : status("Nothing queued. Use + on any song to add it.")),
    );
  };
  draw();
  const timer = setInterval(draw, 3000);
  const unsub = playback.subscribe((e) => e.type === "track" && draw());
  return () => {
    clearInterval(timer);
    unsub();
  };
};

const lyricsPage: Page = (host, { ctx, playback }) => mountLyricsPage(host, ctx, playback);
const architectPage: Page = (host, { ctx, library, architect }, route) => (route.v === "architect" ? mountArchitect(host, ctx, library, architect ?? null, route) : undefined);
export const PAGES: Partial<Record<Route["v"], Page>> = { architect: architectPage, home, search, library: libraryPage, liked, playlist, album, artist, queue: queuePage, lyrics: lyricsPage };
