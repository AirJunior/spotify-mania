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
import { getSettings } from "../settings/settings.ts";
import { addToPlaylist, addToQueue, canEditPlaylist, playNext, playlistCaps, queueCaps, renamePlaylist } from "../integration/spicetify/queue.ts";
import { askText } from "../ui/dialog.ts";

/** "Add to playlist ▸": your playlists that Spotify says you can edit (or doesn't say), up to 40. */
async function playlistTargets(ctx: ShellCtx, uris: () => Promise<string[]>, exclude?: string): Promise<MenuEntry | null> {
  if (!getSettings().uiMenuPlaylists || !playlistCaps().add) return null;
  const lists = (await ctx.playlists().catch(() => [])).filter((p) => p.uri !== exclude).slice(0, 60);
  const allowed = (await Promise.all(lists.map(async (p) => ((await canEditPlaylist(p.uri)) === false ? null : p)))).filter((p): p is { uri: string; name: string } => !!p).slice(0, 40);
  if (!allowed.length) return null;
  return {
    label: "Add to playlist",
    icon: "＋",
    submenu: allowed.map((p) => ({
      label: p.name,
      action: async () => {
        try {
          const list = await uris();
          await addToPlaylist(p.uri, list);
          ctx.toast(`Added ${list.length === 1 ? "1 song" : `${list.length} songs`} to “${p.name}”`);
        } catch (e) {
          ctx.toast(`Couldn't add: ${e instanceof Error ? e.message : String(e)}`, true);
        }
      },
    })),
  };
}

const queueAction = (ctx: ShellCtx, label: string, uris: () => Promise<string[]>, next: boolean): MenuItem => ({
  label,
  icon: next ? "⤒" : "+",
  action: async () => {
    try {
      const list = await uris();
      await (next ? playNext(list) : addToQueue(list));
      ctx.toast(next ? `Playing next: ${list.length === 1 ? "1 song" : `${list.length} songs`}` : `Added ${list.length === 1 ? "1 song" : `${list.length} songs`} to the queue`);
    } catch (e) {
      ctx.toast(`Couldn't change the queue: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  },
});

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
    uri ? copyItem(ctx, "Spotify URI", uri) : null,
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
  const st = getSettings();
  const liked = st.uiMenuLiked && t.uri.startsWith("spotify:track:") ? await likedItem(ctx, t.uri) : null;
  const one = async () => [t.uri];
  const toPlaylist = t.playable ? await playlistTargets(ctx, one) : null;
  return list(
    { label: "Play in Mania", icon: "▶", hint: st.uiDoubleClick === "mania" ? "Enter" : "", disabled: off, action: () => ctx.playInMania(o.listName, o.tracks, t.uri, o.contextUri) },
    recs.length ? { label: "Play difficulty", icon: "★", submenu: difficultyItems(ctx, recs) } : null,
    { label: "Listen in Spotify", icon: "♪", hint: st.uiDoubleClick === "listen" ? "Enter" : "", disabled: off, action: () => ctx.listen(t.uri, o.contextUri) },
    queueCaps().playNext && t.playable ? queueAction(ctx, "Play next", one, true) : null,
    t.playable ? queueAction(ctx, "Add to queue", one, false) : null,
    toPlaylist,
    "-",
    liked,
    "-",
    t.albumUri ? { label: "Open album", icon: "◎", action: () => ctx.router.go({ v: "album", uri: t.albumUri! }) } : null,
    artists.length === 1 ? { label: "Open artist", icon: "☺", action: () => ctx.router.go({ v: "artist", uri: artists[0]!.uri }) } : null,
    artists.length > 1 ? { label: "Open artist", icon: "☺", submenu: artists.map((a) => ({ label: a.name, action: () => ctx.router.go({ v: "artist", uri: a.uri }) })) } : null,
    ctx.nowPlayingUri() === t.uri ? { label: "Open lyrics", icon: "≡", action: () => ctx.router.go({ v: "lyrics" }) } : null,
    recs.length ? { label: "Charts and personal bests", icon: "◆", action: () => ctx.openLocalCharts(sortCharts(recs)[Math.floor((recs.length - 1) / 2)]!.chart.id) } : null,
    "-",
    st.uiMenuCopy ? { label: "Copy", icon: "⧉", submenu: copySubmenu(ctx, t.title, t.artists, t.uri, recs) } : null,
  );
}

/** Several selected songs: act on all of them. */
export async function selectionMenu(ctx: ShellCtx, tracks: CatTrack[], o: SongMenuOpts): Promise<MenuEntry[]> {
  const ok = tracks.filter((t) => t.playable);
  const uris = async () => ok.map((t) => t.uri);
  const n = ok.length;
  const st = getSettings();
  return list(
    { label: `${tracks.length} songs selected`, icon: "☑", disabled: true },
    "-",
    ok[0] ? { label: "Play the first in Mania", icon: "▶", action: () => ctx.playInMania(o.listName, o.tracks, ok[0]!.uri, o.contextUri) } : null,
    n && queueCaps().playNext ? queueAction(ctx, `Play ${n} next`, uris, true) : null,
    n ? queueAction(ctx, `Add ${n} to queue`, uris, false) : null,
    n ? await playlistTargets(ctx, uris) : null,
    "-",
    st.uiMenuCopy ? { label: "Copy", icon: "⧉", submenu: list(copyItem(ctx, "Titles and artists", tracks.map((t) => `${t.title} — ${t.artists}`).join("\n")), copyItem(ctx, "Spotify links", tracks.map((t) => spotifyLink(t.uri)).filter(Boolean).join("\n")), copyItem(ctx, "Spotify URIs", tracks.map((t) => t.uri).join("\n"))) } : null,
  );
}

/** Albums, artists, playlists and Liked Songs. */
export async function collectionMenu(ctx: ShellCtx, e: { uri: string; name: string; kind: CatEntity["kind"] | "collection" | string }, opts: { playRandom?: () => void } = {}): Promise<MenuEntry[]> {
  const route: Route | null = e.kind === "album" || e.kind === "artist" || e.kind === "playlist" ? ({ v: e.kind, uri: e.uri } as Route) : e.kind === "collection" ? { v: "liked" } : null;
  const listenUri = e.kind === "collection" ? null : e.uri;
  const st = getSettings();
  // Its songs (artists: their popular songs), loaded only when an action needs them.
  const songs = () => ctx.tracksOf(e.uri, e.kind).then((xs) => {
    if (!xs.length) throw new Error("no songs found");
    return xs;
  });
  const songsLabel = e.kind === "artist" ? "popular songs" : "";
  const editable = e.kind === "playlist" ? await canEditPlaylist(e.uri) : null;
  return list(
    route ? { label: "Open", icon: "◎", action: () => ctx.router.go(route) } : null,
    e.kind === "artist" ? { label: "View albums", icon: "◎", action: () => ctx.router.go({ v: "artist", uri: e.uri }) } : null,
    e.kind === "playlist" && st.uiMenuArchitect ? { label: "Arrange in Playlist Architect", icon: "⌇", action: () => ctx.router.go({ v: "architect", uri: e.uri }) } : null,
    "-",
    e.kind !== "collection" && queueCaps().playNext ? queueAction(ctx, songsLabel ? `Play ${songsLabel} next` : "Play next", songs, true) : null,
    e.kind !== "collection" ? queueAction(ctx, songsLabel ? `Add ${songsLabel} to queue` : "Add to queue", songs, false) : null,
    e.kind !== "collection" ? await playlistTargets(ctx, songs, e.uri) : null,
    e.kind === "playlist" && st.uiMenuPlaylists && playlistCaps().rename && editable !== false
      ? { label: "Rename…", icon: "✎", action: async () => {
          const name = await askText({ title: `Rename “${e.name}”`, value: e.name, ok: "Rename" });
          if (!name || name === e.name) return;
          try {
            await renamePlaylist(e.uri, name);
            ctx.toast(`Renamed to “${name}”`);
          } catch (err) {
            ctx.toast(`Couldn't rename: ${err instanceof Error ? err.message : String(err)}`, true);
          }
        } }
      : null,
    e.kind === "playlist" && st.uiMenuPlaylists && playlistCaps().create && playlistCaps().add
      ? { label: "Duplicate…", icon: "⧉", action: async () => {
          const name = await askText({ title: "Duplicate playlist", message: "A new playlist with the same songs, in the same order.", value: `${e.name} (copy)`, ok: "Duplicate" });
          if (!name) return;
          try {
            const list = await songs();
            const uri = await ctx.createPlaylist(name);
            await addToPlaylist(uri, list);
            ctx.toast(`Created “${name}” (${list.length} songs)`);
          } catch (err) {
            ctx.toast(`Couldn't duplicate: ${err instanceof Error ? err.message : String(err)}`, true);
          }
        } }
      : null,
    opts.playRandom ? { label: "Play a random song in Mania", icon: "⚄", action: opts.playRandom } : null,
    listenUri && /^spotify:(album|artist|playlist):/.test(listenUri) ? { label: "Listen in Spotify", icon: "♪", action: () => controls.play(listenUri).catch(() => ctx.toast("Couldn't start playback", true)) } : null,
    "-",
    st.uiMenuCopy ? { label: "Copy", icon: "⧉", submenu: list(copyItem(ctx, "Name", e.name), copyItem(ctx, "Spotify link", spotifyLink(e.uri)), spotifyLink(e.uri) ? copyItem(ctx, "Spotify URI", e.uri) : null) } : null,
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
