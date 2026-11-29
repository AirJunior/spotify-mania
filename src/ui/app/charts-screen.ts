// Chart management: list, filter, generate, import, export, delete, inspect.

import { KIND_LABELS, groupBySong, type ChartKind, type ChartRecord, type SongGroup } from "../../charts/chart-library.ts";
import { analyzePcm } from "../../analysis/rhythm.ts";
import { GENERATOR, generateChartSet } from "../../analysis/chart-generator.ts";
import { enhanceAnalysis } from "../../analysis/ml/enhance.ts";
import { loadModels } from "../../analysis/ml/runtime.ts";
import { decodeAudioFile } from "../../platform/html-audio-playback.ts";
import { hashString } from "../../core/chart/chart.ts";
import { mountInspector } from "../chart-inspector.ts";
import { transformChart } from "../../core/mods/transforms.ts";
import { selectionLabel } from "../../core/mods/registry.ts";
import { el } from "../dom.ts";
import { fmtTime } from "../game-screen.ts";

import type { AppContext } from "./context.ts";

export function mountCharts(ctx: AppContext, c: HTMLElement): () => void {
  let disposed = false;
  let kindFilter: "all" | ChartKind = "all";
  let query = "";
  let sort: "title" | "newest" | "count" = "title";
  /** Selected chart ids (for bulk delete) and expanded song groups. */
  const selected = new Set<string>();
  const open = new Set<string>();
  const tools = el("div", { className: "smania-charts-tools" });
  const status = el("div", { className: "smania-charts-status", role: "status", "aria-live": "polite" });
  const list = el("div", { className: "smania-charts-list" });
  const chips = el("div", { className: "smania-chips", role: "group", "aria-label": "Filter charts" });
  const search = el("input", { className: "smania-lib-search", type: "search", placeholder: "Search charts", "aria-label": "Search charts" });
  const storeNote = el("p", { className: "smania-note is-plain" });

  const report = (title: string, lines: string[] = [], error = false) => {
    status.replaceChildren(
      el("p", { className: `smania-note${error ? " is-error" : ""}` }, title),
      ...(lines.length ? [el("ul", { className: "smania-todo" }, ...lines.slice(0, 8).map((l) => el("li", null, l)), lines.length > 8 ? el("li", null, `…and ${lines.length - 8} more`) : "")] : []),
    );
  };

  const importBtn = el("button", { type: "button", className: "smania-btn" }, "Import chart");
  importBtn.addEventListener("click", async () => {
    const file = await ctx.pickFile(".json,application/json");
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      return report(`Couldn't read “${file.name}”.`, [], true);
    }
    const res = await ctx.chartLib.import(text);
    if (!res.ok) return report(`“${file.name}” was not imported:`, res.errors, true);
    report(`Imported “${res.chart.meta.title}” (${res.chart.meta.difficulty}).`, res.warnings);
    await render();
  });

  const genBtn = el("button", { type: "button", className: "smania-btn is-play" }, "Generate from audio file");
  genBtn.addEventListener("click", async () => {
    const file = await ctx.pickFile("audio/*");
    if (!file) return;
    genBtn.disabled = true;
    try {
      report(`Decoding “${file.name}”…`);
      const pcm = await decodeAudioFile(file);
      if (disposed) return;
      let a = await analyzePcm(pcm.samples, pcm.sampleRate, { onProgress: (p) => !disposed && report(`Analysing “${file.name}”… ${Math.round(p * 100)}%`) });
      if (disposed) return;
      // Neural refinement (beats, downbeats, melody notes); falls back to the built-in analysis.
      let mlNote: string;
      try {
        report(`Loading the beat and pitch models…`);
        const models = await loadModels();
        if (disposed) return;
        const t0 = performance.now();
        const r = await enhanceAnalysis(a, pcm.samples, pcm.sampleRate, models, (p, stage) => !disposed && report(`${stage === "beats" ? "Finding beats and bars" : "Transcribing notes"} in “${file.name}”… ${Math.round(p * 100)}%`));
        if (disposed) return;
        a = r.analysis;
        mlNote = `Neural models (Beat This!, Basic Pitch): ${r.report.beats} beats, ${r.report.downbeats} bars, ${r.report.notes} notes${r.report.repeats ? `, ${r.report.repeats} repeated section${r.report.repeats === 1 ? "" : "s"}` : ""} in ${Math.round((performance.now() - t0) / 1000)} s.`;
      } catch (e) {
        mlNote = `Neural models unavailable, used the built-in analysis (${e instanceof Error ? e.message : String(e)}).`;
      }
      const base = file.name.replace(/\.[^.]+$/, "");
      const dash = base.indexOf(" - ");
      const artist = dash > 0 ? base.slice(0, dash).trim() : "Unknown artist";
      const title = dash > 0 ? base.slice(dash + 3).trim() : base.trim() || "Untitled";
      const trackId = `file:${hashString(`${file.name}|${file.size}`)}`;
      const set = generateChartSet(a, { trackId, title, artist, source: "audio-file", audio: { name: file.name, size: file.size, durationMs: Math.round(pcm.durationMs) } }, { style: ctx.settings.chartStyle });
      await ctx.chartLib.save(set);
      ctx.sessionAudio.set(trackId, file);
      report(`Generated ${set.length} charts for “${title}”.`, [
        a.bpm ? `Estimated tempo ${a.bpm} BPM (confidence ${Math.round(a.bpmConfidence * 100)}%)${a.bpmConfidence < 0.2 ? ": low, the beat grid may be wrong (half/double tempo or drift)." : "."}` : "No steady tempo found: notes follow detected onsets without a beat grid.",
        `${a.onsets.length} onsets detected over ${fmtTime(a.durationMs)}.`,
        mlNote,
        `Levels: ${set.map((ch) => `${ch.meta.difficulty} ${ch.meta.level}`).join(" · ")}.`,
        "These are automatic estimates. Play them and expect some misplaced or missing notes.",
      ]);
      await render();
    } catch (e) {
      report(`Couldn't generate charts from “${file.name}”: ${e instanceof Error ? e.message : String(e)}`, ["Use a common audio format (MP3, AAC/M4A, WAV, OGG) that the browser can decode."], true);
    } finally {
      genBtn.disabled = false;
    }
  });

  const done = el("button", { type: "button", className: "smania-btn is-ghost" }, "Done");
  done.addEventListener("click", () => ctx.go.select());

  /** A button that needs a second click to act; it disarms itself after a few seconds. */
  function confirmButton(text: string, confirmText: string, onConfirm: () => void | Promise<void>): HTMLButtonElement {
    const b = el("button", { type: "button", className: "smania-btn is-ghost" }, text);
    let timer = 0;
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!b.classList.contains("is-danger")) {
        b.textContent = confirmText;
        b.classList.add("is-danger");
        timer = window.setTimeout(() => {
          b.textContent = text;
          b.classList.remove("is-danger");
        }, 4000);
        return;
      }
      clearTimeout(timer);
      b.disabled = true;
      await onConfirm();
    });
    return b;
  }

  let updating = false;
  /** Regenerates older generated charts for Spotify songs, one song at a time. */
  async function upgrade(groups: SongGroup[]): Promise<void> {
    if (updating || !ctx.opts.spotifyAnalysis) return;
    updating = true;
    const failed: string[] = [];
    let done = 0;
    try {
      for (const g of groups) {
        if (disposed) return;
        report(`Updating charts… ${done + 1} of ${groups.length}: “${g.title}”`);
        try {
          const a = await ctx.opts.spotifyAnalysis(g.trackId!);
          if (!a) {
            failed.push(`${g.title}: Spotify has no analysis for it now.`);
            continue;
          }
          const album = g.records[0]?.chart.meta.album;
          await ctx.chartLib.save(generateChartSet(a, { trackId: g.trackId, title: g.title, artist: g.artist, ...(album ? { album } : {}), source: "spotify-analysis" }, { style: ctx.settings.chartStyle }));
          done++;
        } catch (e) {
          failed.push(`${g.title}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      updating = false;
    }
    if (disposed) return;
    report(`Updated ${done} of ${groups.length} songs.`, failed, failed.length > 0 && done === 0);
    await render();
  }

  const deletable = (r: ChartRecord) => r.origin !== "builtin" && !!r.chart.id;

  async function deleteMany(recs: ChartRecord[], what: string): Promise<void> {
    let n = 0;
    for (const r of recs) {
      if (!deletable(r)) continue;
      if (await ctx.chartLib.remove(r.chart.id!)) n++;
      selected.delete(r.chart.id!);
    }
    report(n ? `Deleted ${n} chart${n === 1 ? "" : "s"} (${what}).` : "Nothing was deleted.");
    await render();
  }

  function download(chart: ChartRecord["chart"]): void {
    const { filename, json } = ctx.chartLib.export(chart);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = el("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    report(`Exported “${filename}”. If no download appeared, use Copy JSON instead.`);
  }

  async function render(): Promise<void> {
    await ctx.refreshCharts();
    if (disposed) return;
    storeNote.textContent =
      ctx.chartLib.store.kind === "indexeddb"
        ? `${ctx.chartRecords.length} charts. Stored in this browser profile (IndexedDB).`
        : `${ctx.chartRecords.length} charts. Storage is in-memory only here: charts will be lost on reload.`;
    const kinds: ("all" | ChartKind)[] = ["all", "built-in", "generated", "authored"];
    chips.replaceChildren(
      ...kinds.map((k) => {
        const n = k === "all" ? ctx.chartRecords.length : ctx.chartRecords.filter((r) => r.kind === k).length;
        const b = el("button", { type: "button", className: "smania-chip-btn", "aria-pressed": String(kindFilter === k) }, `${k === "all" ? "All" : KIND_LABELS[k]} ${n}`);
        b.addEventListener("click", () => {
          kindFilter = k;
          void render();
        });
        return b;
      }),
    );
    const q = query.trim().toLowerCase();
    const recs = ctx.chartRecords.filter(
      (r) => (kindFilter === "all" || r.kind === kindFilter) && (!q || `${r.chart.meta.title} ${r.chart.meta.artist} ${r.chart.meta.difficulty}`.toLowerCase().includes(q)),
    );
    const groups = groupBySong(recs);
    const newest = (g: SongGroup) => Math.max(0, ...g.records.map((r) => r.addedAt ?? 0));
    if (sort === "newest") groups.sort((a, b) => newest(b) - newest(a));
    else if (sort === "count") groups.sort((a, b) => b.records.length - a.records.length);
    // Forget selections that are no longer in the library.
    const ids = new Set(ctx.chartRecords.map((r) => r.chart.id));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    renderTools(recs);
    if (!groups.length) {
      list.replaceChildren(el("p", { className: "smania-lib-status" }, ctx.chartRecords.length ? "No charts match." : "No charts yet."));
      return;
    }
    list.replaceChildren(...groups.map((g) => groupEl(g, !!q || groups.length === 1)));
  }

  /** Bulk tools: select shown, delete selected, delete every generated chart, sort, expand. */
  function renderTools(shown: ChartRecord[]): void {
    const shownDel = shown.filter(deletable);
    const allSel = shownDel.length > 0 && shownDel.every((r) => selected.has(r.chart.id!));
    const selAll = el("input", { type: "checkbox", "aria-label": "Select all shown charts", disabled: !shownDel.length });
    selAll.checked = allSel;
    selAll.indeterminate = !allSel && shownDel.some((r) => selected.has(r.chart.id!));
    selAll.addEventListener("change", () => {
      for (const r of shownDel) {
        if (selAll.checked) selected.add(r.chart.id!);
        else selected.delete(r.chart.id!);
      }
      void render();
    });
    const selRecs = ctx.chartRecords.filter((r) => r.chart.id && selected.has(r.chart.id));
    const delSel = selRecs.length ? confirmButton(`Delete selected (${selRecs.length})`, `Confirm: delete ${selRecs.length}`, () => deleteMany(selRecs, "selected")) : null;
    const clearSel = selRecs.length ? el("button", { type: "button", className: "smania-btn is-ghost" }, "Clear") : null;
    clearSel?.addEventListener("click", () => {
      selected.clear();
      void render();
    });
    // Spotify songs charted by an older generator version can be rebuilt from Spotify's analysis.
    const stale = ctx.opts.spotifyAnalysis
      ? groupBySong(ctx.chartRecords.filter((r) => r.kind === "generated" && r.chart.meta.trackId?.startsWith("spotify:") && r.chart.meta.generator?.version !== GENERATOR.version))
      : [];
    const upd = stale.length ? el("button", { type: "button", className: "smania-btn is-play smania-charts-upd", disabled: updating }, updating ? "Updating…" : `Update ${stale.length} song${stale.length === 1 ? "" : "s"} to the new generator`) : null;
    upd?.addEventListener("click", () => {
      upd.disabled = true;
      upd.textContent = "Updating…";
      void upgrade(stale);
    });
    const gen = ctx.chartRecords.filter((r) => r.kind === "generated");
    const delGen = gen.length ? confirmButton(`Delete all generated (${gen.length})`, `Confirm: delete ${gen.length} generated`, () => deleteMany(gen, "all generated")) : null;
    const sortSel = el(
      "select",
      { className: "smania-charts-sort", "aria-label": "Sort songs" },
      el("option", { value: "title" }, "Sort: title"),
      el("option", { value: "newest" }, "Sort: newest"),
      el("option", { value: "count" }, "Sort: most charts"),
    );
    sortSel.value = sort;
    sortSel.addEventListener("change", () => {
      sort = sortSel.value as typeof sort;
      void render();
    });
    const expandAll = el("button", { type: "button", className: "smania-btn is-ghost" }, open.size ? "Collapse all" : "Expand all");
    expandAll.addEventListener("click", () => {
      if (open.size) open.clear();
      else for (const g of groupBySong(shown)) open.add(g.key);
      void render();
    });
    tools.replaceChildren(
      upd ? el("div", { className: "smania-charts-updrow" }, upd, el("span", { className: "smania-po-note" }, "Density from each song's musical potential, more pattern types, styles, repeated choruses charted the same.")) : "",
      el("label", { className: "smania-charts-selall" }, selAll, selRecs.length ? `${selRecs.length} selected` : "Select shown"),
      delSel ?? "",
      clearSel ?? "",
      el("span", { className: "smania-charts-spacer" }),
      expandAll,
      sortSel,
      delGen ?? "",
    );
  }

  /** One song: a collapsible header with its levels at a glance; rows only when expanded. */
  function groupEl(g: SongGroup, forceOpen: boolean): HTMLElement {
    const isOpen = forceOpen || open.has(g.key);
    const del = g.records.filter(deletable);
    const gen = g.records.filter((r) => r.kind === "generated");
    const check = el("input", { type: "checkbox", "aria-label": `Select all charts for ${g.title}`, disabled: !del.length });
    check.checked = del.length > 0 && del.every((r) => selected.has(r.chart.id!));
    check.indeterminate = !check.checked && del.some((r) => selected.has(r.chart.id!));
    check.addEventListener("change", () => {
      for (const r of del) {
        if (check.checked) selected.add(r.chart.id!);
        else selected.delete(r.chart.id!);
      }
      void render();
    });
    const toggle = el(
      "button",
      { type: "button", className: "smania-chart-toggle", "aria-expanded": String(isOpen) },
      el("span", { className: "smania-chart-caret", "aria-hidden": "true" }),
      el("b", null, g.title),
      el("span", { className: "smania-chart-artist" }, g.artist),
    );
    toggle.addEventListener("click", () => {
      if (isOpen) open.delete(g.key);
      else open.add(g.key);
      void render();
    });
    const levels = el(
      "span",
      { className: "smania-chart-levels" },
      ...g.records.map((r) =>
        el("i", { className: `is-${r.kind}`, title: `${KIND_LABELS[r.kind]} · ${r.chart.meta.difficulty}${r.chart.meta.level ? ` Lv ${r.chart.meta.level}` : ""}` }, r.chart.meta.level ? String(r.chart.meta.level) : r.chart.meta.difficulty.slice(0, 1)),
      ),
    );
    const delGen = gen.length ? confirmButton(`Delete generated (${gen.length})`, "Confirm delete", () => deleteMany(gen, `generated for “${g.title}”`)) : null;
    const src = g.trackId?.startsWith("spotify:") ? "Spotify" : g.trackId?.startsWith("file:") ? "Local file" : g.trackId?.startsWith("synthetic:") ? "No audio" : "Untracked";
    return el(
      "section",
      { className: `smania-chart-group${isOpen ? " is-open" : ""}` },
      el("header", null, check, toggle, levels, el("span", { className: "smania-chart-src" }, src), delGen ?? ""),
      ...(isOpen ? g.records.map((r) => chartRow(r)) : []),
    );
  }

  function chartRow(r: ChartRecord): HTMLElement {
    const ch = r.chart;
    const holds = ch.notes.filter((n) => n.end !== undefined).length;
    const playB = el("button", { type: "button", className: "smania-btn" }, "Play");
    playB.addEventListener("click", () =>
      ctx.playChart(ch, false, (msg) => {
        report(msg);
        void ctx.supplyAudioAndPlay(ch, (m) => report(m));
      }),
    );
    const exp = el("button", { type: "button", className: "smania-btn is-ghost" }, "Export");
    exp.addEventListener("click", () => download(ch));
    const inspectHost = el("div", { className: "smania-insp-host" });
    let closeInspector: (() => void) | null = null;
    const insp = el("button", { type: "button", className: "smania-btn is-ghost", title: "Show the chart against detected beats and onsets" }, "Inspect");
    // With mods on: a second, read-only view of the chart as it would be played (the stored chart never changes).
    const inspMods = el("button", { type: "button", className: "smania-btn is-ghost", title: "Show this chart as your current mods would transform it (read-only)" }, "Inspect with my mods");
    inspMods.hidden = !ctx.settings.mods.mods.some((m) => ["doubleTrouble", "holdHunter", "mirror", "shuffle", "switcheroo"].includes(m.id));
    const openInspector = (withMods: boolean) => {
      closeInspector?.();
      closeInspector = null;
      inspectHost.replaceChildren();
      if (!withMods) return void (closeInspector = mountInspector(inspectHost, ch));
      try {
        const t = transformChart(ch, ctx.settings.mods);
        inspectHost.append(el("p", { className: "smania-set-desc" }, `Transformed view (${selectionLabel(ctx.settings.mods)}): ${ch.notes.length} → ${t.chart.notes.length} notes. Read-only; the stored chart is unchanged.`));
        const sub = el("div");
        inspectHost.append(sub);
        closeInspector = mountInspector(sub, t.chart);
      } catch (e) {
        inspectHost.append(el("p", { className: "smania-note is-error" }, e instanceof Error ? e.message : String(e)));
        closeInspector = () => inspectHost.replaceChildren();
      }
    };
    let inspMode: "none" | "plain" | "mods" = "none";
    insp.addEventListener("click", () => {
      if (inspMode === "plain") (closeInspector?.(), (closeInspector = null), inspectHost.replaceChildren(), (inspMode = "none"));
      else (openInspector(false), (inspMode = "plain"));
    });
    inspMods.addEventListener("click", () => {
      if (inspMode === "mods") (closeInspector?.(), (closeInspector = null), inspectHost.replaceChildren(), (inspMode = "none"));
      else (openInspector(true), (inspMode = "mods"));
    });
    const copy = el("button", { type: "button", className: "smania-btn is-ghost" }, "Copy JSON");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(ctx.chartLib.export(ch).json);
        report("Chart JSON copied.");
      } catch {
        const area = el("textarea", { className: "smania-report", readonly: true });
        area.value = ctx.chartLib.export(ch).json;
        status.replaceChildren(el("p", { className: "smania-note" }, "Clipboard blocked. Copy from here:"), area);
        area.select();
      }
    });
    const builtin = !deletable(r);
    const del = confirmButton("Delete", "Confirm delete", () => deleteMany([r], `“${ch.meta.title}” ${ch.meta.difficulty}`));
    del.disabled = builtin;
    del.title = builtin ? "Built-in charts can't be deleted" : "Delete this chart";
    const pick = el("input", { type: "checkbox", "aria-label": `Select ${ch.meta.title} ${ch.meta.difficulty}`, disabled: builtin });
    pick.checked = !builtin && selected.has(ch.id!);
    pick.addEventListener("change", () => {
      if (pick.checked) selected.add(ch.id!);
      else selected.delete(ch.id!);
      void render();
    });
    return el(
      "div",
      { className: `smania-chart-item${pick.checked ? " is-selected" : ""}` },
      pick,
      el("span", { className: `smania-kind is-${r.kind}` }, KIND_LABELS[r.kind]),
      el("span", { className: "smania-chart-name" }, el("b", null, ch.meta.difficulty), ch.meta.level ? ` · Lv ${ch.meta.level}` : ""),
      el("span", { className: "smania-chart-stats" }, `${ch.notes.length} notes · ${holds} holds · ${fmtTime(ch.meta.durationMs)}${ch.meta.creator ? ` · ${ch.meta.creator}` : ""}`),
      el("span", { className: "smania-chart-actions" }, playB, insp, inspMods, exp, copy, del),
      inspectHost,
    );
  }

  search.addEventListener("input", () => {
    query = search.value;
    void render();
  });

  c.append(
    el(
      "div",
      { className: "smania-settings smania-charts" },
      el("div", { className: "smania-charts-head" }, el("h1", { className: "smania-detail-title" }, "Charts"), done),
      el("div", { className: "smania-detail-row" }, genBtn, importBtn),
      el(
        "p",
        { className: "smania-note" },
        "Generate from audio file analyses a file you choose, locally on this device. It is never uploaded or stored, and Spotify's protected audio is never used. Detection works best on music with clear drums and a steady tempo.",
      ),
      status,
      el("div", { className: "smania-lib-bar" }, chips, search),
      tools,
      storeNote,
      list,
    ),
  );
  void render();
  done.focus({ preventScroll: true });
  const offKeys = ctx.keys({ Escape: () => ctx.go.select() });
  return () => {
    disposed = true;
    offKeys();
  };
}

