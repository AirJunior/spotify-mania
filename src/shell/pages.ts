// Shell pages. Each mounts into a host and returns a disposer. All song
// listings use the shared trackList, so every page launches gameplay the same way.

import type { ChartLibrary } from "../charts/chart-library.ts";
import * as catalog from "../integration/spicetify/catalog.ts";
import type { CatEntity, CatTrack } from "../integration/spicetify/catalog.ts";
import type { LibraryItem, LibrarySource, LibraryTrack } from "../integration/spicetify/library.ts";
import type { PlaybackSource } from "../platform/playback.ts";
import { el } from "../ui/dom.ts";
import { TYPE_LABELS, queryLibrary } from "../ui/library-model.ts";
import { art, button, entityStrip, pageHead, status, trackList, type ShellCtx } from "./components.ts";
import { mountLyricsPage } from "./lyrics-page.ts";
import type { Route } from "./router.ts";
import { browseState, libraryControls } from "../ui/library-controls.ts";
import { likedContextUri } from "../integration/spicetify/controls.ts";

export interface PageDeps {
  ctx: ShellCtx;
  library: LibrarySource;
  playback: PlaybackSource;
  chartLib: ChartLibrary;
}

type Page = (host: HTMLElement, deps: PageDeps, route: Route) => (() => void) | void;

const toCat = (t: LibraryTrack): CatTrack => ({ ...t, artistUris: [], albumUri: null, playable: true });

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
const libraryItems = (lib: LibrarySource) => (libraryCache.items ??= lib.items().catch((e) => ((libraryCache.items = null), Promise.reject(e))));

function itemRoute(it: LibraryItem): Route | null {
  if (it.type === "collection") return { v: "liked" };
  if (it.type === "album" || it.type === "artist" || it.type === "playlist") return { v: it.type, uri: it.uri };
  return null;
}

// ---------- Home ----------
const home: Page = (host, { ctx, library, playback, chartLib }) => {
  const hero = el("section", { className: "sm-hero" });
  const renderHero = () => {
    const t = playback.snapshot().track;
    if (!t) {
      hero.replaceChildren(el("div", { className: "sm-hero-text" }, el("div", { className: "smania-kicker" }, "Spotify Mania"), el("h1", { className: "sm-hero-title" }, "Search any song. Play it."), el("p", { className: "sm-head-sub" }, "Find a track, generate its charts, and play it in sync with Spotify.")));
      return;
    }
    const cat: CatTrack = { uri: t.uri, title: t.title, artists: t.artists, artistUris: [], album: t.album ?? "", albumUri: null, artUrl: t.artUrl, durationMs: t.durationMs, playable: !t.isLocal };
    hero.replaceChildren(
      art(t.artUrl, "sm-hero-art", t.title),
      el(
        "div",
        { className: "sm-hero-text" },
        el("div", { className: "smania-kicker" }, "On air"),
        el("h1", { className: "sm-hero-title" }, t.title),
        el("div", { className: "sm-head-sub" }, [t.artists, t.album].filter(Boolean).join(" · ")),
        el("div", { className: "sm-head-actions" }, button("Play this song", "smania-btn is-play", () => ctx.playInMania("Now playing", [cat], t.uri)), button("Lyrics", "smania-btn", () => ctx.router.go({ v: "lyrics" }))),
      ),
    );
  };
  renderHero();
  const unsub = playback.subscribe((e) => e.type === "track" && renderHero());

  const searchBox = el("input", { className: "sm-search-input is-home", type: "search", placeholder: "Search any song, artist or album", "aria-label": "Search", spellcheck: "false" });
  searchBox.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && searchBox.value.trim()) ctx.router.go({ v: "search", q: searchBox.value.trim() });
  });

  const recents = el("div");
  const chartsBox = el("div");
  host.append(hero, el("div", { className: "sm-home-search" }, searchBox), recents, chartsBox);
  const st = load(
    recents,
    () => libraryItems(library),
    (items) => {
      const top = queryLibrary(items, { filter: "all", sort: "recents", query: "" }).slice(0, 12);
      const ents: CatEntity[] = top.filter((i) => itemRoute(i)).map((i) => ({ uri: i.type === "collection" ? "spotify:collection" : i.uri, kind: (i.type === "collection" ? "playlist" : i.type) as CatEntity["kind"], name: i.name, sub: i.creator ?? TYPE_LABELS[i.type], artUrl: i.imageUrl }));
      const strip = entityStrip({ ...ctx, router: { ...ctx.router, go: (r: Route) => ctx.router.go(r.v === "playlist" && r.uri === "spotify:collection" ? { v: "liked" } : r) } as ShellCtx["router"] }, "Jump back in", ents);
      return [strip];
    },
    "your library",
  );
  void chartLib.all().then((recs) => {
    if (!st.alive) return;
    const mine = recs.filter((r) => r.origin === "stored").sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 6);
    if (!mine.length) return;
    chartsBox.replaceChildren(
      el(
        "section",
        { className: "sm-strip" },
        el("h2", { className: "smania-kicker" }, "Your charts"),
        el(
          "div",
          { className: "sm-chart-list" },
          ...mine.map((r) => {
            const c = r.chart;
            const b = el("button", { type: "button", className: "sm-chart-row" }, el("b", null, c.meta.title), el("span", null, ` · ${c.meta.artist}`), el("i", null, `${c.meta.difficulty}${c.meta.level ? ` ${c.meta.level}` : ""}${c.meta.generated ? " · GEN" : ""}`));
            b.addEventListener("click", () => {
              const tid = c.meta.trackId;
              if (tid?.startsWith("spotify:track:")) ctx.playInMania(c.meta.title, [{ uri: tid, title: c.meta.title, artists: c.meta.artist, artistUris: [], album: c.meta.album ?? "", albumUri: null, artUrl: null, durationMs: c.meta.durationMs, playable: true }], tid);
              else ctx.router.go({ v: "play" });
            });
            return b;
          }),
        ),
      ),
    );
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
const libraryPage: Page = (host, { ctx, library }) => {
  const body = el("div");
  host.append(pageHead({ kicker: "Your library", title: "Library" }), body);
  const st = load(
    body,
    () => libraryItems(library),
    (items) => {
      const grid = el("div");
      const controls = libraryControls(libBrowse, { viewStyle: "button", onChange: () => draw() });
      const controlsRow = el("div", { className: "sm-lib-controls" }, controls.chips, controls.search, controls.sort, controls.view);
      const draw = () => {
        const shown = controls.apply(items);
        const q = libBrowse.query;
        const liked = items.find((i) => i.type === "collection");
        const all = controls.activeFilter === "all" && liked && !shown.includes(liked) && "liked songs".includes(q.toLowerCase()) ? [liked, ...shown] : shown;
        grid.className = libBrowse.view === "grid" ? "sm-lib-grid" : "sm-lib-list";
        grid.replaceChildren(
          ...(all.length
            ? all.map((it) => {
                const b = el("button", { type: "button", className: "sm-lib-item" }, art(it.imageUrl, "sm-lib-art", it.name), el("span", { className: "sm-tile-name" }, it.name), el("span", { className: "sm-tile-sub" }, [TYPE_LABELS[it.type].replace(/s$/, ""), it.creator].filter(Boolean).join(" · ")));
                b.addEventListener("click", () => {
                  const r = itemRoute(it);
                  if (r) ctx.router.go(r);
                  else ctx.listen(it.uri);
                });
                return b;
              })
            : [status(q ? `Nothing matches “${q}”.` : "Nothing here.")]),
        );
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

const playlist: Page = (host, { ctx, library }, route) => {
  if (route.v !== "playlist") return;
  const body = el("div");
  host.append(body);
  const st = load(
    body,
    async () => {
      const [tracks, items] = await Promise.all([library.tracks({ id: route.uri, uri: route.uri, name: "", kind: "playlist" }), libraryItems(library).catch(() => [] as LibraryItem[])]);
      return { tracks: tracks.map(toCat), meta: items.find((i) => i.uri === route.uri) };
    },
    ({ tracks, meta }) => {
      const name = meta?.name ?? "Playlist";
      return [
        pageHead({
          kicker: "Playlist",
          title: name,
          sub: [meta?.creator, `${tracks.length} songs`].filter(Boolean).join(" · "),
          artUrl: meta?.imageUrl ?? tracks[0]?.artUrl ?? null,
          actions: [button("Play in Mania", "smania-btn is-play", () => ctx.playInMania(name, tracks, undefined, route.uri)), button("Listen", "smania-btn", () => tracks[0] && ctx.listen(tracks[0].uri, route.uri))],
        }),
        trackList(ctx, tracks, { listName: name, contextUri: route.uri }),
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
  host.append(pageHead({ kicker: "Playback", title: "Queue" }), body);
  const draw = () => {
    const now = playback.snapshot().track;
    const next = catalog.queue();
    body.replaceChildren(
      now ? el("section", { className: "sm-strip" }, el("h2", { className: "smania-kicker" }, "Now playing"), trackList(ctx, [{ uri: now.uri, title: now.title, artists: now.artists, artistUris: [], album: now.album ?? "", albumUri: null, artUrl: now.artUrl, durationMs: now.durationMs, playable: !now.isLocal }], { listName: "Now playing" })) : "",
      el("section", { className: "sm-strip" }, el("h2", { className: "smania-kicker" }, "Next up"), next.length ? trackList(ctx, next.slice(0, 50), { listName: "Queue" }) : status("Nothing queued. Use + on any song to add it.")),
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
export const PAGES: Partial<Record<Route["v"], Page>> = { home, search, library: libraryPage, liked, playlist, album, artist, queue: queuePage, lyrics: lyricsPage };
