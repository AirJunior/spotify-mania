// Playlist Architect: arrange a playlist's order along an energy curve or a
// flow, with constraints, a before/after view and safe, confirmed writes back
// to Spotify (with a snapshot to restore). See src/architect/* for the model,
// curves and optimiser, and integration/spicetify/playlist-edit.ts for writes.

import { CURVE_PRESETS, cleanPoints, curveFn, type CurvePoint, type CurvePreset } from "../architect/curves.ts";
import { camelotLabel, comparePlaylists, featuresOf, findDuplicates, type ArchTrack, type TrackFeatures } from "../architect/model.ts";
import { arrange, MODES, noConstraints, type ArrangeConfig, type ArrangeResult, type Mode, type Weights } from "../architect/optimize.ts";
import { addSnapshot, cacheSummaries, cachedSummary, deleteArrangePreset, listArrangePresets, saveArrangePreset, snapshotsFor } from "../architect/store.ts";
import { controls } from "../integration/spicetify/controls.ts";
import type { LibraryItem, LibrarySource } from "../integration/spicetify/library.ts";
import { applyOrder, type PlaylistEditor } from "../integration/spicetify/playlist-edit.ts";
import type { TrackSummary } from "../integration/spicetify/spotify-analysis.ts";
import { allRecords } from "../ui/best-scores.ts";
import { bindContextMenu, type MenuEntry } from "../ui/context-menu.ts";
import { el, overlayHost } from "../ui/dom.ts";
import { art, fmt, pageHead, status, type ShellCtx } from "./components.ts";
import type { Route } from "./router.ts";

export interface ArchitectDeps {
  editor: PlaylistEditor;
  summary(uri: string): Promise<TrackSummary | null>;
}

const NS = "http://www.w3.org/2000/svg";
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};
const dur = (ms: number) => (ms >= 3600000 ? `${Math.floor(ms / 3600000)} h ${Math.round((ms % 3600000) / 60000)} min` : `${Math.round(ms / 60000)} min`);
const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const DEFAULT_WEIGHTS: Weights = { curve: 2, tempo: 1, key: 0.8, energyJump: 1, artist: 1 };

/** Playlist picker (no playlist chosen yet). */
function picker(host: HTMLElement, ctx: ShellCtx, library: LibrarySource): void {
  const grid = el("div", { className: "sm-arch-picker" }, status("Loading your playlists…"));
  host.append(pageHead({ kicker: "Playlist Architect", title: "Arrange a playlist", sub: "Pick a playlist to shape its order: an energy curve, smooth flow, discovery, party, chill or a coherent shuffle." }), grid);
  library
    .items()
    .then((items: LibraryItem[]) => {
      const lists = items.filter((i) => i.type === "playlist");
      grid.replaceChildren(
        ...(lists.length
          ? lists.map((it) => {
              const b = el("button", { type: "button", className: "sm-tile is-playlist" }, art(it.imageUrl, "sm-tile-art", it.name), el("span", { className: "sm-tile-name" }, it.name), el("span", { className: "sm-tile-sub" }, it.creator ?? "Playlist"));
              b.addEventListener("click", () => ctx.router.go({ v: "architect", uri: it.uri }));
              return b;
            })
          : [status("No playlists in your library.")]),
      );
    })
    .catch(() => grid.replaceChildren(status("Your library couldn't be loaded.")));
}

export function mountArchitect(host: HTMLElement, ctx: ShellCtx, library: LibrarySource, deps: ArchitectDeps | null, route: Extract<Route, { v: "architect" }>): () => void {
  if (!deps) {
    host.append(pageHead({ kicker: "Playlist Architect", title: "Not available here" }), status("The Playlist Architect works inside Spotify (it needs Spotify's playlist and analysis APIs)."));
    return () => {};
  }
  if (!route.uri) {
    picker(host, ctx, library);
    return () => {};
  }
  const uri = route.uri;
  let disposed = false;
  const body = el("div", { className: "sm-arch" }, status("Reading the playlist…"));
  host.append(body);

  void (async () => {
    let tracks: ArchTrack[];
    try {
      tracks = await deps.editor.rows(uri);
    } catch (e) {
      body.replaceChildren(status(`The playlist couldn't be read: ${e instanceof Error ? e.message : String(e)}`, () => ctx.router.go({ v: "architect", uri })));
      return;
    }
    if (disposed) return;
    const meta = (await library.items().catch(() => [] as LibraryItem[])).find((i) => i.uri === uri);
    const canEdit = await deps.editor.canEdit(uri);
    if (!tracks.length) {
      body.replaceChildren(status("This playlist has no songs that can be arranged (podcasts and local files are skipped)."));
      return;
    }
    // ---- Analysis (cached; fetched a few at a time) ----
    const summaries = new Array<TrackSummary | null>(tracks.length).fill(null);
    const missing: number[] = [];
    tracks.forEach((t, i) => {
      const c = cachedSummary(t.uri);
      if (c === undefined) missing.push(i);
      else summaries[i] = c || null;
    });
    const bar = el("i");
    const label = el("span");
    const skip = el("button", { type: "button", className: "smania-btn is-ghost" }, "Skip: use metadata only");
    let skipped = false;
    skip.addEventListener("click", () => (skipped = true));
    if (missing.length) {
      body.replaceChildren(el("div", { className: "sm-arch-loading" }, el("b", null, "Reading Spotify's analysis for each song"), el("p", { className: "smania-set-desc" }, "Tempo, loudness, key and attacks come from Spotify's audio analysis (no audio is read). Results are kept on this computer, so next time is instant."), el("div", { className: "sm-arch-progress" }, bar), label, skip));
      let done = 0;
      const fresh: Record<string, TrackSummary | 0> = {};
      const worker = async () => {
        while (missing.length && !skipped && !disposed) {
          const i = missing.shift()!;
          try {
            summaries[i] = await deps.summary(tracks[i]!.uri);
          } catch {
            summaries[i] = null;
          }
          fresh[tracks[i]!.uri] = summaries[i] ?? 0;
          done++;
          bar.style.width = `${(done / (done + missing.length)) * 100}%`;
          label.textContent = `${done} of ${done + missing.length}`;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      cacheSummaries(fresh);
    }
    if (disposed) return;
    // Familiarity: what spotify!mania knows about you and each song (plays and charts here).
    const plays = new Map<string, number>();
    for (const r of allRecords()) if (r.trackId) plays.set(r.trackId, (plays.get(r.trackId) ?? 0) + r.plays);
    const feats: TrackFeatures[] = tracks.map((t, i) => featuresOf(summaries[i] ?? null, (ctx.chartCount(t.uri) ? 0.4 : 0) + Math.min(0.6, (plays.get(t.uri) ?? 0) * 0.15)));
    build(tracks, feats, meta, canEdit);
  })();

  function build(tracks: ArchTrack[], feats: TrackFeatures[], meta: LibraryItem | undefined, canEdit: boolean | null): void {
    const n = tracks.length;
    const caps = deps!.editor.caps();
    const hasUids = tracks.every((t) => !!t.uid);
    const total = tracks.reduce((a, t) => a + (t.durationMs || 180000), 0);
    const cfg: ArrangeConfig = { mode: "energy", curve: CURVE_PRESETS.build.points.map((p) => ({ ...p })), smoothness: 0.2, weights: { ...DEFAULT_WEIGHTS }, constraints: noConstraints(), seed: 1 };
    let preset: CurvePreset = "build";
    let result: ArrangeResult | null = null;
    const history: { cfg: string; result: ArrangeResult }[] = [];
    let showOriginal = false;
    const selected = new Set<number>();
    let lastClicked = -1;

    // ---------- Header ----------
    const editNote = !caps.reorder
      ? "Reordering isn't available in this Spotify version: you can preview and save as a new playlist."
      : !hasUids
        ? "Spotify didn't give row ids for this playlist, so it can't be reordered in place: save as a new playlist instead."
        : canEdit === false
          ? "You can't edit this playlist (it isn't yours): save the arrangement as a new playlist."
          : "";
    const head = pageHead({ kicker: "Playlist Architect", title: meta?.name ?? "Playlist", sub: `${n} songs · ${dur(total)}${meta?.creator ? ` · ${meta.creator}` : ""}`, artUrl: meta?.imageUrl ?? tracks[0]?.artUrl ?? null });

    // ---------- Mode + curve controls ----------
    const modeRow = el("div", { className: "sm-arch-modes", role: "radiogroup", "aria-label": "Arrangement mode" });
    const modeHint = el("p", { className: "smania-set-desc sm-arch-hint" });
    const curveBox = el("div", { className: "sm-arch-curve" });
    const curveNote = el("p", { className: "smania-set-desc" });
    const presetRow = el("div", { className: "sm-arch-presets" });
    const smooth = el("input", { type: "range", min: 0, max: 1, step: 0.05, "aria-label": "Curve smoothness" });
    smooth.value = String(cfg.smoothness);
    smooth.addEventListener("input", () => ((cfg.smoothness = Number(smooth.value)), drawCurve(), schedule()));
    const weightsBox = el("div", { className: "sm-arch-weights" });
    const toggles = el("div", { className: "sm-arch-toggles" });
    const seedLabel = el("span", { className: "smania-set-desc" });
    const regen = el("button", { type: "button", className: "smania-btn", title: "Another arrangement with the same settings (new seed)" }, "Regenerate");
    regen.addEventListener("click", () => ((cfg.seed += 1), run()));
    const undo = el("button", { type: "button", className: "smania-btn is-ghost", title: "Back to the previous proposal" }, "Undo");
    undo.addEventListener("click", () => {
      history.pop();
      const prev = history[history.length - 1];
      if (prev) {
        Object.assign(cfg, JSON.parse(prev.cfg));
        result = prev.result;
      } else result = null;
      syncControls();
      render();
    });
    const reset = el("button", { type: "button", className: "smania-btn is-ghost", title: "Show the playlist's current order again" }, "Original order");
    reset.addEventListener("click", () => {
      history.length = 0;
      result = null;
      render();
    });
    const presetSel = el("select", { className: "smania-style-select", "aria-label": "Saved arrangement presets" });
    const savePreset = el("button", { type: "button", className: "smania-btn is-ghost" }, "Save preset");
    savePreset.addEventListener("click", () => {
      confirm2("Save these arrangement settings (mode, curve, weights, album and artist rules) as a preset on this computer.", "Save preset", async (name) => {
      saveArrangePreset({ name, mode: cfg.mode, curve: cfg.curve, smoothness: cfg.smoothness, weights: cfg.weights, avoidRepeatArtists: cfg.constraints.avoidRepeatArtists, preserveAlbums: cfg.constraints.preserveAlbums });
      fillPresets();
      ctx.toast(`Saved “${name}”`);
      }, MODES.find((m) => m.id === cfg.mode)!.label);
    });
    presetSel.addEventListener("change", () => {
      const p = listArrangePresets().find((x) => x.name === presetSel.value);
      presetSel.value = "";
      if (!p) return;
      Object.assign(cfg, { mode: p.mode, curve: cleanPoints(p.curve), smoothness: p.smoothness, weights: { ...p.weights } });
      cfg.constraints.avoidRepeatArtists = p.avoidRepeatArtists;
      cfg.constraints.preserveAlbums = p.preserveAlbums;
      preset = "custom";
      syncControls();
      run();
    });
    const fillPresets = () => {
      const ps = listArrangePresets();
      presetSel.replaceChildren(el("option", { value: "" }, ps.length ? "Load a preset…" : "No saved presets"), ...ps.map((p) => el("option", { value: p.name }, p.name)));
    };

    // ---------- Timeline, analysis, list ----------
    const timeline = el("div", { className: "sm-arch-timeline", role: "img" });
    const stats = el("div", { className: "sm-arch-stats" });
    const explain = el("ul", { className: "sm-arch-explain" });
    const listHead = el("div", { className: "sm-arch-listhead" });
    const list = el("div", { className: "sm-arch-list", role: "listbox", "aria-multiselectable": "true", tabindex: "0" });
    const selBar = el("div", { className: "sm-arch-selbar", hidden: true });
    const chips = el("div", { className: "sm-arch-chips" });

    // ---------- Apply / tools ----------
    const applyMsg = el("p", { className: "smania-set-desc", role: "status" });
    const previewBtn = el("button", { type: "button", className: "smania-btn", title: "Plays the first song and queues the next 49 in this order (your playlist isn't changed)" }, "Preview in Spotify");
    const saveNew = el("button", { type: "button", className: "smania-btn" }, "Save as new playlist…");
    const applyBtn = el("button", { type: "button", className: "smania-btn is-play" }, "Reorder this playlist…");
    const restoreBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Restore a previous order…");
    const toolsBox = el("div", { className: "sm-arch-tools" });
    if (editNote) applyBtn.disabled = true;
    applyBtn.title = editNote || "Changes the order of this playlist in Spotify (after you confirm; the current order is saved first so you can restore it)";
    if (!caps.create || !caps.add) (saveNew.disabled = true), (saveNew.title = "Creating playlists isn't available in this Spotify version.");

    body.replaceChildren(
      head,
      editNote ? el("p", { className: "smania-note" }, editNote) : "",
      el(
        "div",
        { className: "sm-arch-grid" },
        el(
          "section",
          { className: "sm-arch-panel sm-arch-controls" },
          el("h2", { className: "smania-kicker" }, "Shape"),
          modeRow,
          modeHint,
          curveBox,
          curveNote,
          presetRow,
          el("label", { className: "sm-arch-field" }, el("span", null, "Smoothness"), smooth),
          weightsBox,
          toggles,
          el("div", { className: "sm-arch-row" }, regen, undo, reset, seedLabel),
          el("div", { className: "sm-arch-row" }, presetSel, savePreset),
        ),
        el(
          "section",
          { className: "sm-arch-panel sm-arch-main" },
          el("h2", { className: "smania-kicker" }, "Flow"),
          timeline,
          stats,
          explain,
        ),
      ),
      el("section", { className: "sm-arch-panel" }, el("div", { className: "sm-arch-listtop" }, el("h2", { className: "smania-kicker" }, "Tracks"), listHead), chips, selBar, list),
      el("section", { className: "sm-arch-panel sm-arch-apply" }, el("h2", { className: "smania-kicker" }, "Apply"), el("div", { className: "sm-arch-row" }, previewBtn, saveNew, applyBtn, restoreBtn), applyMsg, toolsBox),
    );

    // ---------- Controls ----------
    function syncControls(): void {
      modeRow.replaceChildren(
        ...MODES.map((m) => {
          const b = el("button", { type: "button", className: "sm-arch-mode", role: "radio", "aria-checked": String(cfg.mode === m.id), title: m.hint }, m.label);
          b.addEventListener("click", () => {
            cfg.mode = m.id;
            syncControls();
            run();
          });
          return b;
        }),
      );
      modeHint.textContent = MODES.find((m) => m.id === cfg.mode)!.hint;
      const editable = cfg.mode === "energy" || cfg.mode === "custom";
      presetRow.replaceChildren(
        ...(Object.entries(CURVE_PRESETS) as [Exclude<CurvePreset, "custom">, { label: string; points: CurvePoint[] }][]).map(([id, p]) => {
          const b = el("button", { type: "button", className: "sm-arch-chip", "aria-pressed": String(preset === id && editable) }, p.label);
          b.addEventListener("click", () => {
            preset = id;
            cfg.curve = p.points.map((q) => ({ ...q }));
            if (!editable) cfg.mode = "energy";
            syncControls();
            run();
          });
          return b;
        }),
      );
      smooth.value = String(cfg.smoothness);
      weightsBox.hidden = cfg.mode !== "custom";
      weightsBox.replaceChildren(
        ...(
          [
            ["curve", "Follow the curve"],
            ["tempo", "Close tempos"],
            ["key", "Compatible keys"],
            ["energyJump", "Small energy steps"],
            ["artist", "Spread artists"],
          ] as [keyof Weights, string][]
        ).map(([k, label]) => {
          const r = el("input", { type: "range", min: 0, max: 3, step: 0.1, "aria-label": label });
          r.value = String(cfg.weights[k]);
          r.addEventListener("input", () => ((cfg.weights[k] = Number(r.value)), schedule()));
          return el("label", { className: "sm-arch-field" }, el("span", null, label), r);
        }),
      );
      const tog = (label: string, get: () => boolean, set: (v: boolean) => void, title: string) => {
        const box = el("input", { type: "checkbox" });
        box.checked = get();
        box.addEventListener("change", () => (set(box.checked), run()));
        return el("label", { className: "sm-arch-toggle", title }, box, el("span", null, label));
      };
      const c = cfg.constraints;
      toggles.replaceChildren(
        tog("No artist back to back", () => c.avoidRepeatArtists, (v) => (c.avoidRepeatArtists = v), "Never two songs by the same artist in a row (when possible)."),
        tog("Keep album runs together", () => c.preserveAlbums, (v) => (c.preserveAlbums = v), "Consecutive songs from the same album stay together, in their order."),
        tog("Lock the first song", () => c.lockFirst, (v) => (c.lockFirst = v), "The current first song stays first."),
        tog("Lock the last song", () => c.lockLast, (v) => (c.lockLast = v), "The current last song stays last."),
      );
      seedLabel.textContent = `Seed ${cfg.seed}`;
      undo.disabled = history.length < 2;
      drawCurve();
    }

    // ---------- Curve editor (the curve the optimiser uses) ----------
    const W = 1000;
    const H = 220;
    function drawCurve(): void {
      const editable = cfg.mode === "energy" || cfg.mode === "custom";
      const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: `sm-arch-curvesvg${editable ? " is-editable" : ""}`, role: "img", "aria-label": "Target curve over the playlist" });
      for (const y of [0.25, 0.5, 0.75]) svg.append(svgEl("line", { x1: 0, x2: W, y1: H * (1 - y), y2: H * (1 - y), class: "sm-arch-grid-line" }));
      // Track energies in the current proposal (what the curve is shaping).
      const order = result?.order ?? tracks.map((_, i) => i);
      let at = 0;
      for (const i of order) {
        const w = ((tracks[i]!.durationMs || 180000) / total) * W;
        const e = feats[i]!.energy;
        if (e !== null) svg.append(svgEl("rect", { x: at + 0.5, y: H * (1 - e), width: Math.max(1, w - 1), height: H * e, class: "sm-arch-ebar" }));
        at += w;
      }
      const target = editable ? curveFn(cfg.curve, cfg.smoothness) : result?.target ?? null;
      if (target) {
        const pts: string[] = [];
        for (let k = 0; k <= 100; k++) pts.push(`${(k / 100) * W},${H * (1 - target(k / 100))}`);
        svg.append(svgEl("polyline", { points: pts.join(" "), class: `sm-arch-target${editable ? "" : " is-fixed"}` }));
      }
      if (editable) {
        cfg.curve = cleanPoints(cfg.curve);
        cfg.curve.forEach((p, idx) => {
          const dot = svgEl("circle", { cx: p.x * W, cy: H * (1 - p.y), r: 9, class: "sm-arch-handle", tabindex: 0, "aria-label": `Curve point ${idx + 1}: ${Math.round(p.y * 100)}% at ${Math.round(p.x * 100)}%` });
          dot.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const rect = svg.getBoundingClientRect();
            const move = (ev: PointerEvent) => {
              const x = idx === 0 ? 0 : idx === cfg.curve.length - 1 ? 1 : Math.min(cfg.curve[idx + 1]!.x - 0.02, Math.max(cfg.curve[idx - 1]!.x + 0.02, (ev.clientX - rect.left) / rect.width));
              cfg.curve[idx] = { x, y: Math.min(1, Math.max(0, 1 - (ev.clientY - rect.top) / rect.height)) };
              preset = "custom";
              dot.setAttribute("cx", String(x * W));
              dot.setAttribute("cy", String(H * (1 - cfg.curve[idx]!.y)));
              schedule();
            };
            const up = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
              drawCurve();
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
          });
          dot.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            if (idx > 0 && idx < cfg.curve.length - 1) (cfg.curve.splice(idx, 1), (preset = "custom"), run());
          });
          dot.addEventListener("keydown", (e) => {
            const k = e as KeyboardEvent;
            const d = k.key === "ArrowUp" ? 0.05 : k.key === "ArrowDown" ? -0.05 : 0;
            if (!d) return;
            k.preventDefault();
            cfg.curve[idx] = { x: p.x, y: Math.min(1, Math.max(0, p.y + d)) };
            preset = "custom";
            run();
          });
          svg.append(dot);
        });
        svg.addEventListener("dblclick", (e) => {
          const rect = svg.getBoundingClientRect();
          cfg.curve.push({ x: (e.clientX - rect.left) / rect.width, y: 1 - (e.clientY - rect.top) / rect.height });
          preset = "custom";
          run();
        });
      }
      curveBox.replaceChildren(svg);
      curveNote.textContent = editable
        ? "Drag the points; double-click to add one, double-click a point to remove it. Bars: each song's estimated energy, as wide as its running time."
        : `This mode uses its own target${result?.targetKind === "familiarity" ? " (familiarity, not energy)" : ""}. Pick Energy curve or Custom to draw your own.`;
    }

    // ---------- Arrange ----------
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule(): void {
      clearTimeout(timer);
      timer = setTimeout(run, 250);
    }
    function run(): void {
      clearTimeout(timer);
      result = arrange(tracks, feats, cfg);
      history.push({ cfg: JSON.stringify(cfg), result });
      if (history.length > 40) history.shift();
      syncControls();
      render();
    }

    // ---------- Rendering ----------
    function render(): void {
      renderTimeline();
      renderStats();
      renderList();
      renderChips();
      const changed = result ? result.order.filter((i, p) => i !== p).length : 0;
      applyBtn.textContent = changed ? `Reorder this playlist (${changed} change${changed === 1 ? "" : "s"})…` : "Reorder this playlist…";
      if (!editNote) applyBtn.disabled = !changed;
      restoreBtn.hidden = !snapshotsFor(uri).length || !!editNote;
      undo.disabled = history.length < 2;
    }

    function renderTimeline(): void {
      const order = result?.order ?? tracks.map((_, i) => i);
      const TW = 1000;
      const TH = 160;
      const svg = svgEl("svg", { viewBox: `0 0 ${TW} ${TH}`, preserveAspectRatio: "none", class: "sm-arch-flow", role: "img", "aria-label": "Energy of each song in the proposed order, with the original order as a faint line" });
      // Original order energy (faint line) for the before/after comparison.
      const line = (ord: readonly number[], cls: string) => {
        let at = 0;
        const pts: string[] = [];
        for (const i of ord) {
          const w = ((tracks[i]!.durationMs || 180000) / total) * TW;
          const e = feats[i]!.energy;
          if (e !== null) pts.push(`${at + w / 2},${TH * (1 - e)}`);
          at += w;
        }
        if (pts.length > 1) svg.append(svgEl("polyline", { points: pts.join(" "), class: cls }));
      };
      let at = 0;
      order.forEach((i, p) => {
        const w = ((tracks[i]!.durationMs || 180000) / total) * TW;
        const e = feats[i]!.energy;
        const moved = result && i !== p;
        const r = svgEl("rect", { x: at + 0.5, y: e === null ? TH - 6 : TH * (1 - e), width: Math.max(1, w - 1), height: e === null ? 6 : TH * e, class: `sm-arch-fbar${e === null ? " is-unknown" : ""}${moved ? " is-moved" : ""}${selected.has(i) ? " is-selected" : ""}` });
        const tip = svgEl("title");
        tip.textContent = `${p + 1}. ${tracks[i]!.title} · ${tracks[i]!.artists.join(", ")}${e === null ? " · no analysis" : ` · energy ${Math.round(e * 100)}`}${feats[i]!.bpm ? ` · ${Math.round(feats[i]!.bpm!)} BPM` : ""}`;
        r.append(tip);
        r.addEventListener("click", () => select(i, false, false));
        svg.append(r);
        at += w;
      });
      line(tracks.map((_, i) => i), "sm-arch-before");
      if (result?.target) {
        const pts: string[] = [];
        for (let k = 0; k <= 100; k++) pts.push(`${(k / 100) * TW},${TH * (1 - result.target(k / 100))}`);
        svg.append(svgEl("polyline", { points: pts.join(" "), class: `sm-arch-target${result.targetKind === "familiarity" ? " is-fixed" : ""}` }));
      }
      timeline.replaceChildren(
        svg,
        el("div", { className: "sm-arch-legend" }, el("span", { className: "is-bars" }, result ? "Proposed order: energy per song" : "Current order: energy per song"), el("span", { className: "is-before" }, "Original order"), result?.target ? el("span", { className: "is-target" }, result.targetKind === "familiarity" ? "Target familiarity" : "Target curve") : "", el("span", { className: "is-moved" }, "Moved")),
      );
    }

    function renderStats(): void {
      if (!result) {
        stats.replaceChildren(el("p", { className: "smania-set-desc" }, "Choose a mode to see a proposed order. Nothing changes in Spotify until you apply it."));
        explain.replaceChildren();
        return;
      }
      const tile = (label: string, before: string, after: string, better: boolean | null) => el("div", { className: "sm-arch-stat" }, el("span", { className: "smania-pb-label" }, label), el("b", { className: better === null ? "" : better ? "is-up" : "is-down" }, after), el("span", null, `was ${before}`));
      const b = result.before;
      const a = result.after;
      const cmp = (x: number | null, y: number | null, lowerBetter = false) => (x === null || y === null || x === y ? null : lowerBetter ? y < x : y > x);
      stats.replaceChildren(
        a.curveFit !== null ? tile("Curve fit", b.curveFit === null ? "—" : `${Math.round((1 - b.curveFit) * 100)}%`, `${Math.round((1 - a.curveFit) * 100)}%`, cmp(b.curveFit, a.curveFit, true)) : "",
        tile("Smooth tempo", pct(b.smoothTempo), pct(a.smoothTempo), cmp(b.smoothTempo, a.smoothTempo)),
        tile("Key-compatible", pct(b.keyCompat), pct(a.keyCompat), cmp(b.keyCompat, a.keyCompat)),
        tile("Artist repeats", String(b.artistRepeats), String(a.artistRepeats), cmp(b.artistRepeats, a.artistRepeats, true)),
        tile("Biggest drop", b.maxDrop === null ? "—" : `${Math.round(b.maxDrop * 100)}`, a.maxDrop === null ? "—" : `${Math.round(a.maxDrop * 100)}`, cmp(b.maxDrop, a.maxDrop, true)),
      );
      explain.replaceChildren(
        ...result.explanation.map((x) => el("li", null, x)),
        ...result.conflicts.map((x) => el("li", { className: "is-conflict" }, x)),
        el("li", { className: "is-data" }, `Analysis: energy for ${result.coverage.energy}/${result.coverage.total}, tempo ${result.coverage.bpm}/${result.coverage.total}, key ${result.coverage.key}/${result.coverage.total}.`),
      );
    }

    const sectionLabel = (r: [number, number] | undefined) => (!r ? "" : r[1] <= 0.34 ? "Start" : r[0] >= 0.66 ? "End" : "Middle");
    function renderList(): void {
      const order = result && !showOriginal ? result.order : tracks.map((_, i) => i);
      const posNew = new Map((result?.order ?? tracks.map((_, i) => i)).map((i, p) => [i, p]));
      const c = cfg.constraints;
      const groupOf = (i: number) => c.groups.findIndex((g) => g.includes(i));
      listHead.replaceChildren(
        (() => {
          const b = el("button", { type: "button", className: "sm-arch-chip", "aria-pressed": String(showOriginal), disabled: !result }, showOriginal ? "Showing original order" : "Show original order");
          b.addEventListener("click", () => ((showOriginal = !showOriginal), renderList()));
          return b;
        })(),
        el("span", { className: "smania-set-desc" }, "Click to select (Ctrl/Shift for more) · right-click for options"),
      );
      list.replaceChildren(
        ...order.map((i, p) => {
          const t = tracks[i]!;
          const f = feats[i]!;
          const np = posNew.get(i)!;
          const delta = i - np; // positive: moves up
          const pinnedHere = c.pinned.includes(i) || (c.lockFirst && i === 0) || (c.lockLast && i === n - 1);
          const g = groupOf(i);
          const row = el(
            "div",
            { className: `sm-arch-row-track${selected.has(i) ? " is-selected" : ""}`, role: "option", "aria-selected": String(selected.has(i)), "data-i": String(i) },
            el("span", { className: "sm-arch-pos" }, String(p + 1)),
            el("span", { className: `sm-arch-delta${!result || showOriginal ? "" : delta > 0 ? " is-up" : delta < 0 ? " is-down" : ""}`, title: result ? `Was ${i + 1}, now ${np + 1}` : "" }, !result ? "" : showOriginal ? `→ ${np + 1}` : delta ? `${delta > 0 ? "▲" : "▼"}${Math.abs(delta)}` : "·"),
            art(t.artUrl, "sm-arch-art", t.title),
            el("span", { className: "sm-arch-name" }, el("b", null, t.title), el("span", null, t.artists.join(", "))),
            el("span", { className: "sm-arch-tags" }, pinnedHere ? el("i", { title: "Stays in place" }, "📌") : "", g >= 0 ? el("i", { title: "Kept together" }, `G${g + 1}`) : "", c.sections[i] ? el("i", { title: "Section" }, sectionLabel(c.sections[i])) : ""),
            el("span", { className: "sm-arch-bpm", title: "Tempo (Spotify's analysis)" }, f.bpm ? `${Math.round(f.bpm)}` : "—"),
            el("span", { className: "sm-arch-key", title: "Key (Camelot), when Spotify is confident" }, camelotLabel(f.camelot)),
            el("span", { className: "sm-arch-energy", title: f.energy === null ? "No analysis" : `Estimated energy ${Math.round(f.energy * 100)}` }, el("i", { style: `width:${f.energy === null ? 0 : Math.round(f.energy * 100)}%` })),
            el("span", { className: "sm-arch-dur" }, fmt(t.durationMs)),
          );
          return row;
        }),
      );
    }

    function renderChips(): void {
      const c = cfg.constraints;
      const chip = (text: string, onRemove: () => void) => {
        const x = el("button", { type: "button", className: "sm-arch-x", "aria-label": `Remove: ${text}` }, "×");
        x.addEventListener("click", () => (onRemove(), run()));
        return el("span", { className: "sm-arch-cchip" }, text, x);
      };
      chips.replaceChildren(
        ...c.pinned.map((i) => chip(`📌 ${tracks[i]!.title}`, () => (c.pinned = c.pinned.filter((x) => x !== i)))),
        ...c.groups.map((g, k) => chip(`G${k + 1}: ${g.length} together`, () => c.groups.splice(k, 1))),
        ...Object.entries(c.sections).map(([i, r]) => chip(`${sectionLabel(r)}: ${tracks[Number(i)]!.title}`, () => delete c.sections[Number(i)])),
        ...c.separateArtists.map((a) => chip(`Apart: ${a}`, () => (c.separateArtists = c.separateArtists.filter((x) => x !== a)))),
      );
      chips.hidden = !chips.childElementCount;
      selBar.hidden = !selected.size;
      if (!selected.size) return;
      const act = (label: string, fn: () => void, title = "") => {
        const b = el("button", { type: "button", className: "sm-arch-chip", title }, label);
        b.addEventListener("click", () => (fn(), selected.clear(), run()));
        return b;
      };
      const ids = [...selected];
      selBar.replaceChildren(
        el("b", null, `${ids.length} selected`),
        act("Keep in place", () => (c.pinned = [...new Set([...c.pinned, ...ids])]), "These stay where they are (excluded from arranging)"),
        ids.length > 1 ? act("Keep together", () => c.groups.push(ids.sort((a, b) => (result?.order.indexOf(a) ?? a) - (result?.order.indexOf(b) ?? b))), "Kept next to each other, in this order") : "",
        act("Start", () => ids.forEach((i) => (c.sections[i] = [0, 0.34])), "Within the first third"),
        act("Middle", () => ids.forEach((i) => (c.sections[i] = [0.33, 0.67])), "Within the middle third"),
        act("End", () => ids.forEach((i) => (c.sections[i] = [0.66, 1])), "Within the last third"),
        act("Keep artists apart", () => (c.separateArtists = [...new Set([...c.separateArtists, ...ids.flatMap((i) => tracks[i]!.artists.map((a) => a.toLowerCase()))])]), "Songs by these artists won't be next to each other"),
        act("Clear rules", () => ids.forEach((i) => ((c.pinned = c.pinned.filter((x) => x !== i)), delete c.sections[i], (c.groups = c.groups.map((g) => g.filter((x) => x !== i)).filter((g) => g.length > 1))))),
      );
    }

    function select(i: number, add: boolean, range: boolean): void {
      if (range && lastClicked >= 0) {
        const order = result && !showOriginal ? result.order : tracks.map((_, k) => k);
        const a = order.indexOf(lastClicked);
        const b = order.indexOf(i);
        for (let p = Math.min(a, b); p <= Math.max(a, b); p++) selected.add(order[p]!);
      } else if (add) selected.has(i) ? selected.delete(i) : selected.add(i);
      else {
        const only = selected.size === 1 && selected.has(i);
        selected.clear();
        if (!only) selected.add(i);
      }
      lastClicked = i;
      renderList();
      renderChips();
      renderTimeline();
    }
    list.addEventListener("click", (e) => {
      const row = (e.target as Element).closest<HTMLElement>(".sm-arch-row-track");
      if (row) select(Number(row.dataset["i"]), e.ctrlKey || e.metaKey, e.shiftKey);
    });
    list.addEventListener("dblclick", (e) => {
      const row = (e.target as Element).closest<HTMLElement>(".sm-arch-row-track");
      if (row) ctx.listen(tracks[Number(row.dataset["i"])]!.uri);
    });
    bindContextMenu(
      list,
      (row) => {
        const i = Number(row.dataset["i"]);
        if (!selected.has(i)) select(i, false, false);
        const c = cfg.constraints;
        const ids = [...selected];
        const t = tracks[i]!;
        const entries: (MenuEntry | null)[] = [
          { label: "Listen in Spotify", icon: "♪", action: () => ctx.listen(t.uri) },
          { label: "Add to queue", icon: "+", action: () => ctx.enqueue(t.uri) },
          "-",
          c.pinned.includes(i) ? { label: "Let it move", icon: "📌", action: () => ((c.pinned = c.pinned.filter((x) => x !== i)), run()) } : { label: ids.length > 1 ? `Keep ${ids.length} in place` : "Keep in place", icon: "📌", action: () => ((c.pinned = [...new Set([...c.pinned, ...ids])]), run()) },
          ids.length > 1 ? { label: "Keep together", icon: "⛓", action: () => (c.groups.push(ids), run()) } : null,
          { label: "Place in…", icon: "◫", submenu: [
            { label: "Start (first third)", action: () => (ids.forEach((k) => (c.sections[k] = [0, 0.34])), run()) },
            { label: "Middle", action: () => (ids.forEach((k) => (c.sections[k] = [0.33, 0.67])), run()) },
            { label: "End (last third)", action: () => (ids.forEach((k) => (c.sections[k] = [0.66, 1])), run()) },
            { label: "Anywhere", action: () => (ids.forEach((k) => delete c.sections[k]), run()) },
          ] },
          { label: "Keep this artist apart", icon: "↔", action: () => ((c.separateArtists = [...new Set([...c.separateArtists, ...t.artists.map((a) => a.toLowerCase())])]), run()) },
          "-",
          t.albumUri ? { label: "Open album", icon: "◎", action: () => ctx.router.go({ v: "album", uri: t.albumUri! }) } : null,
        ];
        return entries.filter((x): x is MenuEntry => !!x);
      },
      ".sm-arch-row-track",
    );

    // ---------- Apply ----------
    const orderNow = () => (result ?? null)?.order ?? tracks.map((_, i) => i);
    previewBtn.addEventListener("click", async () => {
      const ord = orderNow();
      try {
        await controls.play(tracks[ord[0]!]!.uri);
        for (const i of ord.slice(1, 50)) await controls.addToQueue(tracks[i]!.uri);
        applyMsg.textContent = `Playing the first song and queued ${Math.min(49, ord.length - 1)} more in this order. Your playlist isn't changed.`;
      } catch (e) {
        applyMsg.textContent = `Preview failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    });
    saveNew.addEventListener("click", () => {
      confirm2(`Create a new playlist with these ${n} songs in the proposed order? Your original playlist isn't changed.`, "Create playlist", async (name) => {
        const created = await deps!.editor.create(name);
        await deps!.editor.add(created, orderNow().map((i) => tracks[i]!.uri));
        applyMsg.textContent = `Created “${name}”.`;
        ctx.toast(`Created “${name}”`);
        const open = el("button", { type: "button", className: "smania-btn is-ghost" }, "Open it");
        open.addEventListener("click", () => ctx.router.go({ v: "playlist", uri: created }));
        applyMsg.append(" ", open);
      }, `${meta?.name ?? "Playlist"} (arranged)`);
    });
    applyBtn.addEventListener("click", () => {
      const ord = orderNow();
      const changed = ord.filter((i, p) => i !== p).length;
      confirm2(`Reorder “${meta?.name ?? "this playlist"}” in Spotify? ${changed} of ${n} songs change position. The current order is saved first, so you can restore it from here.`, "Reorder playlist", async () => {
        addSnapshot(uri, { at: Date.now(), reason: "Before reordering", uids: tracks.map((t) => t.uid!), uris: tracks.map((t) => t.uri) });
        const r = await applyOrder(deps!.editor, uri, ord.map((i) => tracks[i]!.uid!), (d, tot) => (applyMsg.textContent = `Moving songs… ${d} / ${tot}`));
        applyMsg.textContent = r.verified ? `Done: ${r.moved} move${r.moved === 1 ? "" : "s"}, and Spotify now reports exactly the proposed order.` : `Applied ${r.moved} moves, but Spotify reports a different order (the playlist may have changed meanwhile). Use “Restore a previous order” if needed.`;
        ctx.toast(r.verified ? "Playlist reordered" : "Reordered, but the result differs", !r.verified);
        if (r.verified) {
          // The new order is now the playlist's own order.
          ctx.router.go({ v: "architect", uri });
        }
      });
    });
    restoreBtn.addEventListener("click", () => {
      const snaps = snapshotsFor(uri);
      const r = restoreBtn.getBoundingClientRect();
      import("../ui/context-menu.ts").then(({ openContextMenu }) =>
        openContextMenu(
          r.left,
          r.bottom + 4,
          snaps.map((s) => ({
            label: `${s.reason} · ${new Date(s.at).toLocaleString()}`,
            action: () =>
              confirm2(`Put the playlist back in the order it had ${new Date(s.at).toLocaleString()}?`, "Restore order", async () => {
                const rows = await deps!.editor.rows(uri);
                const have = new Set(rows.map((x) => x.uid));
                const target = s.uids.filter((u) => have.has(u));
                const extra = rows.filter((x) => !s.uids.includes(x.uid!)).map((x) => x.uid!);
                addSnapshot(uri, { at: Date.now(), reason: "Before restoring", uids: rows.map((x) => x.uid!), uris: rows.map((x) => x.uri) });
                const res = await applyOrder(deps!.editor, uri, [...target, ...extra]);
                ctx.toast(res.verified ? "Order restored" : "Restored, but the result differs", !res.verified);
                ctx.router.go({ v: "architect", uri });
              }),
          })),
        ),
      );
    });

    // ---------- Tools: duplicates and comparison ----------
    const dups = findDuplicates(tracks);
    const exact = dups.filter((d) => d.kind === "exact");
    const versions = dups.filter((d) => d.kind === "version");
    const dupBox = el(
      "div",
      { className: "sm-arch-tool" },
      el("b", null, "Duplicates"),
      exact.length || versions.length
        ? el(
            "ul",
            null,
            ...exact.map((d) => el("li", null, `${tracks[d.indexes[0]!]!.title} appears ${d.indexes.length}×`)),
            ...versions.map((d) => el("li", { className: "is-version" }, `Possible versions: ${d.indexes.map((i) => `“${tracks[i]!.title}”${tracks[i]!.album ? ` (${tracks[i]!.album})` : ""}`).join(" · ")}`)),
          )
        : el("p", { className: "smania-set-desc" }, "No duplicates found."),
    );
    if (exact.length && caps.remove && hasUids && !editNote) {
      const rm = el("button", { type: "button", className: "smania-btn is-ghost" }, `Remove ${exact.reduce((a, d) => a + d.indexes.length - 1, 0)} exact duplicate${exact.length === 1 && exact[0]!.indexes.length === 2 ? "" : "s"}…`);
      rm.addEventListener("click", () => {
        const rows = exact.flatMap((d) => d.indexes.slice(1)).map((i) => ({ uri: tracks[i]!.uri, uid: tracks[i]!.uid! }));
        confirm2(`Remove ${rows.length} repeated cop${rows.length === 1 ? "y" : "ies"} from the playlist (the first of each stays)? Possible other versions aren't touched.`, "Remove duplicates", async () => {
          addSnapshot(uri, { at: Date.now(), reason: "Before removing duplicates", uids: tracks.map((t) => t.uid!), uris: tracks.map((t) => t.uri) });
          await deps!.editor.remove(uri, rows);
          ctx.toast(`Removed ${rows.length} duplicate${rows.length === 1 ? "" : "s"}`);
          ctx.router.go({ v: "architect", uri });
        });
      });
      dupBox.append(rm);
    }
    const cmpSel = el("select", { className: "smania-style-select", "aria-label": "Compare with" }, el("option", { value: "" }, "Compare with another playlist…"));
    const cmpOut = el("div", { className: "sm-arch-compare" });
    library.items().then((items) => cmpSel.append(...items.filter((i) => i.type === "playlist" && i.uri !== uri).map((i) => el("option", { value: i.uri }, i.name))), () => {});
    cmpSel.addEventListener("change", async () => {
      if (!cmpSel.value) return;
      const otherUri = cmpSel.value;
      const otherName = cmpSel.selectedOptions[0]?.textContent ?? "Other playlist";
      cmpOut.replaceChildren(status("Reading…"));
      try {
        const other = await deps!.editor.rows(otherUri);
        const r = comparePlaylists(tracks, other);
        const mk = (label: string, xs: ArchTrack[]) => {
          const b = el("button", { type: "button", className: "smania-btn is-ghost", disabled: !xs.length || !caps.create || !caps.add }, `New playlist from these (${xs.length})…`);
          b.addEventListener("click", () => {
            confirm2(`Create a new playlist with these ${xs.length} songs?`, "Create playlist", async (name) => {
              const created = await deps!.editor.create(name);
              await deps!.editor.add(created, xs.map((t) => t.uri));
              ctx.toast(`Created “${name}”`);
            }, label);
          });
          return el("div", { className: "sm-arch-cmpcol" }, el("b", null, `${label}: ${xs.length}`), el("ul", null, ...xs.slice(0, 8).map((t) => el("li", null, `${t.title} · ${t.artists[0] ?? ""}`)), xs.length > 8 ? el("li", null, `… and ${xs.length - 8} more`) : ""), b);
        };
        cmpOut.replaceChildren(mk("In both", r.both), mk(`Only in ${meta?.name ?? "this playlist"}`, r.onlyA), mk(`Missing here (only in ${otherName})`, r.onlyB));
      } catch (e) {
        cmpOut.replaceChildren(status(`Couldn't read that playlist: ${e instanceof Error ? e.message : String(e)}`));
      }
    });
    toolsBox.replaceChildren(dupBox, el("div", { className: "sm-arch-tool" }, el("b", null, "Compare"), cmpSel, cmpOut));

    fillPresets();
    syncControls();
    run();
  }

  /** Confirmation dialog before anything changes in Spotify; shows errors in place. */
  function confirm2(message: string, okLabel: string, action: (name: string) => Promise<void>, nameField?: string): void {
    const ok = el("button", { type: "button", className: "smania-btn is-play" }, okLabel);
    const cancel = el("button", { type: "button", className: "smania-btn" }, "Cancel");
    const msg = el("p", { className: "smania-set-desc" });
    const input = el("input", { type: "text", className: "smania-filter", "aria-label": "Name", spellcheck: "false" });
    if (nameField !== undefined) input.value = nameField;
    const box = el("div", { className: "sm-arch-modal", role: "dialog", "aria-modal": "true", "aria-label": okLabel }, el("div", { className: "sm-arch-modal-card" }, el("p", null, message), nameField !== undefined ? input : "", msg, el("div", { className: "sm-arch-row" }, ok, cancel)));
    const close = () => box.remove();
    cancel.addEventListener("click", close);
    box.addEventListener("keydown", (e) => e.key === "Escape" && close());
    ok.addEventListener("click", async () => {
      ok.disabled = cancel.disabled = true;
      msg.textContent = "Working…";
      if (nameField !== undefined && !input.value.trim()) return void (msg.textContent = "Give it a name first.");
      try {
        await action(input.value.trim());
        close();
      } catch (e) {
        msg.textContent = `It didn't work: ${e instanceof Error ? e.message : String(e)}. Nothing else was changed after the error.`;
        ok.disabled = cancel.disabled = false;
      }
    });
    overlayHost().append(box);
    (nameField !== undefined ? input : ok).focus();
    input.addEventListener("keydown", (e) => e.key === "Enter" && ok.click());
  }

  return () => {
    disposed = true;
    document.querySelectorAll(".sm-arch-modal").forEach((m) => m.remove());
  };
}
