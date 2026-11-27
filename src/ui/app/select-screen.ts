// Song select: library panel, song wheel and the selected-song detail panel.
//
// The wheel shows rows. For a Spotify list every row is a song. For Local
// Charts the rows come from the Local Charts browser (local-browser.ts):
// optional folders, songs, and the selected song expanded into its
// difficulties, with star ratings and personal bests.
//
// Previews follow the SELECTION (after a short delay), never the pointer:
// rows slide under a still cursor while scrolling, so hover would preview the
// wrong song.

import { KIND_LABELS, groupBySong, type ChartRecord } from "../../charts/chart-library.ts";
import { generateChartSet } from "../../analysis/chart-generator.ts";
import { chartStars, fmtStars, starBand } from "../../charts/rating.ts";
import { mountSongInfo } from "../song-info.ts";
import { TYPE_LABELS } from "../library-model.ts";
import { PRACTICE_RATES } from "../../settings/settings.ts";
import { el } from "../dom.ts";
import { logo } from "../logo.ts";
import { libraryControls } from "../library-controls.ts";
import { fmtTime } from "../game-screen.ts";
import { bestFor, hasOlderRecord, type BestRecord } from "../best-scores.ts";

import type { AppContext } from "./context.ts";
import { art, groupEntry, saveLocalPrefs, trackEntry, type Entry, type Source } from "./context.ts";
import { GROUP_LABELS, SORT_LABELS, STAR_LABELS, buildRows, kindSummary, songRowKey, songStars, type LocalGroup, type LocalSort, type Row, type SongItem, type StarFilter } from "./local-browser.ts";
import { mountBackground } from "../../customize/backgrounds.ts";
import { likedContextUri } from "../../integration/spicetify/controls.ts";

const WHEEL_RADIUS = 7;
const ROW_H = 54;
const SELECTED_H = 92;

/**
 * Converts a wheel event into whole-row moves. A mouse notch (≥ 50 px, or a
 * line/page delta) moves exactly one row; small touchpad deltas accumulate.
 * The carry resets after a pause or a change of direction.
 */
export function wheelSteps(deltaY: number, deltaMode: number, carry: number, sinceLastMs: number): { move: number; carry: number } {
  if (deltaY === 0) return { move: 0, carry };
  const dir = Math.sign(deltaY);
  if (deltaMode !== 0 || Math.abs(deltaY) >= 50) return { move: dir, carry: 0 };
  let c = sinceLastMs > 200 || Math.sign(carry) !== dir ? 0 : carry;
  c += deltaY;
  if (Math.abs(c) >= 50) return { move: dir, carry: 0 };
  return { move: 0, carry: c };
}

/** One wheel row: a song (any source), or a Local Charts folder or difficulty. */
type Item =
  | { kind: "song"; key: string; entry: Entry; song?: SongItem }
  | { kind: "diff"; key: string; entry: Entry; song: SongItem; record: ChartRecord }
  | { kind: "folder"; key: string; label: string; count: number; open: boolean; folderKey: string };

const pbOf = (r: ChartRecord): BestRecord | null => bestFor(r.chart);

/** Star pill, coloured by difficulty band. */
export function starPill(stars: number, cls = ""): HTMLElement {
  return el("span", { className: `smania-stars is-${starBand(stars)}${cls ? ` ${cls}` : ""}`, title: `Star rating ${fmtStars(stars)} (from the chart's notes)` }, `★ ${fmtStars(stars)}`);
}

export function mountSelect(ctx: AppContext, c: HTMLElement): () => void {
  let disposed = false;
  let entries: Entry[] = [];
  let items: Item[] = [];
  let sel = 0;
  const nodes = new Map<string, HTMLElement>();
  const songEntries = new Map<string, Entry>();
  const isLocal = () => !ctx.sel.current.list && !ctx.sel.current.preset;

  const bg = el("div", { className: "smania-bg", "aria-hidden": "true" });
  const lib = libraryControls(ctx.sel.lib, { viewStyle: "icon", onChange: () => renderLibrary() });
  const libList = el("div", { className: "smania-lib-list", role: "list" });
  const sourceNav = el("nav", { className: "smania-library", "aria-label": "Your library" }, lib.search, el("div", { className: "smania-lib-bar" }, lib.chips, lib.sort, lib.view), libList);
  const filterInput = el("input", { className: "smania-filter", type: "search", placeholder: "Search songs", "aria-label": "Search songs", spellcheck: "false" });
  filterInput.value = ctx.sel.filter;
  const countEl = el("span", { className: "smania-count" });
  const randomBtn = el("button", { type: "button", className: "smania-random", title: "Random song (F2)", "aria-label": "Pick a random song" }, el("span", { className: "smania-random-die", "aria-hidden": "true" }), "Random");
  randomBtn.addEventListener("click", () => randomSong());
  const localBar = el("div", { className: "smania-localbar", role: "toolbar", "aria-label": "Local charts browser" });
  const wheel = el("div", { className: "smania-wheel", role: "listbox", tabindex: "0", "aria-label": "Songs" });
  const wheelState = el("div", { className: "smania-wheel-state" });
  const detail = el("aside", { className: "smania-detail", "aria-live": "polite" });
  const onAir = el("div", { className: "smania-onair" });

  const settingsBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Settings");
  settingsBtn.addEventListener("click", () => ctx.go.settings());
  const diagBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Diagnostics");
  diagBtn.addEventListener("click", () => ctx.go.diagnostics());
  const chartsBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Manage charts");
  chartsBtn.addEventListener("click", () => ctx.go.charts());
  const keysHint = el("footer", { className: "smania-keys" });

  c.append(
    el(
      "div",
      { className: "smania-select" },
      bg,
      el("header", { className: "smania-topline" }, logo(), el("div", { className: "smania-topline-actions" }, chartsBtn, diagBtn, settingsBtn)),
      el(
        "div",
        { className: "smania-select-body" },
        el("div", { className: "smania-rail" }, el("div", { className: "smania-kicker" }, "Your library"), sourceNav, onAir),
        el("section", { className: "smania-wheel-area" }, el("div", { className: "smania-wheel-head" }, filterInput, randomBtn, countEl), localBar, wheel, wheelState),
        detail,
      ),
      keysHint,
    ),
  );

  // ---------- Library panel ----------
  const useSource = (s: Source) => {
    if (s.id === ctx.sel.current.id) return;
    ctx.sel.current = s;
    ctx.sel.selectedKey = null;
    renderLibrary();
    void loadEntries();
  };
  const libRow = (o: { key: string; name: string; sub: string; img: string | null; active: boolean; onClick: () => void; onDouble?: () => void; external?: boolean }) => {
    const b = el(
      "button",
      { type: "button", className: `smania-lib-item${o.active ? " is-active" : ""}${o.key === "test" ? " is-local" : ""}`, role: "listitem", title: o.external ? "Opens in Spotify" : o.name, "aria-current": o.active ? "true" : undefined },
      o.img ? el("img", { className: "smania-lib-img", src: o.img, alt: "", loading: "lazy" }) : el("span", { className: "smania-lib-img is-sleeve", "aria-hidden": "true" }, o.key === "test" ? "♫" : (o.name[0]?.toUpperCase() ?? "♪")),
      el("span", { className: "smania-lib-text" }, el("span", { className: "smania-lib-name" }, o.name), el("span", { className: "smania-lib-sub" }, o.sub)),
      o.external ? el("span", { className: "smania-lib-ext", "aria-hidden": "true" }, "↗") : null,
    );
    // The first click re-renders the list, so the second click lands on a new row:
    // use the click count rather than a dblclick event on this node.
    b.addEventListener("click", (e) => {
      if (e.detail === 2 && o.onDouble) o.onDouble();
      else if (e.detail <= 1) o.onClick();
    });
    if (o.onDouble) b.title = `${o.name} · double-click to play a random song`;
    return b;
  };
  function renderLibrary(): void {
    const libItems = ctx.sel.libItems ?? [];
    const shown = lib.apply(libItems);
    const hasLibrary = !!ctx.opts.library;
    lib.chips.hidden = !hasLibrary;
    lib.sort.hidden = !hasLibrary || libItems.length === 0;
    lib.view.hidden = !hasLibrary;
    libList.classList.toggle("is-grid", ctx.sel.lib.view === "grid");
    const rows: HTMLElement[] = [];
    const q = ctx.sel.lib.query.trim().toLowerCase();
    if (lib.activeFilter === "all" && (!q || "local charts".includes(q))) {
      const songs = new Set(ctx.chartRecords.map((r) => r.chart.meta.trackId ?? r.chart.meta.title)).size;
      rows.push(libRow({ key: "test", name: "Local charts", sub: `${songs} song${songs === 1 ? "" : "s"} · ${ctx.chartRecords.length || ctx.charts.length} charts`, img: null, active: ctx.sel.current.id === "test", onClick: () => useSource(ctx.sel.testSource) }));
    }
    for (const it of shown) {
      const loadable = it.type === "playlist" || it.type === "collection";
      rows.push(
        libRow({
          key: it.uri,
          name: it.name,
          sub: [TYPE_LABELS[it.type].replace(/s$/, ""), it.creator].filter(Boolean).join(" · "),
          img: it.imageUrl,
          active: ctx.sel.current.id === it.uri,
          external: !loadable,
          onClick: () =>
            loadable
              ? useSource({ id: it.uri, name: it.name, list: it.type === "collection" ? { id: "liked", name: it.name, kind: "liked" } : { id: it.uri, uri: it.uri, name: it.name, kind: "playlist" } })
              : ctx.opts.library!.open(it.uri),
          ...(loadable ? { onDouble: () => playRandomWhenLoaded(it.uri) } : {}),
        }),
      );
    }
    const status = !ctx.opts.library
      ? "Your Spotify library appears here when running inside Spotify."
      : ctx.sel.libError
        ? `Library unavailable: ${ctx.sel.libError}`
        : ctx.sel.libItems === null
          ? "Loading your library…"
          : rows.length === 0
            ? q ? `Nothing in your library matches "${ctx.sel.lib.query.trim()}".` : "Nothing here."
            : null;
    libList.replaceChildren(...rows, ...(status ? [el("p", { className: "smania-lib-status" }, status)] : []));
  }
  const setState = (text: string | null, retry?: () => void) => {
    wheelState.replaceChildren();
    wheelState.hidden = text === null;
    if (text === null) return;
    wheelState.append(el("p", null, text));
    if (retry) {
      const b = el("button", { type: "button", className: "smania-btn" }, "Try again");
      b.addEventListener("click", retry);
      wheelState.append(b);
    }
  };

  async function loadEntries(): Promise<void> {
    const source = ctx.sel.current;
    setState(null);
    renderLocalBar();
    if (source.preset) {
      await ctx.refreshCharts();
      if (disposed || ctx.sel.current.id !== source.id) return;
      setEntries(source.preset.map((t) => trackEntry(t, ctx.chartRecords)));
      return;
    }
    if (!source.list) {
      await ctx.refreshCharts();
      if (disposed || ctx.sel.current.id !== source.id) return;
      renderLibrary(); // song/chart counts on the Local charts row
      setEntries([]);
      return;
    }
    const cached = ctx.sel.trackCache.get(source.id);
    if (cached) return setEntries(cached.map((e) => ({ ...e, charts: ctx.chartRecords.filter((r) => r.chart.meta.trackId === e.trackUri) })));
    wheel.classList.add("is-loading");
    setEntries([]);
    try {
      await ctx.refreshCharts();
      const tracks = (await ctx.opts.library!.tracks(source.list)).map((t) => trackEntry(t, ctx.chartRecords));
      if (disposed || ctx.sel.current.id !== source.id) return;
      ctx.sel.trackCache.set(source.id, tracks);
      wheel.classList.remove("is-loading");
      setEntries(tracks);
    } catch (e) {
      if (disposed || ctx.sel.current.id !== source.id) return;
      setEntries([]);
      setState(`Couldn't load ${source.name}: ${e instanceof Error ? e.message : String(e)}`, () => void loadEntries());
    } finally {
      wheel.classList.remove("is-loading");
    }
  }

  function setEntries(list: Entry[]): void {
    entries = list;
    applyFilter();
    if (pendingRandom && pendingRandom === ctx.sel.current.id && list.length) {
      pendingRandom = null;
      randomSong(true);
    }
  }

  /** Source id whose songs should start a random song once loaded (double-click). */
  let pendingRandom: string | null = null;
  function playRandomWhenLoaded(sourceId: string): void {
    if (ctx.sel.current.id === sourceId && entries.length) return randomSong(true);
    pendingRandom = sourceId; // the click before the double-click is already loading it
  }

  /**
   * Jumps to a random song in the list on screen (never the current one when
   * there's a choice). With `play`, also starts it in Spotify, inside the list.
   */
  function randomSong(play = false): void {
    const cur = items[sel];
    const curKey = cur && cur.kind !== "folder" ? cur.entry.key : null;
    const songs = items.map((it, i) => ({ it, i })).filter((x) => x.it.kind === "song");
    const pool = songs.length > 1 ? songs.filter((x) => x.it.kind !== "folder" && x.it.entry.key !== curKey) : songs;
    if (!pool.length) return;
    const pick = pool[Math.floor(Math.random() * pool.length)]!;
    jump(pick.i, "chosen");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) randomBtn.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 420, easing: "cubic-bezier(0.3, 1.3, 0.5, 1)" });
    const now = items[sel];
    if (play && now && now.kind !== "folder") listenIn(now.entry, () => {});
  }

  // ---------- Rows ----------
  function entryForSong(s: SongItem): Entry {
    const k = songRowKey(s);
    const prev = songEntries.get(k);
    const e = { ...groupEntry(s.group), key: s.key, charts: s.records };
    if (prev && prev.charts.length === e.charts.length && prev.charts.every((r, i) => r === e.charts[i])) return prev;
    songEntries.set(k, e);
    return e;
  }

  function buildItems(): Item[] {
    if (!isLocal()) {
      const q = ctx.sel.filter.trim().toLowerCase();
      const vis = q ? entries.filter((e) => `${e.title} ${e.artists} ${e.album}`.toLowerCase().includes(q)) : entries;
      return vis.map((e) => ({ kind: "song", key: `t:${e.key}`, entry: e }));
    }
    const rows: Row[] = buildRows(groupBySong(ctx.chartRecords), ctx.sel.local, { query: ctx.sel.filter, selectedSong: ctx.sel.localSong, best: pbOf });
    return rows.map((r): Item => {
      if (r.kind === "folder") return { kind: "folder", key: r.key, label: r.label, count: r.count, open: r.open, folderKey: r.key.slice(2) };
      const entry = entryForSong(r.song);
      return r.kind === "song" ? { kind: "song", key: r.key, entry, song: r.song } : { kind: "diff", key: r.key, entry, song: r.song, record: r.record };
    });
  }

  /** Rebuilds rows keeping the selection on the same row key (or the given one). */
  function rebuild(focusKey: string | null = items[sel]?.key ?? null): void {
    items = buildItems();
    const idx = focusKey ? items.findIndex((it) => it.key === focusKey) : -1;
    sel = idx >= 0 ? idx : Math.min(sel, Math.max(0, items.length - 1));
    for (const n of nodes.values()) n.remove();
    nodes.clear();
  }

  function applyFilter(): void {
    const wanted = ctx.sel.selectedKey;
    items = buildItems();
    let idx = wanted ? items.findIndex((it) => it.key === wanted || (it.kind !== "folder" && it.entry.key === wanted && it.kind === "song")) : -1;
    if (idx < 0 && isLocal()) idx = items.findIndex((it) => it.kind === "diff");
    sel = Math.max(0, idx);
    for (const n of nodes.values()) n.remove();
    nodes.clear();
    // Landing on a collapsed Local Charts song: expand it.
    const it = items[sel];
    if (it?.kind === "song" && it.song) return void expandSong(it.song, "chosen");
    afterMove();
    if (!wheel.classList.contains("is-loading") && !wheelState.querySelector("button")) {
      const q = ctx.sel.filter.trim();
      setState(items.length ? null : q ? `Nothing matches "${q}".` : isLocal() ? (ctx.chartRecords.length ? "No charts match these filters." : "No charts yet. Generate one from a song, or import one in Manage charts.") : "No tracks here yet.");
    }
  }

  /** Expands a Local Charts song and selects one of its difficulties. */
  function expandSong(s: SongItem, land: "first" | "last" | "chosen"): void {
    ctx.sel.localSong = songRowKey(s);
    rebuild(`s:${songRowKey(s)}`);
    const head = sel;
    const diffs: number[] = [];
    for (let i = head + 1; i < items.length && items[i]!.kind === "diff"; i++) diffs.push(i);
    if (diffs.length) {
      const entry = (items[head] as Extract<Item, { kind: "song" }>).entry;
      const chosen = chosenRecord(entry);
      const ci = diffs.find((i) => (items[i] as Extract<Item, { kind: "diff" }>).record === chosen);
      sel = land === "first" ? diffs[0]! : land === "last" ? diffs[diffs.length - 1]! : (ci ?? diffs[0]!);
    }
    afterMove();
  }

  /** Moves the selection; songs in Local Charts expand into their difficulties. */
  function move(delta: number): void {
    if (!items.length) return;
    let next = Math.max(0, Math.min(items.length - 1, sel + delta));
    const cur = items[sel];
    // Skip the header of the song already expanded (moving up out of its difficulties).
    const target = items[next];
    if (target?.kind === "song" && target.song && cur?.kind === "diff" && songRowKey(target.song) === songRowKey(cur.song)) {
      const beyond = next + Math.sign(delta);
      if (beyond < 0 || beyond >= items.length) return;
      next = beyond;
    }
    if (next === sel) return;
    jump(next, delta < 0 ? "last" : "first");
  }

  function jump(i: number, land: "first" | "last" | "chosen" = "chosen"): void {
    const it = items[i];
    if (!it) return;
    if (it.kind === "song" && it.song) return void expandSong(it.song, land);
    sel = i;
    if (it.kind === "diff") ctx.sel.diffChoice.set(it.entry.key, it.record.chart.id!);
    afterMove();
  }

  /** Jumps to the previous/next song (Local Charts: skipping difficulties and folders). */
  function moveSong(dir: 1 | -1): void {
    const cur = items[sel];
    const curSong = cur && cur.kind !== "folder" ? cur.entry.key : null;
    for (let i = sel + dir; i >= 0 && i < items.length; i += dir) {
      const it = items[i]!;
      if (it.kind === "song" && it.entry.key !== curSong) return jump(i, "chosen");
    }
  }

  function afterMove(): void {
    const it = items[sel];
    ctx.sel.selectedKey = it?.key ?? null;
    const songs = items.filter((x) => x.kind === "song").length;
    const pos = items.slice(0, sel + 1).filter((x) => x.kind === "song").length;
    countEl.textContent = !items.length ? "" : isLocal() ? `${Math.max(1, pos)} / ${songs} songs` : `${sel + 1} / ${items.length}`;
    layoutWheel();
    renderDetail();
    updatePreview();
    keysHint.textContent = isLocal()
      ? "↑ ↓  move  ·  ← →  song  ·  Enter  play / open folder  ·  P  practice  ·  F2  random  ·  /  search"
      : "↑ ↓  scroll  ·  Enter  play  ·  P  practice  ·  F2  random  ·  /  search  ·  S  settings";
  }

  /** Preview the selected song (Spotify tracks only), after a short delay. */
  function updatePreview(): void {
    const p = ctx.opts.preview;
    if (!p) return;
    const it = items[sel];
    const uri = it && it.kind !== "folder" && it.entry.trackUri?.startsWith("spotify:track:") ? it.entry.trackUri : null;
    const node = it ? [...nodes.entries()].find(([k]) => k.endsWith(`|${it.key}`))?.[1] ?? null : null;
    p.select(uri, node);
  }

  // ---------- Wheel ----------
  function wheelRow(it: Item, i: number): HTMLElement {
    let row: HTMLElement;
    if (it.kind === "folder") {
      row = el(
        "div",
        { className: `smania-wheel-row is-folder${it.open ? " is-open" : ""}`, role: "option", id: `smania-opt-${i}`, "aria-expanded": String(it.open) },
        el("span", { className: "smania-folder-caret", "aria-hidden": "true" }),
        el("div", { className: "smania-wheel-text" }, el("span", { className: "smania-wheel-title" }, it.label), el("span", { className: "smania-wheel-sub" }, `${it.count} song${it.count === 1 ? "" : "s"}`)),
      );
    } else if (it.kind === "diff") {
      const st = chartStars(it.record.chart);
      const pb = pbOf(it.record);
      row = el(
        "div",
        { className: `smania-wheel-row is-diff is-${starBand(st)}`, role: "option", id: `smania-opt-${i}`, style: `--lv:${Math.min(1, st / 7).toFixed(2)}` },
        art(it.entry, "smania-wheel-art"),
        el(
          "div",
          { className: "smania-wheel-text" },
          el("span", { className: "smania-wheel-title" }, it.record.chart.meta.difficulty, it.record.kind === "generated" ? el("i", { className: "smania-gen", title: "Automatically generated" }, "GEN") : ""),
          el("span", { className: "smania-wheel-sub" }, `${it.entry.title} · ${it.record.chart.notes.length} notes`),
        ),
        el("span", { className: "smania-eq", "aria-label": "Previewing", title: "Previewing" }, el("i"), el("i"), el("i")),
        pb ? el("span", { className: `smania-pb-chip is-${pb.best.grade.toLowerCase()}`, title: `Personal best ${pb.best.score.toLocaleString("en-US")} · ${(pb.best.accuracy * 100).toFixed(2)}%` }, pb.best.grade) : "",
        starPill(st),
      );
    } else {
      const e = it.entry;
      let tag: HTMLElement;
      if (it.song) {
        const stars = songStars(it.song.records);
        const best = it.song.records.map(pbOf).filter((x): x is BestRecord => !!x);
        tag = el(
          "span",
          { className: "smania-song-stars" },
          best.length ? el("span", { className: "smania-pb-chip is-played", title: `Played ${best.reduce((a, b) => a + b.plays, 0)} times` }, `${best.length}/${it.song.records.length} cleared`) : "",
          el("span", { className: "smania-diff-dots", "aria-label": `${stars.length} difficulties` }, ...stars.map((s) => el("i", { className: `is-${starBand(s)}`, title: `★ ${fmtStars(s)}` }))),
          el("span", { className: "smania-stars-range" }, stars.length > 1 ? `★ ${fmtStars(Math.min(...stars))}–${fmtStars(Math.max(...stars))}` : `★ ${fmtStars(stars[0] ?? 0)}`),
        );
      } else {
        const stars = songStars(e.charts);
        tag = e.charts.length
          ? el("span", { className: "smania-tag is-chart", title: kindSummary(e.charts) }, e.charts.length === 1 ? e.charts[0]!.chart.meta.difficulty : `${e.charts.length} charts`, el("b", null, ` ★${fmtStars(Math.max(...stars))}`))
          : el("span", { className: "smania-tag is-none" }, "No chart");
      }
      row = el(
        "div",
        { className: `smania-wheel-row${it.song ? " is-song" : ""}`, role: "option", id: `smania-opt-${i}`, "data-uri": e.trackUri ?? undefined },
        art(e, "smania-wheel-art"),
        el("div", { className: "smania-wheel-text" }, el("span", { className: "smania-wheel-title" }, e.title), el("span", { className: "smania-wheel-sub" }, e.artists)),
        el("span", { className: "smania-eq", "aria-label": "Previewing", title: "Previewing" }, el("i"), el("i"), el("i")),
        tag,
      );
    }
    row.addEventListener("click", () => {
      const at = items.findIndex((x) => x.key === it.key);
      if (at < 0) return;
      if (it.kind === "folder") return toggleFolder(it);
      if (at === sel) return primary(false);
      jump(at, "chosen");
    });
    return row;
  }

  function toggleFolder(it: Extract<Item, { kind: "folder" }>): void {
    const st = ctx.sel.local;
    if (st.collapsed.has(it.folderKey)) st.collapsed.delete(it.folderKey);
    else st.collapsed.add(it.folderKey);
    saveLocalPrefs(st);
    rebuild(it.key);
    afterMove();
  }

  /** Positions the rows around the selection along a gentle arc. */
  function layoutWheel(): void {
    const h = wheel.clientHeight || 520;
    const mid = h / 2;
    const keep = new Set<string>();
    for (let d = -WHEEL_RADIUS; d <= WHEEL_RADIUS; d++) {
      const i = sel + d;
      const it = items[i];
      if (!it) continue;
      const k = `${i}|${it.key}`;
      keep.add(k);
      let node = nodes.get(k);
      if (!node) {
        node = wheelRow(it, i);
        nodes.set(k, node);
        wheel.append(node);
      }
      const a = Math.abs(d);
      const y = d === 0 ? mid - SELECTED_H / 2 : mid + Math.sign(d) * (SELECTED_H / 2 + (a - 1) * ROW_H + 6) - (d < 0 ? ROW_H : 0);
      const indent = it.kind === "diff" ? 26 : it.kind === "folder" ? -10 : 0;
      node.style.transform = `translate3d(${(a * a * 3.2 + indent).toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      node.style.opacity = String(Math.max(0, 1 - a * 0.12));
      node.classList.toggle("is-selected", d === 0);
      node.setAttribute("aria-selected", String(d === 0));
    }
    for (const [k, n] of nodes) {
      if (!keep.has(k)) {
        n.remove();
        nodes.delete(k);
      }
    }
    if (items.length) wheel.setAttribute("aria-activedescendant", `smania-opt-${sel}`);
    else wheel.removeAttribute("aria-activedescendant");
  }

  // ---------- Local Charts toolbar ----------
  function renderLocalBar(): void {
    localBar.hidden = !isLocal();
    if (!isLocal()) return;
    const st = ctx.sel.local;
    const select = <T extends string>(label: string, value: T, labels: Record<T, string>, set: (v: T) => void) => {
      const s = el("select", { className: "smania-localbar-select", "aria-label": label }, ...(Object.keys(labels) as T[]).map((k) => el("option", { value: k }, labels[k])));
      s.value = value;
      s.addEventListener("change", () => {
        set(s.value as T);
        saveLocalPrefs(st);
        const cur = items[sel];
        applyFilterKeep(cur && cur.kind !== "folder" ? cur.entry.key : null);
      });
      return s;
    };
    const kinds = (["all", "generated", "authored", "built-in"] as const).map((k) => {
      const b = el("button", { type: "button", className: "smania-chip-btn", "aria-pressed": String(st.kind === k) }, k === "all" ? "All" : KIND_LABELS[k]);
      b.addEventListener("click", () => {
        st.kind = k;
        saveLocalPrefs(st);
        renderLocalBar();
        applyFilterKeep(null);
      });
      return b;
    });
    localBar.replaceChildren(
      el("div", { className: "smania-chips", role: "group", "aria-label": "Chart type" }, ...kinds),
      select("Difficulty filter", st.stars, STAR_LABELS, (v: StarFilter) => (st.stars = v)),
      select("Sort songs", st.sort, SORT_LABELS, (v: LocalSort) => (st.sort = v)),
      select("Folders", st.group, GROUP_LABELS, (v: LocalGroup) => (st.group = v)),
    );
  }

  /** Re-applies filters, keeping the same song selected when it is still shown. */
  function applyFilterKeep(songKey: string | null): void {
    items = buildItems();
    const i = songKey ? items.findIndex((it) => it.kind === "song" && it.entry.key === songKey) : -1;
    for (const n of nodes.values()) n.remove();
    nodes.clear();
    if (i >= 0) return jump(i, "chosen");
    ctx.sel.localSong = null;
    ctx.sel.selectedKey = null;
    applyFilter();
  }

  // ---------- Detail ----------
  function renderDetail(): void {
    const it = items[sel] ?? null;
    if (it?.kind === "folder") {
      detail.dataset["key"] = it.key;
      bg.style.backgroundImage = "";
      bg.classList.remove("has-art");
      const b = el("button", { type: "button", className: "smania-btn" }, it.open ? "Collapse folder" : "Open folder");
      b.addEventListener("click", () => toggleFolder(it));
      detail.replaceChildren(el("div", { className: "smania-kicker" }, GROUP_LABELS[ctx.sel.local.group]), el("h1", { className: "smania-detail-title" }, it.label), el("div", { className: "smania-detail-sub" }, `${it.count} song${it.count === 1 ? "" : "s"}`), el("div", { className: "smania-detail-actions" }, b));
      return;
    }
    const e = it?.entry ?? null;
    detail.classList.toggle("is-same", !!e && detail.dataset["key"] === e.key);
    detail.dataset["key"] = e?.key ?? "";
    bg.style.backgroundImage = e?.artUrl ? `url("${e.artUrl}")` : "";
    bg.classList.toggle("has-art", !!e?.artUrl);
    if (!e) {
      detail.replaceChildren(el("div", { className: "smania-detail-empty" }, wheel.classList.contains("is-loading") ? "Loading…" : "Pick a song."));
      return;
    }
    const actions = el("div", { className: "smania-detail-actions" });
    const note = el("p", { className: "smania-note", hidden: true });
    const say = (msg: string, error = false) => {
      note.hidden = !msg;
      note.textContent = msg;
      note.classList.toggle("is-error", error);
    };
    const rec = chosenRecord(e);
    const isSpotify = !!e.trackUri?.startsWith("spotify:track:");
    let diffRow: HTMLElement | string = "";
    if (e.charts.length) {
      diffRow = el(
        "div",
        { className: "smania-diffs", role: "group", "aria-label": "Difficulty" },
        ...[...e.charts]
          .sort((a, b) => chartStars(a.chart) - chartStars(b.chart))
          .map((r) => {
            const st = chartStars(r.chart);
            const b = el(
              "button",
              { type: "button", className: `smania-diff-btn is-${starBand(st)}`, "aria-pressed": String(r === rec), "data-diff": r.chart.meta.difficulty.toLowerCase(), style: `--lv:${Math.min(1, st / 7).toFixed(2)}` },
              el("b", null, r.chart.meta.difficulty),
              el("span", null, `★ ${fmtStars(st)}`),
              r.kind === "generated" ? el("i", { title: "Automatically generated" }, "GEN") : "",
            );
            b.addEventListener("click", () => {
              ctx.sel.diffChoice.set(e.key, r.chart.id!);
              const at = items.findIndex((x) => x.kind === "diff" && x.record === r);
              if (at >= 0) return jump(at);
              renderDetail();
            });
            return b;
          }),
      );
    }
    if (rec) {
      const playBtn = el("button", { type: "button", className: "smania-btn is-play" }, "Play");
      playBtn.addEventListener("click", () => primary(false, say));
      const practiceBtn = el("button", { type: "button", className: "smania-btn", title: "Simulated clock at an adjustable speed (no music)" }, "Practice");
      practiceBtn.addEventListener("click", () => primary(true, say));
      const rates = el(
        "div",
        { className: "smania-segs", role: "group", "aria-label": "Practice speed" },
        ...PRACTICE_RATES.map((r) => {
          const b = el("button", { type: "button", className: "smania-seg", "aria-pressed": String(r === ctx.settings.practiceRate) }, `${r}×`);
          b.addEventListener("click", () => {
            ctx.setSettings({ ...ctx.settings, practiceRate: r });
            renderDetail();
          });
          return b;
        }),
      );
      actions.append(playBtn, el("div", { className: "smania-detail-row" }, practiceBtn, rates));
    }
    if (isSpotify && ctx.opts.spotifyAnalysis) {
      const gen = el("button", { type: "button", className: rec ? "smania-btn is-ghost" : "smania-btn is-play" }, rec ? "Regenerate charts" : "Generate charts");
      gen.addEventListener("click", async () => {
        gen.disabled = true;
        say("Reading Spotify's analysis for this track…");
        try {
          const a = await ctx.opts.spotifyAnalysis!(e.trackUri!);
          if (!a) return say("Spotify has no audio analysis for this track, so charts can't be generated for it.", true);
          const set = generateChartSet(a, { trackId: e.trackUri, title: e.title, artist: e.artists, album: e.album, source: "spotify-analysis" });
          await ctx.chartLib.save(set);
          await ctx.refreshCharts();
          e.charts = ctx.chartRecords.filter((r) => r.chart.meta.trackId === e.trackUri);
          const cache = ctx.sel.trackCache.get(ctx.sel.current.id);
          if (cache) for (const x of cache) if (x.trackUri === e.trackUri) x.charts = e.charts;
          ctx.sel.diffChoice.set(e.key, set.find((x) => x.meta.difficulty === "Normal")?.id ?? set[0]!.id!);
          songEntries.clear();
          rebuild();
          afterMove();
        } catch (err) {
          say(`Generation failed: ${err instanceof Error ? err.message : String(err)}`, true);
        } finally {
          gen.disabled = false;
        }
      });
      actions.append(gen);
    }
    if (isSpotify) {
      const listen = el("button", { type: "button", className: "smania-btn" }, "Play in Spotify");
      listen.addEventListener("click", () => listenIn(e, say));
      actions.append(listen);
      if (!rec && ctx.opts.playback) {
        const synced = el("button", { type: "button", className: "smania-btn" }, "Play test chart");
        synced.addEventListener("click", () => ctx.play(ctx.charts[1] ?? ctx.charts[0]!, false, { uri: e.trackUri!, title: e.title, artists: e.artists, contextUri: contextUri() }));
        actions.append(synced);
      }
    }
    const ch = rec?.chart;
    const holds = ch?.notes.filter((n) => n.end !== undefined).length ?? 0;
    const stars = ch ? chartStars(ch) : 0;
    detail.replaceChildren(
      el("div", { className: "smania-detail-art" }, art(e, "smania-detail-img")),
      el("div", { className: "smania-kicker" }, ctx.sel.current.name),
      el("h1", { className: "smania-detail-title" }, e.title),
      el("div", { className: "smania-detail-sub" }, e.artists, e.album && !isLocal() ? el("span", null, ` · ${e.album}`) : null),
      ch ? el("div", { className: "smania-detail-rating" }, starPill(stars, "is-big"), el("span", null, ch.meta.difficulty)) : "",
      el(
        "dl",
        { className: "smania-detail-meta" },
        el("dt", null, "Length"),
        el("dd", null, e.durationMs ? fmtTime(e.durationMs) : "—"),
        el("dt", null, "Chart"),
        el("dd", null, ch ? `${ch.notes.length} notes · ${holds} holds${ch.meta.generator?.analysis?.bpm ? ` · ~${Math.round(ch.meta.generator.analysis.bpm)} BPM` : ""}` : "None yet"),
        el("dt", null, "Origin"),
        el(
          "dd",
          null,
          !rec ? "—" : rec.kind === "generated" ? `Generated (${ch!.meta.source === "spotify-analysis" ? "Spotify analysis" : "local audio analysis"})` : `${KIND_LABELS[rec.kind]}${ch!.meta.creator ? ` · by ${ch!.meta.creator}` : ""}`,
        ),
      ),
      diffRow,
      rec ? pbBlock(rec) : "",
      !rec && isSpotify ? el("p", { className: "smania-note" }, ctx.opts.spotifyAnalysis ? "No chart for this song yet. Generate one from Spotify's analysis, play the test chart in sync, or just listen." : "No chart for this song yet.") : "",
      actions,
      note,
    );
  }

  /** Personal best of the chosen difficulty (this exact chart version). */
  function pbBlock(rec: ChartRecord): HTMLElement {
    const pb = pbOf(rec);
    if (!pb) {
      return el("div", { className: "smania-detail-pb is-empty" }, el("span", { className: "smania-pb-label" }, "Personal best"), el("span", null, hasOlderRecord(rec.chart) ? "Not played since this chart was regenerated." : "Not cleared yet."));
    }
    return el(
      "div",
      { className: "smania-detail-pb" },
      el("span", { className: `smania-pb-grade is-${pb.best.grade.toLowerCase()}` }, pb.best.grade),
      el(
        "div",
        { className: "smania-detail-pb-body" },
        el("span", { className: "smania-pb-label" }, "Personal best"),
        el("b", null, pb.best.score.toLocaleString("en-US")),
        el("span", null, `${(pb.best.accuracy * 100).toFixed(2)}% · ${pb.best.maxCombo} combo${pb.best.fullCombo ? " · FC" : ""} · ${pb.plays} play${pb.plays === 1 ? "" : "s"}`),
      ),
    );
  }

  function chosenRecord(e: Entry): ChartRecord | null {
    if (!e.charts.length) return null;
    const id = ctx.sel.diffChoice.get(e.key);
    return e.charts.find((r) => r.chart.id === id) ?? e.charts.find((r) => r.chart.meta.difficulty === "Normal") ?? e.charts[Math.floor((e.charts.length - 1) / 2)]!;
  }

  /** Spotify context of the list on screen, so playback continues through it. */
  function contextUri(): string | undefined {
    const src = ctx.sel.current;
    if (src.contextUri) return src.contextUri;
    if (src.list?.kind === "playlist") return src.list.uri;
    if (src.list?.kind === "liked") return likedContextUri();
    return undefined;
  }

  function listenIn(e: Entry, say: (m: string, err?: boolean) => void): void {
    if (!e.trackUri || !ctx.opts.library) return;
    ctx.opts.preview?.stop();
    ctx.opts.library.play(e.trackUri, contextUri()).catch((err: unknown) => say(`Couldn't start playback: ${err instanceof Error ? err.message : String(err)}`, true));
  }

  function primary(practice: boolean, say: (m: string, err?: boolean) => void = () => {}): void {
    const it = items[sel];
    if (!it) return;
    if (it.kind === "folder") return toggleFolder(it);
    const e = it.entry;
    ctx.opts.preview?.stop();
    const rec = it.kind === "diff" ? it.record : chosenRecord(e);
    if (rec) {
      ctx.playChart(rec.chart, practice, (msg) => {
        say(msg);
        void ctx.supplyAudioAndPlay(rec.chart, say);
      }, contextUri());
    } else if (practice && e.trackUri?.startsWith("spotify:track:") && ctx.opts.playback) {
      ctx.play(ctx.charts[1] ?? ctx.charts[0]!, false, { uri: e.trackUri, title: e.title, artists: e.artists, contextUri: contextUri() });
    } else listenIn(e, say);
  }

  // ---------- Input ----------
  let wheelAccum = 0;
  let lastWheelAt = 0;
  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    const steps = wheelSteps(ev.deltaY, ev.deltaMode, wheelAccum, ev.timeStamp - lastWheelAt);
    lastWheelAt = ev.timeStamp;
    wheelAccum = steps.carry;
    if (steps.move) move(steps.move);
  };
  wheel.addEventListener("wheel", onWheel, { passive: false });
  filterInput.addEventListener("input", () => {
    ctx.sel.filter = filterInput.value;
    ctx.sel.localSong = null;
    applyFilter();
  });
  filterInput.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      move(ev.key === "ArrowDown" ? 1 : -1);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      primary(false);
    } else if (ev.key === "Escape") {
      filterInput.blur();
    }
  });
  const resize = new ResizeObserver(() => layoutWheel());
  resize.observe(wheel);
  // The wheel can reach its final height after the first layout (screen entrance, fonts):
  // lay out again shortly after mounting, in case the observer fires late.
  const settle = [setTimeout(() => layoutWheel(), 120), setTimeout(() => layoutWheel(), 600)];

  const offKeys = ctx.keys({
    ArrowUp: (e) => (e.preventDefault(), move(-1)),
    ArrowDown: (e) => (e.preventDefault(), move(1)),
    ArrowLeft: (e) => {
      const it = items[sel];
      if (it?.kind === "folder" && it.open) return toggleFolder(it);
      if (isLocal()) (e.preventDefault(), moveSong(-1));
    },
    ArrowRight: (e) => {
      const it = items[sel];
      if (it?.kind === "folder" && !it.open) return toggleFolder(it);
      if (isLocal()) (e.preventDefault(), moveSong(1));
    },
    PageUp: (e) => (e.preventDefault(), move(-6)),
    PageDown: (e) => (e.preventDefault(), move(6)),
    Home: (e) => (e.preventDefault(), jump(0, "first")),
    End: (e) => (e.preventDefault(), jump(items.length - 1, "last")),
    Enter: (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.tagName === "BUTTON" || t?.tagName === "SELECT") return; // let the focused control act
      e.preventDefault();
      primary(false);
    },
    KeyP: () => primary(true),
    F2: (e) => (e.preventDefault(), randomSong()),
    KeyS: () => ctx.go.settings(),
    Slash: (e) => (e.preventDefault(), filterInput.focus()),
  });

  // Now playing ("on air").
  let unsubscribe: (() => void) | undefined;
  if (ctx.opts.playback) unsubscribe = mountSongInfo(onAir, ctx.opts.playback, { kicker: "On air" });
  else onAir.hidden = true;

  renderLibrary();
  void loadEntries();
  if (ctx.opts.library && ctx.sel.libItems === null) {
    ctx.sel.libLoading ??= ctx.opts.library
      .items()
      .then((libItems) => {
        ctx.sel.libItems = libItems;
        ctx.sel.libError = null;
      })
      .catch((e: unknown) => {
        ctx.sel.libError = e instanceof Error ? e.message : String(e);
        ctx.sel.libLoading = null; // allow a retry next time the screen opens
      });
    void ctx.sel.libLoading.then(() => !disposed && renderLibrary());
  }
  wheel.focus({ preventScroll: true });

  const unmountBg = mountBackground(c.querySelector(".smania-select") as HTMLElement, "select", true);
  return () => {
    disposed = true;
    ctx.opts.preview?.stop();
    unmountBg();
    offKeys();
    unsubscribe?.();
    resize.disconnect();
    settle.forEach(clearTimeout);
    wheel.removeEventListener("wheel", onWheel);
  };
}
