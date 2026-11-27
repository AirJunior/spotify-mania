// Song select: library panel, song wheel and the selected-song detail panel.

import { KIND_LABELS, groupBySong, type ChartRecord } from "../../charts/chart-library.ts";
import { generateChartSet } from "../../analysis/chart-generator.ts";
import { mountSongInfo } from "../song-info.ts";
import { TYPE_LABELS } from "../library-model.ts";
import { PRACTICE_RATES } from "../../settings/settings.ts";
import { el } from "../dom.ts";
import { logo } from "../logo.ts";
import { libraryControls } from "../library-controls.ts";
import { fmtTime } from "../game-screen.ts";

import type { AppContext } from "./context.ts";
import { art, groupEntry, trackEntry, type Entry, type Source } from "./context.ts";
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

export function mountSelect(ctx: AppContext, c: HTMLElement): () => void {
  let disposed = false;
  let entries: Entry[] = [];
  let visible: Entry[] = [];
  let sel = 0;
  const nodes = new Map<string, HTMLElement>();

  const bg = el("div", { className: "smania-bg", "aria-hidden": "true" });
  const lib = libraryControls(ctx.sel.lib, { viewStyle: "icon", onChange: () => renderLibrary() });
  const libList = el("div", { className: "smania-lib-list", role: "list" });
  const sourceNav = el("nav", { className: "smania-library", "aria-label": "Your library" }, lib.search, el("div", { className: "smania-lib-bar" }, lib.chips, lib.sort, lib.view), libList);
  const filterInput = el("input", { className: "smania-filter", type: "search", placeholder: "Filter songs", "aria-label": "Filter songs", spellcheck: "false" });
  filterInput.value = ctx.sel.filter;
  const countEl = el("span", { className: "smania-count" });
  const wheel = el("div", { className: "smania-wheel", role: "listbox", tabindex: "0", "aria-label": "Songs" });
  const wheelState = el("div", { className: "smania-wheel-state" });
  const detail = el("aside", { className: "smania-detail", "aria-live": "polite" });
  const onAir = el("div", { className: "smania-onair" });

  const settingsBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Settings");
  settingsBtn.addEventListener("click", () => ctx.go.settings());
  const diagBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Diagnostics");
  diagBtn.addEventListener("click", () => ctx.go.diagnostics());
  const chartsBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Charts");
  chartsBtn.addEventListener("click", () => ctx.go.charts());

  c.append(
    el(
      "div",
      { className: "smania-select" },
      bg,
      el(
        "header",
        { className: "smania-topline" },
        logo(),
        el("div", { className: "smania-topline-actions" }, chartsBtn, diagBtn, settingsBtn),
      ),
      el(
        "div",
        { className: "smania-select-body" },
        el("div", { className: "smania-rail" }, el("div", { className: "smania-kicker" }, "Your library"), sourceNav, onAir),
        el(
          "section",
          { className: "smania-wheel-area" },
          el("div", { className: "smania-wheel-head" }, filterInput, countEl),
          wheel,
          wheelState,
        ),
        detail,
      ),
      el("footer", { className: "smania-keys" }, "↑ ↓  scroll  ·  Enter  play  ·  P  practice  ·  /  filter  ·  S  settings"),
    ),
  );

  // Library panel: chips filter by type, sort uses only fields the data has,
  // search combines with the active filter. Playlists and Liked Songs load
  // into the wheel; albums, artists and podcasts open their Spotify page.
  const useSource = (s: Source) => {
    if (s.id === ctx.sel.current.id) return;
    ctx.sel.current = s;
    ctx.sel.selectedKey = null;
    renderLibrary();
    void loadEntries();
  };
  const libRow = (opts2: { key: string; name: string; sub: string; img: string | null; active: boolean; onClick: () => void; external?: boolean }) => {
    const b = el(
      "button",
      { type: "button", className: `smania-lib-item${opts2.active ? " is-active" : ""}`, role: "listitem", title: opts2.external ? "Opens in Spotify" : opts2.name },
      opts2.img ? el("img", { className: "smania-lib-img", src: opts2.img, alt: "", loading: "lazy" }) : el("span", { className: "smania-lib-img is-sleeve", "aria-hidden": "true" }, opts2.name[0]?.toUpperCase() ?? "♪"),
      el("span", { className: "smania-lib-text" }, el("span", { className: "smania-lib-name" }, opts2.name), el("span", { className: "smania-lib-sub" }, opts2.sub)),
      opts2.external ? el("span", { className: "smania-lib-ext", "aria-hidden": "true" }, "↗") : null,
    );
    b.addEventListener("click", opts2.onClick);
    return b;
  };
  function renderLibrary(): void {
    const items = ctx.sel.libItems ?? [];
    const shown = lib.apply(items);
    const hasLibrary = !!ctx.opts.library;
    lib.chips.hidden = !hasLibrary;
    lib.sort.hidden = !hasLibrary || items.length === 0;
    lib.view.hidden = !hasLibrary;
    libList.classList.toggle("is-grid", ctx.sel.lib.view === "grid");
    // Rows.
    const rows: HTMLElement[] = [];
    const q = ctx.sel.lib.query.trim().toLowerCase();
    if (lib.activeFilter === "all" && (!q || "local charts".includes(q))) {
      rows.push(libRow({ key: "test", name: "Local charts", sub: `${ctx.chartRecords.length || ctx.charts.length} charts · built-in, generated, imported`, img: null, active: ctx.sel.current.id === "test", onClick: () => useSource(ctx.sel.testSource) }));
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
  const renderSources = renderLibrary;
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
    if (source.preset) {
      await ctx.refreshCharts();
      if (disposed || ctx.sel.current.id !== source.id) return;
      setEntries(source.preset.map((t) => trackEntry(t, ctx.chartRecords)));
      return;
    }
    if (!source.list) {
      await ctx.refreshCharts();
      if (disposed || ctx.sel.current.id !== source.id) return;
      setEntries(groupBySong(ctx.chartRecords).map(groupEntry));
      return;
    }
    const cached = ctx.sel.trackCache.get(source.id);
    if (cached) return setEntries(cached.map((e) => ({ ...e, charts: ctx.chartRecords.filter((r) => r.chart.meta.trackId === e.trackUri) })));
    wheel.classList.add("is-loading");
    setState(null);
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
  }

  function applyFilter(): void {
    const q = ctx.sel.filter.trim().toLowerCase();
    visible = q ? entries.filter((e) => `${e.title} ${e.artists} ${e.album}`.toLowerCase().includes(q)) : entries;
    const idx = ctx.sel.selectedKey ? visible.findIndex((e) => e.key === ctx.sel.selectedKey) : -1;
    sel = idx >= 0 ? idx : 0;
    for (const n of nodes.values()) n.remove();
    nodes.clear();
    countEl.textContent = visible.length ? `${sel + 1} / ${visible.length}` : "";
    if (!wheel.classList.contains("is-loading") && !wheelState.querySelector("button")) {
      setState(visible.length ? null : q ? `Nothing matches "${ctx.sel.filter.trim()}".` : "No tracks here yet.");
    }
    layoutWheel();
    renderDetail();
  }

  function select(i: number): void {
    if (!visible.length) return;
    const next = Math.max(0, Math.min(visible.length - 1, i));
    if (next === sel) return;
    sel = next;
    ctx.sel.selectedKey = visible[sel]!.key;
    countEl.textContent = `${sel + 1} / ${visible.length}`;
    layoutWheel();
    renderDetail();
  }

  function wheelRow(entry: Entry, i: number): HTMLElement {
    const row = el(
      "div",
      { className: "smania-wheel-row", role: "option", id: `smania-opt-${i}`, "data-uri": entry.trackUri ?? undefined },
      art(entry, "smania-wheel-art"),
      el(
        "div",
        { className: "smania-wheel-text" },
        el("span", { className: "smania-wheel-title" }, entry.title),
        el("span", { className: "smania-wheel-sub" }, entry.artists),
      ),
      el("span", { className: "smania-eq", "aria-label": "Previewing", title: "Previewing" }, el("i"), el("i"), el("i")),
      el(
        "span",
        { className: `smania-tag ${entry.charts.length ? "is-chart" : "is-none"}` },
        entry.charts.length === 0 ? "No chart" : entry.charts.length === 1 ? entry.charts[0]!.chart.meta.difficulty : `${entry.charts.length} charts`,
      ),
    );
    row.addEventListener("click", () => {
      ctx.opts.preview?.stop();
      if (visible[sel] === entry) primary(false);
      else select(i);
    });
    if (entry.trackUri && ctx.opts.preview) {
      const uri = entry.trackUri;
      let hintTimer: ReturnType<typeof setTimeout> | undefined;
      row.addEventListener("pointerenter", () => {
        ctx.opts.preview!.hover(uri, row);
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => {
          const p = ctx.opts.preview!;
          const hint = p.status === "unavailable" ? "No preview" : p.status === "error" ? "Preview failed" : p.lastDetail.startsWith("Skipped") ? "Music playing" : "";
          row.dataset["previewHint"] = hint;
          row.title = hint === "Music playing" ? "Previews are set to play only while Spotify is paused (Settings)." : hint;
        }, 1500);
      });
      row.addEventListener("pointerleave", () => {
        clearTimeout(hintTimer);
        delete row.dataset["previewHint"];
        ctx.opts.preview!.leave();
      });
    }
    return row;
  }

  /** Positions the rows around the selection along a gentle arc. */
  function layoutWheel(): void {
    const h = wheel.clientHeight || 520;
    const mid = h / 2;
    const keep = new Set<string>();
    for (let d = -WHEEL_RADIUS; d <= WHEEL_RADIUS; d++) {
      const i = sel + d;
      const entry = visible[i];
      if (!entry) continue;
      const k = `${i}:${entry.key}`;
      keep.add(k);
      let node = nodes.get(k);
      if (!node) {
        node = wheelRow(entry, i);
        nodes.set(k, node);
        wheel.append(node);
      }
      const a = Math.abs(d);
      const y = d === 0 ? mid - SELECTED_H / 2 : mid + Math.sign(d) * (SELECTED_H / 2 + (a - 1) * ROW_H + 6) - (d < 0 ? ROW_H : 0);
      node.style.transform = `translate3d(${(a * a * 3.2).toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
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
    if (visible.length) wheel.setAttribute("aria-activedescendant", `smania-opt-${sel}`);
    else wheel.removeAttribute("aria-activedescendant");
  }

  function renderDetail(): void {
    const e = visible[sel] ?? null;
    // Entrance motion only when the song changes (not on a difficulty click).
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
        ...e.charts.map((r) => {
          const b = el(
            "button",
            { type: "button", className: "smania-diff-btn", "aria-pressed": String(r === rec), "data-diff": r.chart.meta.difficulty.toLowerCase(), style: `--lv:${Math.min(1, (r.chart.meta.level ?? 0) / 10).toFixed(2)}` },
            el("b", null, r.chart.meta.difficulty),
            el("span", null, r.chart.meta.level ? `Lv ${r.chart.meta.level}` : ""),
            r.kind === "generated" ? el("i", { title: "Automatically generated" }, "GEN") : "",
          );
          b.addEventListener("click", () => {
            ctx.sel.diffChoice.set(e.key, r.chart.id!);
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
          if (cache) for (const c of cache) if (c.trackUri === e.trackUri) c.charts = e.charts;
          ctx.sel.diffChoice.set(e.key, set.find((c) => c.meta.difficulty === "Normal")?.id ?? set[0]!.id!);
          layoutWheelRefresh();
          renderDetail();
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
    const c = rec?.chart;
    const holds = c?.notes.filter((n) => n.end !== undefined).length ?? 0;
    detail.replaceChildren(
      el("div", { className: "smania-detail-art" }, art(e, "smania-detail-img")),
      el("div", { className: "smania-kicker" }, ctx.sel.current.name),
      el("h1", { className: "smania-detail-title" }, e.title),
      el("div", { className: "smania-detail-sub" }, e.artists, e.album ? el("span", null, ` · ${e.album}`) : null),
      el(
        "dl",
        { className: "smania-detail-meta" },
        el("dt", null, "Length"),
        el("dd", null, e.durationMs ? fmtTime(e.durationMs) : "—"),
        el("dt", null, "Chart"),
        el("dd", null, c ? `${c.meta.difficulty} · Lv ${c.meta.level ?? "?"} · ${c.notes.length} notes · ${holds} holds` : "None yet"),
        el("dt", null, "Origin"),
        el(
          "dd",
          null,
          !rec
            ? "—"
            : rec.kind === "generated"
              ? `Generated automatically (${c!.meta.source === "spotify-analysis" ? "Spotify analysis" : "local audio analysis"}${c!.meta.generator?.analysis?.bpm ? ` · ~${Math.round(c!.meta.generator.analysis.bpm)} BPM` : ""})`
              : `${KIND_LABELS[rec.kind]}${c!.meta.creator ? ` · by ${c!.meta.creator}` : ""}`,
        ),
      ),
      diffRow,
      rec?.kind === "generated" ? el("p", { className: "smania-note" }, "Generated charts follow detected beats and onsets. Expect misplaced or missing notes; they are a starting point, not a transcription.") : "",
      !rec && isSpotify ? el("p", { className: "smania-note" }, ctx.opts.spotifyAnalysis ? "No chart for this song yet. Generate one from Spotify's analysis, play the test chart in sync, or just listen." : "No chart for this song yet.") : "",
      actions,
      note,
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
    ctx.opts.library.play(e.trackUri, contextUri()).catch((err: unknown) => say(`Couldn't start playback: ${err instanceof Error ? err.message : String(err)}`, true));
  }

  function primary(practice: boolean, say: (m: string, err?: boolean) => void = () => {}): void {
    const e = visible[sel];
    if (!e) return;
    const rec = chosenRecord(e);
    if (rec) {
      ctx.playChart(rec.chart, practice, (msg) => {
        say(msg);
        void ctx.supplyAudioAndPlay(rec.chart, say);
      }, contextUri());
    } else if (practice && e.trackUri?.startsWith("spotify:track:") && ctx.opts.playback) {
      ctx.play(ctx.charts[1] ?? ctx.charts[0]!, false, { uri: e.trackUri, title: e.title, artists: e.artists, contextUri: contextUri() });
    } else listenIn(e, say);
  }

  /** Rebuild wheel rows (their chart tags) after charts change. */
  function layoutWheelRefresh(): void {
    for (const n of nodes.values()) n.remove();
    nodes.clear();
    layoutWheel();
  }

  // Input: wheel scrolling, keys, filter.
  let wheelAccum = 0;
  let lastWheelAt = 0;
  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    const steps = wheelSteps(ev.deltaY, ev.deltaMode, wheelAccum, ev.timeStamp - lastWheelAt);
    lastWheelAt = ev.timeStamp;
    wheelAccum = steps.carry;
    if (steps.move) select(sel + steps.move);
  };
  wheel.addEventListener("wheel", onWheel, { passive: false });
  filterInput.addEventListener("input", () => {
    ctx.sel.filter = filterInput.value;
    applyFilter();
  });
  filterInput.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      select(sel + (ev.key === "ArrowDown" ? 1 : -1));
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      primary(false);
    } else if (ev.key === "Escape") {
      filterInput.blur();
    }
  });
  const resize = new ResizeObserver(() => layoutWheel());
  resize.observe(wheel);

  const offKeys = ctx.keys({
    ArrowUp: (e) => (e.preventDefault(), select(sel - 1)),
    ArrowDown: (e) => (e.preventDefault(), select(sel + 1)),
    PageUp: (e) => (e.preventDefault(), select(sel - 6)),
    PageDown: (e) => (e.preventDefault(), select(sel + 6)),
    Home: (e) => (e.preventDefault(), select(0)),
    End: (e) => (e.preventDefault(), select(visible.length - 1)),
    Enter: (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.tagName === "BUTTON") return; // let the focused button act
      e.preventDefault();
      primary(false);
    },
    KeyP: () => primary(true),
    KeyS: () => ctx.go.settings(),
    Slash: (e) => (e.preventDefault(), filterInput.focus()),
  });

  // Now playing ("on air").
  let unsubscribe: (() => void) | undefined;
  if (ctx.opts.playback) {
    unsubscribe = mountSongInfo(onAir, ctx.opts.playback, { kicker: "On air" });
  } else {
    onAir.hidden = true;
  }

  renderSources();
  void loadEntries();
  if (ctx.opts.library && ctx.sel.libItems === null) {
    ctx.sel.libLoading ??= ctx.opts.library
      .items()
      .then((items) => {
        ctx.sel.libItems = items;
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
    unmountBg();
    offKeys();
    unsubscribe?.();
    resize.disconnect();
    wheel.removeEventListener("wheel", onWheel);
  };
}

// ---------- Results ----------
