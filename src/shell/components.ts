// Shared shell components. One track list is used for every song listing
// (search, album, artist, playlist, liked songs, queue, home), so track
// selection and the gameplay launch work identically everywhere.

import type { CatEntity, CatTrack } from "../integration/spicetify/catalog.ts";
import type { PreviewPlayer } from "../preview/preview-player.ts";
import { el } from "../ui/dom.ts";
import type { Router } from "./router.ts";
import type { ChartRecord } from "../charts/chart-library.ts";
import { bindContextMenu } from "../ui/context-menu.ts";
import { collectionMenu, songMenu } from "./menus.ts";
import { controls } from "../integration/spicetify/controls.ts";

export interface ShellCtx {
  router: Router;
  /** The unified gameplay launch: song select on this list, focused on a track. */
  playInMania(listName: string, tracks: CatTrack[], focusUri?: string, contextUri?: string): void;
  /** Song select on Local Charts, optionally focused on one chart. */
  openLocalCharts(chartId?: string): void;
  listen(uri: string, contextUri?: string): void;
  enqueue(uri: string): void;
  /** Number of local charts for a track. */
  chartCount(uri: string): number;
  /** The local charts of a track (for menus). */
  chartsFor(uri: string): ChartRecord[];
  /** The track Spotify is playing now. */
  nowPlayingUri(): string | null;
  preview: PreviewPlayer | null;
  toast(msg: string, error?: boolean): void;
}

export const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function art(url: string | null, cls: string, letter = "♪"): HTMLElement {
  return url ? el("img", { className: cls, src: url, alt: "", loading: "lazy", draggable: "false" }) : el("span", { className: `${cls} is-sleeve`, "aria-hidden": "true" }, letter.slice(0, 1).toUpperCase());
}

export function status(text: string, retry?: () => void): HTMLElement {
  const box = el("div", { className: "sm-status" }, el("p", null, text));
  if (retry) {
    const b = el("button", { type: "button", className: "smania-btn" }, "Try again");
    b.addEventListener("click", retry);
    box.append(b);
  }
  return box;
}

export function pageHead(o: { kicker: string; title: string; sub?: string; artUrl?: string | null; round?: boolean; actions?: HTMLElement[] }): HTMLElement {
  return el(
    "header",
    { className: `sm-head${o.artUrl !== undefined ? " has-art" : ""}` },
    o.artUrl !== undefined ? art(o.artUrl, `sm-head-art${o.round ? " is-round" : ""}`, o.title) : "",
    el(
      "div",
      { className: "sm-head-text" },
      el("div", { className: "smania-kicker" }, o.kicker),
      el("h1", { className: "sm-head-title" }, o.title),
      o.sub ? el("div", { className: "sm-head-sub" }, o.sub) : "",
      o.actions?.length ? el("div", { className: "sm-head-actions" }, ...o.actions) : "",
    ),
  );
}

export function button(text: string, cls: string, onClick: () => void, title = ""): HTMLButtonElement {
  const b = el("button", { type: "button", className: cls, title }, text);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** A song listing. Row click selects; Play opens the gameplay flow for this list. */
export function trackList(ctx: ShellCtx, tracks: CatTrack[], o: { listName: string; contextUri?: string; numbered?: boolean; showAlbum?: boolean; queue?: boolean }): HTMLElement {
  if (!tracks.length) return status("No songs here.");
  const list = el("div", { className: "sm-tracks", role: "list" });
  // Right-click (or Menu key / long press) on any row: the song menu.
  bindContextMenu(
    list,
    async (row) => {
      const t = tracks[Number(row.dataset["i"])];
      if (!t) return null;
      select(row);
      const items = await songMenu(ctx, t, { listName: o.listName, tracks, contextUri: o.contextUri });
      if (o.queue) items.splice(items.findIndex((x) => x !== "-" && x.label === "Add to queue") + 1, 0, { label: "Remove from queue", icon: "−", action: () => controls.removeFromQueue(t.uri).then(() => (row.remove(), ctx.toast("Removed from queue"))) });
      return items;
    },
    ".sm-track",
  );
  // Click selects a row (double-click or Enter plays it); ↑ ↓ move between rows.
  const select = (row: HTMLElement) => {
    list.querySelector(".sm-track.is-selected")?.classList.remove("is-selected");
    row.classList.add("is-selected");
    row.setAttribute("aria-selected", "true");
  };
  list.addEventListener("click", (e) => {
    const row = (e.target as Element).closest<HTMLElement>(".sm-track");
    if (row && !(e.target as Element).closest("button, a, input")) (select(row), row.focus({ preventScroll: true }));
  });
  list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const row = (e.target as Element).closest<HTMLElement>(".sm-track");
    const next = (e.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling) as HTMLElement | null;
    if (next?.classList.contains("sm-track")) (e.preventDefault(), select(next), next.focus());
  });
  const row = (t: CatTrack, i: number): HTMLElement => {
    const charts = ctx.chartCount(t.uri);
    const play = button("Play", "sm-row-play", () => ctx.playInMania(o.listName, tracks, t.uri, o.contextUri), "Play this song in Spotify Mania");
    const listen = button("▶", "sm-row-icon", () => ctx.listen(t.uri, o.contextUri), "Listen in Spotify");
    const queue = button("+", "sm-row-icon", () => ctx.enqueue(t.uri), "Add to queue");
    if (!t.playable) [play, listen, queue].forEach((b) => ((b.disabled = true), (b.title = "Not available to play in your region")));
    const artistLink = el("button", { type: "button", className: "sm-link" }, t.artists);
    artistLink.addEventListener("click", (e) => {
      e.stopPropagation();
      if (t.artistUris[0]) ctx.router.go({ v: "artist", uri: t.artistUris[0] });
    });
    const albumLink = t.albumUri ? el("button", { type: "button", className: "sm-link" }, t.album) : el("span", null, t.album);
    if (t.albumUri) {
      albumLink.addEventListener("click", (e) => {
        e.stopPropagation();
        ctx.router.go({ v: "album", uri: t.albumUri! });
      });
    }
    const row = el(
      "div",
      { className: `sm-track${t.playable ? "" : " is-unplayable"}`, role: "listitem", tabindex: "0", "data-uri": t.uri, "data-i": String(i), title: t.playable ? "Double-click to play · right-click for more" : "" },
      o.numbered ? el("span", { className: "sm-track-n" }, String(i + 1)) : art(t.artUrl, "sm-track-art", t.title),
      el("span", { className: "sm-track-main" }, el("span", { className: "sm-track-title" }, t.title, el("span", { className: "smania-eq", "aria-label": "Previewing" }, el("i"), el("i"), el("i"))), el("span", { className: "sm-track-sub" }, artistLink)),
      o.showAlbum === false ? el("span") : el("span", { className: "sm-track-album" }, albumLink),
      el("span", { className: `sm-track-charts${charts ? " has" : ""}` }, charts ? `${charts} chart${charts === 1 ? "" : "s"}` : ""),
      el("span", { className: "sm-track-time" }, t.durationMs ? fmt(t.durationMs) : ""),
      el("span", { className: "sm-track-actions" }, queue, listen, play),
    );
    row.addEventListener("dblclick", () => t.playable && ctx.playInMania(o.listName, tracks, t.uri, o.contextUri));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && t.playable) ctx.playInMania(o.listName, tracks, t.uri, o.contextUri);
    });
    if (ctx.preview && t.playable) {
      row.addEventListener("pointerenter", () => ctx.preview!.hover(t.uri, row));
      row.addEventListener("pointerleave", () => ctx.preview!.leave());
      row.addEventListener("pointerdown", () => ctx.preview!.stop());
    }
    return row;
  };
  // Long lists (big playlists) build in batches as you scroll near the end,
  // so opening a 5,000-song playlist doesn't create every row up front.
  const FIRST = 150;
  const BATCH = 300;
  let built = 0;
  const more = (n: number) => {
    const end = Math.min(tracks.length, built + n);
    for (; built < end; built++) list.append(row(tracks[built]!, built));
  };
  more(FIRST);
  if (built >= tracks.length || typeof IntersectionObserver !== "function") {
    more(tracks.length);
    return list;
  }
  const sentinel = el("div", { className: "sm-tracks-more", "aria-hidden": "true" });
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      more(BATCH);
      if (built >= tracks.length) {
        io.disconnect();
        sentinel.hidden = true;
      }
    },
    { rootMargin: "800px 0px" },
  );
  io.observe(sentinel);
  return el("div", { className: "sm-tracks-wrap" }, list, sentinel);
}

/** Horizontal strip of albums / artists / playlists. */
export function entityStrip(ctx: ShellCtx, title: string, items: CatEntity[]): HTMLElement | string {
  if (!items.length) return "";
  return el(
    "section",
    { className: "sm-strip" },
    el("h2", { className: "smania-kicker" }, title),
    bindStrip(
      ctx,
      items,
      el(
      "div",
      { className: "sm-strip-row" },
      ...items.slice(0, 12).map((e, i) => {
        const b = el("button", { type: "button", className: `sm-tile is-${e.kind}`, "data-i": String(i) }, art(e.artUrl, "sm-tile-art", e.name), el("span", { className: "sm-tile-name" }, e.name), el("span", { className: "sm-tile-sub" }, e.sub));
        b.addEventListener("click", () => ctx.router.go({ v: e.kind, uri: e.uri } as Parameters<Router["go"]>[0]));
        return b;
      }),
      ),
    ),
  );
}

function bindStrip(ctx: ShellCtx, items: CatEntity[], row: HTMLElement): HTMLElement {
  bindContextMenu(row, (tile) => (items[Number(tile.dataset["i"])] ? collectionMenu(ctx, items[Number(tile.dataset["i"])]!) : null), ".sm-tile");
  return row;
}
