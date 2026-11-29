// Shared shell components. One track list is used for every song listing
// (search, album, artist, playlist, liked songs, queue, home), so track
// selection and the gameplay launch work identically everywhere.

import type { CatEntity, CatTrack } from "../integration/spicetify/catalog.ts";
import type { PreviewPlayer } from "../preview/preview-player.ts";
import { el } from "../ui/dom.ts";
import type { Router } from "./router.ts";
import type { ChartRecord } from "../charts/chart-library.ts";
import { bindContextMenu, openContextMenu } from "../ui/context-menu.ts";
import { collectionMenu, selectionMenu, songMenu } from "./menus.ts";
import { getSettings } from "../settings/settings.ts";
import { clickSelect, emptySelection } from "../ui/selection.ts";
import { chartStars, fmtStars, starBand } from "../charts/rating.ts";
import { bestFor } from "../ui/best-scores.ts";
import type { Grade } from "../core/scoring/scoring.ts";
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
  /** Your playlists (for "Add to playlist"). */
  playlists(): Promise<{ uri: string; name: string }[]>;
  /** Track uris of an album, playlist, Liked Songs, or an artist's popular songs. */
  tracksOf(uri: string, kind: string): Promise<string[]>;
  /** Creates a playlist; resolves with its uri. */
  createPlaylist(name: string): Promise<string>;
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

export function pageHead(o: { kicker: string; title: string; sub?: string; artUrl?: string | null; round?: boolean; actions?: HTMLElement[]; desc?: string; meta?: HTMLElement }): HTMLElement {
  return el(
    "header",
    { className: `sm-head${o.artUrl !== undefined ? " has-art" : ""}` },
    o.artUrl !== undefined ? art(o.artUrl, `sm-head-art${o.round ? " is-round" : ""}`, o.title) : "",
    el(
      "div",
      { className: "sm-head-text" },
      el("div", { className: "smania-kicker" }, o.kicker),
      el("h1", { className: "sm-head-title" }, o.title),
      o.desc ? el("p", { className: "sm-head-desc" }, o.desc) : "",
      o.meta ?? (o.sub ? el("div", { className: "sm-head-sub" }, o.sub) : ""),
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

/** Drag-to-reorder for a song list (queue, your own playlists). */
export interface RowReorder {
  /** Can row i be dragged / dropped on? */
  can(i: number): boolean;
  /** Move row `from` before (or after) row `to`; resolves when Spotify has it. */
  move(from: number, to: number, after: boolean): Promise<void>;
}

/**
 * A song listing. Click selects (Ctrl/Shift for several); double-click or Enter
 * does what Settings → Interface says (Play in Mania by default); right-click,
 * the ⋯ button or the Menu key opens the song menu (or the selection menu).
 * Buttons and links inside a row never trigger the row.
 */
export function trackList(ctx: ShellCtx, tracks: CatTrack[], o: { listName: string; contextUri?: string; numbered?: boolean; showAlbum?: boolean; queue?: boolean; reorder?: RowReorder | undefined }): HTMLElement {
  if (!tracks.length) return status("No songs here.");
  const st = getSettings();
  const list = el("div", { className: `sm-tracks${st.uiCompactRows ? " is-compact" : ""}`, role: "listbox", "aria-multiselectable": String(st.uiMultiSelect) });
  let sel = emptySelection();
  const rowOf = (i: number) => list.querySelector<HTMLElement>(`.sm-track[data-i="${i}"]`);
  const paint = () => {
    for (const r of list.querySelectorAll<HTMLElement>(".sm-track")) {
      const on = sel.selected.has(Number(r.dataset["i"]));
      r.classList.toggle("is-selected", on);
      r.setAttribute("aria-selected", String(on));
    }
  };
  const selectOnly = (i: number) => ((sel = clickSelect(sel, i, { ctrl: false, shift: false })), paint());
  const menuFor = async (row: HTMLElement) => {
    if (!getSettings().uiMenus) return null;
    const i = Number(row.dataset["i"]);
    const t = tracks[i];
    if (!t) return null;
    if (!sel.selected.has(i)) selectOnly(i);
    const opts = { listName: o.listName, tracks, contextUri: o.contextUri };
    if (sel.selected.size > 1) return selectionMenu(ctx, [...sel.selected].sort((x, y) => x - y).map((k) => tracks[k]!).filter(Boolean), opts);
    const items = await songMenu(ctx, t, opts);
    if (o.queue) {
      const at = items.findIndex((x) => x !== "-" && x.label === "Add to queue");
      items.splice(at + 1, 0, { label: "Remove from queue", icon: "−", action: () => controls.removeFromQueue(t.uri).then(() => (row.remove(), ctx.toast("Removed from queue"))) });
      if (o.reorder?.can(i)) {
        const last = tracks.findLastIndex((_, k) => o.reorder!.can(k));
        const first = tracks.findIndex((_, k) => o.reorder!.can(k));
        items.splice(at + 2, 0, { label: "Move", icon: "⇅", submenu: [
          { label: "To the top", disabled: i === first, action: () => o.reorder!.move(i, first, false) },
          { label: "Up one", disabled: i === first, action: () => o.reorder!.move(i, i - 1, false) },
          { label: "Down one", disabled: i === last, action: () => o.reorder!.move(i, i + 1, true) },
          { label: "To the bottom", disabled: i === last, action: () => o.reorder!.move(i, last, true) },
        ] });
      }
    }
    return items;
  };
  bindContextMenu(list, menuFor, ".sm-track");
  list.addEventListener("click", (e) => {
    const row = (e.target as Element).closest<HTMLElement>(".sm-track");
    if (!row || (e.target as Element).closest("button, a, input")) return;
    sel = clickSelect(sel, Number(row.dataset["i"]), { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }, getSettings().uiMultiSelect);
    paint();
    row.focus({ preventScroll: true });
  });
  list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const row = (e.target as Element).closest<HTMLElement>(".sm-track");
    const next = (e.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling) as HTMLElement | null;
    if (!next?.classList.contains("sm-track")) return;
    e.preventDefault();
    sel = clickSelect(sel, Number(next.dataset["i"]), { ctrl: false, shift: e.shiftKey }, getSettings().uiMultiSelect);
    paint();
    next.focus();
  });
  const primary = (t: CatTrack) => {
    if (!t.playable) return;
    const how = getSettings().uiDoubleClick;
    if (how === "mania") ctx.playInMania(o.listName, tracks, t.uri, o.contextUri);
    else if (how === "listen") ctx.listen(t.uri, o.contextUri);
  };
  // ---- Drag to reorder ----
  let dragFrom = -1;
  if (o.reorder && st.uiDragDrop) {
    list.addEventListener("dragstart", (e) => {
      const row = (e.target as Element).closest<HTMLElement>(".sm-track");
      const i = row ? Number(row.dataset["i"]) : -1;
      if (!row || !o.reorder!.can(i)) return void e.preventDefault();
      dragFrom = i;
      row.classList.add("is-dragging");
      e.dataTransfer?.setData("text/plain", tracks[i]!.uri);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    const clearMarks = () => list.querySelectorAll(".is-drop-before, .is-drop-after, .is-dragging").forEach((x) => x.classList.remove("is-drop-before", "is-drop-after", "is-dragging"));
    list.addEventListener("dragover", (e) => {
      const row = (e.target as Element).closest<HTMLElement>(".sm-track");
      if (dragFrom < 0 || !row || !o.reorder!.can(Number(row.dataset["i"]))) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      list.querySelectorAll(".is-drop-before, .is-drop-after").forEach((x) => x.classList.remove("is-drop-before", "is-drop-after"));
      row.classList.add(after ? "is-drop-after" : "is-drop-before");
    });
    list.addEventListener("dragend", () => ((dragFrom = -1), clearMarks()));
    list.addEventListener("drop", (e) => {
      const row = (e.target as Element).closest<HTMLElement>(".sm-track");
      const from = dragFrom;
      dragFrom = -1;
      clearMarks();
      if (from < 0 || !row) return;
      e.preventDefault();
      const to = Number(row.dataset["i"]);
      const r = row.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      if (to === from || !o.reorder!.can(to)) return;
      o.reorder!.move(from, to, after).catch((err: unknown) => ctx.toast(`Couldn't move it: ${err instanceof Error ? err.message : String(err)}`, true));
    });
  }
  const tip = (text: string) => (st.uiTooltips ? text : "");
  const row = (t: CatTrack, i: number): HTMLElement => {
    const recs = st.uiRowInfo ? ctx.chartsFor(t.uri) : [];
    const charts = recs.length || ctx.chartCount(t.uri);
    const play = button("Play", "sm-row-play", () => ctx.playInMania(o.listName, tracks, t.uri, o.contextUri), tip("Play this song in Spotify Mania"));
    const listen = button("▶", "sm-row-icon", () => ctx.listen(t.uri, o.contextUri), tip("Listen in Spotify"));
    const queue = button("+", "sm-row-icon", () => ctx.enqueue(t.uri), tip("Add to queue"));
    if (!t.playable) [play, listen, queue].forEach((b) => ((b.disabled = true), (b.title = "Not available to play in your region")));
    const extras: HTMLElement[] = [];
    if (st.uiHoverActions) {
      if (st.uiMenuLiked && t.uri.startsWith("spotify:track:")) {
        const heart = button("♡", "sm-row-icon sm-row-heart", () => {}, tip("Save to Liked Songs"));
        let saved: boolean | null = null;
        const show = () => ((heart.textContent = saved ? "♥" : "♡"), heart.classList.toggle("is-on", !!saved), (heart.title = tip(saved ? "Remove from Liked Songs" : "Save to Liked Songs")));
        heart.addEventListener("pointerenter", () => {
          if (saved !== null) return;
          void controls.isSaved(t.uri).then((v) => (v === null ? (heart.hidden = true) : ((saved = v), show())));
        }, { once: true });
        heart.addEventListener("click", async () => {
          const now = saved ?? (await controls.isSaved(t.uri));
          if (now === null) return void (heart.hidden = true);
          try {
            await controls.setSaved(t.uri, !now);
            saved = !now;
            show();
            ctx.toast(saved ? "Saved to Liked Songs" : "Removed from Liked Songs");
          } catch {
            ctx.toast("Couldn't change Liked Songs", true);
          }
        });
        extras.push(heart);
      }
      const more = button("⋯", "sm-row-icon sm-row-more", () => {}, tip("More (right-click works too)"));
      more.addEventListener("click", async (e) => {
        const items = await menuFor(rowEl);
        const r = more.getBoundingClientRect();
        if (items) openContextMenu(r.left, r.bottom + 4, items, { restore: more });
        e.stopPropagation();
      });
      extras.push(more);
    }
    const artistLink = el("button", { type: "button", className: "sm-link", title: tip("Open artist") }, t.artists);
    artistLink.addEventListener("click", (e) => {
      e.stopPropagation();
      if (t.artistUris[0]) ctx.router.go({ v: "artist", uri: t.artistUris[0] });
    });
    const albumLink = t.albumUri ? el("button", { type: "button", className: "sm-link", title: tip("Open album") }, t.album) : el("span", null, t.album);
    if (t.albumUri) {
      albumLink.addEventListener("click", (e) => {
        e.stopPropagation();
        ctx.router.go({ v: "album", uri: t.albumUri! });
      });
    }
    // Chart info: difficulty range and your best grade (when there are charts).
    let info: HTMLElement;
    if (recs.length) {
      const stars = recs.map((r) => chartStars(r.chart)).sort((x, y) => x - y);
      const grades = recs.map((r) => bestFor(r.chart)?.best.grade).filter((g): g is Grade => !!g);
      const best = (["SS", "S", "A", "B", "C", "D"] as Grade[]).find((g) => grades.includes(g));
      info = el(
        "span",
        { className: "sm-track-charts has", title: tip(`${recs.length} chart${recs.length === 1 ? "" : "s"} · ★ ${fmtStars(stars[0]!)}${stars.length > 1 ? `–${fmtStars(stars[stars.length - 1]!)}` : ""}${best ? ` · best grade ${best}` : " · not cleared yet"}`) },
        el("span", { className: "smania-diff-dots" }, ...stars.map((x) => el("i", { className: `is-${starBand(x)}` }))),
        `★ ${fmtStars(stars[0]!)}${stars.length > 1 ? `–${fmtStars(stars[stars.length - 1]!)}` : ""}`,
        best ? el("b", { className: `sm-track-grade is-${best.toLowerCase()}` }, best) : "",
      );
    } else info = el("span", { className: `sm-track-charts${charts ? " has" : ""}` }, charts ? `${charts} chart${charts === 1 ? "" : "s"}` : "");
    const canDrag = !!o.reorder && st.uiDragDrop && o.reorder.can(i);
    const rowEl = el(
      "div",
      { className: `sm-track${t.playable ? "" : " is-unplayable"}${canDrag ? " is-draggable" : ""}`, role: "option", tabindex: "0", "aria-selected": "false", "data-uri": t.uri, "data-i": String(i), draggable: canDrag ? "true" : undefined, title: tip(t.playable ? `${getSettings().uiDoubleClick === "listen" ? "Double-click to listen" : getSettings().uiDoubleClick === "mania" ? "Double-click to play in Mania" : "Click to select"} · right-click for more${canDrag ? " · drag to reorder" : ""}` : "") },
      o.numbered ? el("span", { className: "sm-track-n" }, String(i + 1)) : art(t.artUrl, "sm-track-art", t.title),
      el("span", { className: "sm-track-main" }, el("span", { className: "sm-track-title" }, t.title, el("span", { className: "smania-eq", "aria-label": "Previewing" }, el("i"), el("i"), el("i"))), el("span", { className: "sm-track-sub" }, artistLink)),
      o.showAlbum === false ? el("span") : el("span", { className: "sm-track-album" }, albumLink),
      info,
      el("span", { className: "sm-track-time" }, t.durationMs ? fmt(t.durationMs) : ""),
      el("span", { className: "sm-track-actions" }, ...extras, queue, listen, play),
    );
    rowEl.addEventListener("dblclick", (e) => {
      if (!(e.target as Element).closest("button, a, input")) primary(t);
    });
    rowEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target === rowEl) primary(t);
    });
    if (ctx.preview && t.playable) {
      rowEl.addEventListener("pointerenter", () => ctx.preview!.hover(t.uri, rowEl));
      rowEl.addEventListener("pointerleave", () => ctx.preview!.leave());
      rowEl.addEventListener("pointerdown", () => ctx.preview!.stop());
    }
    void rowOf;
    return rowEl;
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
