// Context menus for the client: songs, albums, artists, playlists, charts.
// Every action reuses what the app already does (ShellCtx, router, controls);
// an item only appears when it works for that object right now.

import type { ChartRecord } from "../charts/chart-library.ts";
import { chartStars, fmtStars } from "../charts/rating.ts";
import { encodeShareCode } from "../charts/share-code.ts";
import type { CatEntity, CatTrack } from "../integration/spicetify/catalog.ts";
import { controls } from "../integration/spicetify/controls.ts";
import { copy, type MenuEntry, type MenuItem } from "../ui/context-menu.ts";
import type { ShellCtx } from "./components.ts";
import type { Route } from "./router.ts";

/** Drops the null/false entries of a conditional list. */
const list = (...xs: (MenuEntry | null | false | undefined)[]): MenuEntry[] => xs.filter((x): x is MenuEntry => !!x);

const DIFF_ORDER = ["Beginner", "Easy", "Normal", "Hard", "Expert"];

/** https link for a Spotify uri (track, album, artist, playlist); null for others (Liked Songs…). */
export function spotifyLink(uri: string): string | null {
  const m = /^spotify:(track|album|artist|playlist|show|episode):([A-Za-z0-9]+)$/.exec(uri);
  return m ? `https://open.spotify.com/${m[1]}/${m[2]}` : null;
}

const copyItem = (ctx: ShellCtx, label: string, text: string | null): MenuItem | null =>
  text ? { label, action: async () => ctx.toast((await copy(text)) ? "Copied" : `Couldn't copy: ${text}`) } : null;

const sortCharts = (recs: readonly ChartRecord[]) =>
  [...recs].sort((a, b) => DIFF_ORDER.indexOf(a.chart.meta.difficulty) - DIFF_ORDER.indexOf(b.chart.meta.difficulty) || chartStars(a.chart) - chartStars(b.chart));

/** Difficulties of a song as menu items (open song select on that chart). */
export function difficultyItems(ctx: ShellCtx, recs: readonly ChartRecord[]): MenuEntry[] {
  return sortCharts(recs).map((r) => ({ label: r.chart.meta.difficulty, hint: `★ ${fmtStars(chartStars(r.chart))}`, action: () => ctx.openLocalCharts(r.chart.id) }));
}

/** Copy submenu shared by songs and charts. */
function copySubmenu(ctx: ShellCtx, title: string, artists: string, uri: string | null, recs: readonly ChartRecord[]): MenuEntry[] {
  const codes = sortCharts(recs)
    .map((r) => ({ r, code: encodeShareCode(r.chart) }))
    .filter((x): x is { r: ChartRecord; code: string } => !!x.code);
  return list(
    copyItem(ctx, "Title and artist", `${title} — ${artists}`),
    uri ? copyItem(ctx, "Spotify link", spotifyLink(uri)) : null,
    ...(codes.length ? ["-" as const, ...codes.map(({ r, code }) => copyItem(ctx, `Share code · ${r.chart.meta.difficulty}`, code))] : []),
  );
}

/** Liked Songs toggle, when Spotify's library API is there (null otherwise). */
async function likedItem(ctx: ShellCtx, uri: string): Promise<MenuItem | null> {
  const saved = await controls.isSaved(uri);
  if (saved === null) return null;
  return saved
    ? { label: "Remove from Liked Songs", icon: "♥", action: () => controls.setSaved(uri, false).then(() => ctx.toast("Removed from Liked Songs"), () => ctx.toast("Couldn't change Liked Songs", true)) }
    : { label: "Save to Liked Songs", icon: "♡", action: () => controls.setSaved(uri, true).then(() => ctx.toast("Saved to Liked Songs"), () => ctx.toast("Couldn't change Liked Songs", true)) };
}

export interface SongMenuOpts {
  listName: string;
  tracks: CatTrack[];
  contextUri?: string | undefined;
}

/** The song menu (same everywhere a song is listed). */
export async function songMenu(ctx: ShellCtx, t: CatTrack, o: SongMenuOpts): Promise<MenuEntry[]> {
  const recs = ctx.chartsFor(t.uri);
  const off = t.playable ? false : "Not available to play in your region";
  const artists = t.artists.split(", ").map((name, i) => ({ name, uri: t.artistUris[i] })).filter((a): a is { name: string; uri: string } => !!a.uri);
  const liked = t.uri.startsWith("spotify:track:") ? await likedItem(ctx, t.uri) : null;
  return list(
    { label: "Play in Mania", icon: "▶", hint: "Enter", disabled: off, action: () => ctx.playInMania(o.listName, o.tracks, t.uri, o.contextUri) },
    recs.length ? { label: "Play difficulty", icon: "★", submenu: difficultyItems(ctx, recs) } : null,
    { label: "Listen in Spotify", icon: "♪", disabled: off, action: () => ctx.listen(t.uri, o.contextUri) },
    { label: "Add to queue", icon: "+", disabled: off, action: () => ctx.enqueue(t.uri) },
    "-",
    liked,
    "-",
    t.albumUri ? { label: "Open album", icon: "◎", action: () => ctx.router.go({ v: "album", uri: t.albumUri! }) } : null,
    artists.length === 1 ? { label: "Open artist", icon: "☺", action: () => ctx.router.go({ v: "artist", uri: artists[0]!.uri }) } : null,
    artists.length > 1 ? { label: "Open artist", icon: "☺", submenu: artists.map((a) => ({ label: a.name, action: () => ctx.router.go({ v: "artist", uri: a.uri }) })) } : null,
    ctx.nowPlayingUri() === t.uri ? { label: "Open lyrics", icon: "≡", action: () => ctx.router.go({ v: "lyrics" }) } : null,
    recs.length ? { label: "Charts and personal bests", icon: "◆", action: () => ctx.openLocalCharts(sortCharts(recs)[Math.floor((recs.length - 1) / 2)]!.chart.id) } : null,
    "-",
    { label: "Copy", icon: "⧉", submenu: copySubmenu(ctx, t.title, t.artists, t.uri, recs) },
  );
}

/** Albums, artists, playlists and Liked Songs. */
export function collectionMenu(ctx: ShellCtx, e: { uri: string; name: string; kind: CatEntity["kind"] | "collection" | string }, opts: { playRandom?: () => void } = {}): MenuEntry[] {
  const route: Route | null = e.kind === "album" || e.kind === "artist" || e.kind === "playlist" ? ({ v: e.kind, uri: e.uri } as Route) : e.kind === "collection" ? { v: "liked" } : null;
  const listenUri = e.kind === "collection" ? null : e.uri;
  return list(
    route ? { label: "Open", icon: "◎", action: () => ctx.router.go(route) } : null,
    opts.playRandom ? { label: "Play a random song in Mania", icon: "⚄", action: opts.playRandom } : null,
    listenUri && /^spotify:(album|artist|playlist):/.test(listenUri) ? { label: "Listen in Spotify", icon: "♪", action: () => controls.play(listenUri).catch(() => ctx.toast("Couldn't start playback", true)) } : null,
    "-",
    { label: "Copy", icon: "⧉", submenu: list(copyItem(ctx, "Name", e.name), copyItem(ctx, "Spotify link", spotifyLink(e.uri))) },
  );
}

/** A chart / personal-best card (Home). */
export function chartCardMenu(ctx: ShellCtx, o: { chartId: string; trackId: string | null; title: string; artist: string }): MenuEntry[] {
  const recs = o.trackId ? ctx.chartsFor(o.trackId) : [];
  return list(
    { label: "Open in song select", icon: "▶", action: () => ctx.openLocalCharts(o.chartId) },
    recs.length > 1 ? { label: "Play difficulty", icon: "★", submenu: difficultyItems(ctx, recs) } : null,
    o.trackId?.startsWith("spotify:track:") ? { label: "Listen in Spotify", icon: "♪", action: () => ctx.listen(o.trackId!) } : null,
    o.trackId?.startsWith("spotify:track:") ? { label: "Add to queue", icon: "+", action: () => ctx.enqueue(o.trackId!) } : null,
    "-",
    { label: "Copy", icon: "⧉", submenu: copySubmenu(ctx, o.title, o.artist, o.trackId?.startsWith("spotify:") ? o.trackId : null, recs) },
  );
}
