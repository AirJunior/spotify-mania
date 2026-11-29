// Studio → Skin: the skin library (originals, presets, your skins) and the
// component editors (notes, receptors, holds, hit effects, colours, sounds).
// Edits autosave to your skin; editing a preset makes your own copy first, so
// presets never change. Undo / redo is the Studio's (it snapshots the library).

import { createHitSounds, type HitSoundPlayer } from "../audio/hitsounds.ts";
import { buildSkin } from "../render/skins/custom.ts";
import { SKINS, getSkin } from "../render/skins/index.ts";
import { drawSkinThumb, THUMB_H, THUMB_W } from "../render/skins/thumb.ts";
import { importAsset, packAssets, skinImage, unpackAssets, onSkinAsset } from "../skins/assets.ts";
import { BUILTIN_SOUNDS, COMPONENTS, presetComponent, presetDef, SHAPES, SKIN_PRESETS, skinAssets, type Component, type SkinDef, type SoundRef } from "../skins/def.ts";
import { addImportedSkin, deleteSkin, duplicateSkin, getSkinDef, isSkinDefId, listSkins, parseSkinFile, putSkin, renameSkin, skinFileJson, toggleFavourite } from "../skins/store.ts";
import type { Settings } from "../settings/settings.ts";
import { colorInput } from "../ui/color-picker.ts";
import { askText } from "../ui/dialog.ts";
import { el } from "../ui/dom.ts";
import type { PreviewControls, PreviewDensity } from "../ui/settings-preview.ts";

export interface SkinEditorApi {
  settings(): Settings;
  /** Makes this the active skin (the noteSkin setting). */
  use(id: string): void;
  /** Before an undoable change (same key within a moment = one step). */
  remember(key: string): void;
  /** After any change: preview, markers, undo buttons. */
  changed(): void;
  /** The gameplay preview's controls (null while it isn't showing). */
  preview(): PreviewControls | null;
  laneColors(): string[];
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const mul = (v: number) => `${v.toFixed(2)}×`;
const ms = (v: number) => `${Math.round(v)} ms`;
const px = (v: number) => `${v.toFixed(1)} px`;

let tab: Component = "note";

export function mountSkinEditor(api: SkinEditorApi): { el: HTMLElement; sync(): void; applyPreview(): void; dispose(): void; sounds: HitSoundPlayer } {
  const sounds = createHitSounds();
  const root = el("div", { className: "sk" });
  const status = el("span", { className: "sk-status", "aria-live": "polite" });
  let statusTimer = 0;
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.classList.toggle("is-bad", bad);
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => (status.textContent = ""), 4000);
  };

  const activeId = () => api.settings().noteSkin;
  const activeDef = (): SkinDef | null => (isSkinDefId(activeId()) ? getSkinDef(activeId()) : null);
  const colorsFor = (d: SkinDef | null) => (d && d.colors.mode === "custom" ? d.colors.lanes.slice() : api.laneColors());

  /** Edits the active skin (copying a preset first). Autosaves. */
  const edit = (key: string, fn: (d: SkinDef) => void) => {
    let d = activeDef();
    if (!d) return;
    api.remember(`skin.${key}`);
    if (d.id.startsWith("p:")) {
      d = duplicateSkin(d.id);
      api.use(d.id);
      say(`Made your own copy: “${d.name}”. The preset is unchanged.`);
      render();
    }
    const next: SkinDef = JSON.parse(JSON.stringify(d));
    fn(next);
    putSkin(next);
    sounds.set(next.sound);
    api.changed();
    syncAll();
    if (!status.textContent) say("Saved");
  };

  // ---------- Controls ----------
  const syncs: (() => void)[] = [];
  const syncAll = () => {
    for (const s of syncs) s();
    drawLanes();
  };
  const row = (label: string, control: HTMLElement, out?: HTMLElement, hint?: string) =>
    el("div", { className: "sk-row" }, el("span", { className: "sk-label", title: hint ?? "" }, label), el("div", { className: "sk-ctl" }, control, out ?? ""));
  const def = () => activeDef()!;
  const range = (label: string, min: number, max: number, step: number, get: (d: SkinDef) => number, set: (d: SkinDef, v: number) => void, fmt: (v: number) => string, key: string, hint?: string) => {
    const input = el("input", { type: "range", min, max, step, "aria-label": label });
    const out = el("output", { className: "sk-out" });
    input.addEventListener("input", () => edit(key, (d) => set(d, Number(input.value))));
    syncs.push(() => {
      const v = get(def());
      input.value = String(v);
      out.textContent = fmt(v);
    });
    return row(label, input, out, hint);
  };
  const seg = <T extends string | number | boolean>(label: string, opts: [T, string][], get: (d: SkinDef) => T, set: (d: SkinDef, v: T) => void, key: string) => {
    const g = el("div", { className: "sk-seg", role: "group", "aria-label": label });
    const bs = opts.map(([v, text]) => {
      const b = el("button", { type: "button" }, text);
      b.addEventListener("click", () => edit(key, (d) => set(d, v)));
      g.append(b);
      return { b, v };
    });
    syncs.push(() => bs.forEach(({ b, v }) => b.setAttribute("aria-pressed", String(get(def()) === v))));
    return row(label, g);
  };
  const toggle = (label: string, get: (d: SkinDef) => boolean, set: (d: SkinDef, v: boolean) => void, key: string) => seg(label, [[true, "On"], [false, "Off"]], get, set, key);
  const color = (label: string, get: (d: SkinDef) => string, set: (d: SkinDef, v: string) => void, key: string) => {
    const c = colorInput(label);
    c.addEventListener("input", () => edit(key, (d) => set(d, c.value)));
    syncs.push(() => (c.value = get(def())));
    return row(label, c);
  };
  const shapePicker = (label: string, withSame: boolean, get: (d: SkinDef) => string, set: (d: SkinDef, v: string) => void, key: string) => {
    const g = el("div", { className: "sk-shapes", role: "group", "aria-label": label });
    const opts = [...(withSame ? [{ id: "same", label: "Same as notes" }] : []), ...SHAPES];
    const bs = opts.map((o) => {
      const cv = el("canvas", { width: 44, height: 30, "aria-hidden": "true" });
      if (o.id !== "same") {
        const g2 = cv.getContext("2d");
        if (g2) {
          const base = presetDef("custom");
          const sk = buildSkin({ ...base, note: { ...base.note, shape: o.id as SkinDef["note"]["shape"], fill: "solid", highlight: false, glow: 0, aspect: 0.6 } });
          sk.note(g2, { lane: 2, cx: 22, cy: 15, w: 34, h: 20, color: "#ffb43d" });
        }
      }
      const b = el("button", { type: "button", title: o.label, "aria-label": o.label }, o.id === "same" ? el("span", null, "Same") : cv);
      b.addEventListener("click", () => edit(key, (d) => set(d, o.id)));
      g.append(b);
      return { b, id: o.id };
    });
    syncs.push(() => bs.forEach(({ b, id }) => b.setAttribute("aria-pressed", String(get(def()) === id))));
    return row(label, g);
  };
  const soundOptions = (): [SoundRef, string][] => [["none", "None"], ...BUILTIN_SOUNDS.map((s) => [s, s[0]!.toUpperCase() + s.slice(1)] as [SoundRef, string])];
  const soundPick = (label: string, get: (d: SkinDef) => SoundRef, set: (d: SkinDef, v: SoundRef) => void, vol: (d: SkinDef) => number, key: string) => {
    const sel = el("select", { className: "sk-select", "aria-label": label });
    const fill = () => {
      const cur = get(def());
      sel.replaceChildren(...soundOptions().map(([v, t]) => el("option", { value: v }, t)), ...(cur.startsWith("asset:") ? [el("option", { value: cur }, "Imported sound")] : []), el("option", { value: "__import" }, "Import a sound…"));
      sel.value = cur;
    };
    sel.addEventListener("change", async () => {
      if (sel.value === "__import") {
        const file = await pickFile("audio/*");
        if (!file) return fill();
        try {
          const id = await importAsset("sound", file);
          edit(key, (d) => set(d, `asset:${id}`));
          say(`Imported “${file.name}”`);
        } catch (e) {
          say(e instanceof Error ? e.message : String(e), true);
        }
        return fill();
      }
      edit(key, (d) => set(d, sel.value));
      sounds.preview(sel.value, vol(def()));
    });
    const play = el("button", { type: "button", className: "sk-mini", title: "Play", "aria-label": `Play ${label}` }, "▶");
    play.addEventListener("click", () => sounds.preview(get(def()), vol(def())));
    syncs.push(fill);
    return row(label, el("div", { className: "sk-inline" }, sel, play));
  };
  const imageSlots = (label: string, part: "note" | "receptor") => {
    const g = el("div", { className: "sk-slots" });
    const slots = [0, 1, 2, 3].map((lane) => {
      const thumb = el("span", { className: "sk-slot-img" });
      const pick = el("button", { type: "button", className: "sk-mini" }, "Image…");
      const clear = el("button", { type: "button", className: "sk-mini", title: "Remove the image (back to the shape)" }, "✕");
      pick.addEventListener("click", async () => {
        const file = await pickFile("image/png,image/jpeg,image/webp,image/gif");
        if (!file) return;
        try {
          const id = await importAsset("image", file);
          edit(`${part}.img${lane}`, (d) => (d[part].images[lane] = id));
          say(`Lane ${lane + 1}: “${file.name}”`);
        } catch (e) {
          say(e instanceof Error ? e.message : String(e), true);
        }
      });
      clear.addEventListener("click", () => edit(`${part}.img${lane}`, (d) => (d[part].images[lane] = null)));
      g.append(el("div", { className: "sk-slot" }, el("b", null, `Lane ${lane + 1}`), thumb, el("div", { className: "sk-inline" }, pick, clear)));
      return { thumb, clear, lane };
    });
    const sync = () =>
      slots.forEach(({ thumb, clear, lane }) => {
        const id = def()[part].images[lane];
        const img = id ? skinImage(id) : null;
        thumb.replaceChildren(img ? el("img", { src: img.src, alt: "" }) : el("span", null, id ? "…" : "Shape"));
        clear.disabled = !id;
      });
    syncs.push(sync);
    return el("div", { className: "sk-block" }, el("span", { className: "sk-label" }, label), g);
  };

  // ---------- Per-lane strip: note, idle and pressed receptor for each lane ----------
  const lanesCanvas = el("canvas", { className: "sk-lanes", width: 360, height: 118, "aria-label": "Your notes and receptors, lane by lane" });
  function drawLanes(): void {
    const g = lanesCanvas.getContext("2d");
    const d = activeDef();
    if (!g) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const W = 360, Hh = 118;
    if (lanesCanvas.width !== W * dpr) {
      lanesCanvas.width = W * dpr;
      lanesCanvas.height = Hh * dpr;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, Hh);
    const sk = d ? buildSkin(d, skinImage) : getSkin(activeId());
    const cols = colorsFor(d);
    const lw = W / 4;
    for (let l = 0; l < 4; l++) {
      const cx = lw * l + lw / 2;
      const w = lw - 18;
      const h = Math.max(8, Math.min(w * sk.aspect, 40));
      for (const [cy, kind] of [[22, "note"], [62, "idle"], [100, "down"]] as const) {
        g.save();
        const n = { lane: l, cx, cy, w, h: Math.min(h, 34), color: cols[l] ?? "#ffb43d" };
        if (kind === "note") sk.note(g, n);
        else sk.receptor(g, n, kind === "down");
        g.restore();
      }
    }
  }
  const unsubAssets = onSkinAsset(() => syncAll());

  // ---------- Library ----------
  const thumb = (sk: ReturnType<typeof getSkin>, cols: string[]) => {
    const cv = el("canvas", { className: "sk-card-art", width: THUMB_W, height: THUMB_H, "aria-hidden": "true" });
    try {
      drawSkinThumb(cv, sk, cols);
    } catch {
      /* a thumbnail never blocks the list */
    }
    return cv;
  };
  const card = (id: string, name: string, sub: string, art: HTMLElement, extra: HTMLElement[] = []) => {
    const active = activeId() === id;
    const b = el("button", { type: "button", className: `sk-card${active ? " is-active" : ""}`, "aria-pressed": String(active), title: active ? "In use" : `Use ${name}` }, art, el("b", null, name), el("span", null, sub));
    b.addEventListener("click", () => {
      api.remember("skin.use");
      api.use(id);
      sounds.set(getSkinDef(id)?.sound ?? null);
      api.changed();
      render();
    });
    return el("div", { className: "sk-card-wrap" }, b, ...(extra.length ? [el("div", { className: "sk-card-tools" }, ...extra)] : []));
  };
  const tool = (label: string, title: string, fn: () => void, cls = "") => {
    const b = el("button", { type: "button", className: `sk-mini ${cls}`, title, "aria-label": title }, label);
    b.addEventListener("click", (e) => (e.stopPropagation(), fn()));
    return b;
  };
  /** Two clicks to delete (no accidental loss). */
  const deleteTool = (d: SkinDef) => {
    let armed = false;
    const b = tool("Delete", `Delete “${d.name}”`, () => {
      if (!armed) {
        armed = true;
        b.textContent = "Sure?";
        b.classList.add("is-danger");
        setTimeout(() => {
          armed = false;
          b.textContent = "Delete";
          b.classList.remove("is-danger");
        }, 3500);
        return;
      }
      api.remember("skin.delete");
      const wasActive = activeId() === d.id;
      deleteSkin(d.id);
      if (wasActive) api.use(`p:${d.preset}`);
      api.changed();
      say(`Deleted “${d.name}” (Undo brings it back)`);
      render();
    });
    return b;
  };

  async function exportSkin(d: SkinDef): Promise<void> {
    const assets = await packAssets(skinAssets(d));
    const url = URL.createObjectURL(new Blob([skinFileJson(d, assets)], { type: "application/json" }));
    const a = el("a", { href: url, download: `${d.name.replace(/[^\w -]+/g, "").trim() || "skin"}.smskin.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    say(`Exported “${d.name}”`);
  }
  async function importSkin(): Promise<void> {
    const file = await pickFile(".json,application/json");
    if (!file) return;
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error("That file is too large for a skin (12 MB max).");
      const { skin, assets } = parseSkinFile(await file.text());
      const remap = await unpackAssets(assets);
      api.remember("skin.import");
      const added = addImportedSkin(skin, remap);
      api.use(added.id);
      api.changed();
      const lost = Object.keys(assets).length - remap.size;
      say(lost > 0 ? `Imported “${added.name}” (${lost} file${lost === 1 ? "" : "s"} couldn't be read: shapes / silence are used instead)` : `Imported “${added.name}”`);
      render();
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), true);
    }
  }

  function library(): HTMLElement {
    const mine = listSkins().sort((a, b) => Number(b.fav) - Number(a.fav) || b.updated - a.updated);
    const theme = api.laneColors();
    const newBtn = el("button", { type: "button", className: "smania-btn" }, "New skin");
    newBtn.addEventListener("click", () => {
      api.remember("skin.new");
      const d = duplicateSkin("p:custom", "My skin");
      api.use(d.id);
      api.changed();
      render();
    });
    const impBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Import…");
    impBtn.addEventListener("click", () => void importSkin());
    return el(
      "section",
      { className: "sk-lib" },
      el("div", { className: "sk-lib-head" }, el("h3", { className: "sms-group" }, "Your skins"), newBtn, impBtn),
      mine.length
        ? el(
            "div",
            { className: "sk-cards" },
            ...mine.map((d) =>
              card(d.id, d.name, `${d.fav ? "★ " : ""}from ${SKIN_PRESETS.find((p) => p.id === d.preset)?.name ?? "Custom"} · ${new Date(d.updated || d.created).toLocaleDateString()}`, thumb(buildSkin(d, skinImage), colorsFor(d)), [
                tool(d.fav ? "★" : "☆", d.fav ? "Unfavourite" : "Favourite", () => (toggleFavourite(d.id), render()), d.fav ? "is-on" : ""),
                tool("Rename", `Rename “${d.name}”`, async () => {
                  const n = await askText({ title: "Rename skin", value: d.name, ok: "Rename" });
                  if (!n) return;
                  api.remember("skin.rename");
                  try {
                    renameSkin(d.id, n);
                  } catch (e) {
                    say(e instanceof Error ? e.message : String(e), true);
                  }
                  render();
                }),
                tool("Duplicate", `Duplicate “${d.name}”`, () => {
                  api.remember("skin.dup");
                  const c = duplicateSkin(d.id);
                  say(`Made “${c.name}”`);
                  render();
                }),
                tool("Export", `Export “${d.name}” to a file`, () => void exportSkin(d)),
                deleteTool(d),
              ]),
            ),
          )
        : el("p", { className: "sms-desc" }, "None yet. Edit any preset below (your own copy is made automatically), or start a New skin."),
      el("h3", { className: "sms-group" }, "Presets"),
      el(
        "div",
        { className: "sk-cards" },
        ...SKIN_PRESETS.map((p) => {
          const d = getSkinDef(`p:${p.id}`)!;
          return card(d.id, p.name, p.description, thumb(buildSkin(d), colorsFor(d)), [
            tool("Make my copy", `Copy ${p.name} into your skins`, () => {
              api.remember("skin.copy");
              const c = duplicateSkin(d.id);
              api.use(c.id);
              api.changed();
              say(`Made “${c.name}”`);
              render();
            }),
          ]);
        }),
      ),
      el("h3", { className: "sms-group" }, "Originals"),
      el("div", { className: "sk-cards" }, ...SKINS.map((s) => card(s.id, s.name, s.description, thumb(s, theme)))),
    );
  }

  // ---------- Component editors ----------
  function componentView(c: Component): HTMLElement[] {
    const N = (d: SkinDef) => d.note, R = (d: SkinDef) => d.receptor, H = (d: SkinDef) => d.hold, X = (d: SkinDef) => d.hit, C = (d: SkinDef) => d.colors, S = (d: SkinDef) => d.sound;
    switch (c) {
      case "note":
        return [
          shapePicker("Shape", false, (d) => N(d).shape, (d, v) => (N(d).shape = v as SkinDef["note"]["shape"]), "note.shape"),
          seg("Fill", [["solid", "Solid"], ["gradient", "Gradient"], ["glass", "Glass"], ["hollow", "Hollow"], ["split", "Two-tone"]], (d) => N(d).fill, (d, v) => (N(d).fill = v), "note.fill"),
          range("Height", 0.12, 1.2, 0.01, (d) => N(d).aspect, (d, v) => (N(d).aspect = v), mul, "note.aspect", "Height relative to width (round shapes stay round)."),
          range("Width", 0.4, 1, 0.01, (d) => N(d).width, (d, v) => (N(d).width = v), pct, "note.width", "Share of the lane."),
          range("Outline", 0, 6, 0.5, (d) => N(d).outline, (d, v) => (N(d).outline = v), px, "note.outline"),
          seg("Outline colour", [["dark", "Dark"], ["light", "Light"], ["lane", "Lane"], ["none", "None"]], (d) => N(d).outlineColor, (d, v) => (N(d).outlineColor = v), "note.oc"),
          range("Opacity", 0.2, 1, 0.01, (d) => N(d).opacity, (d, v) => (N(d).opacity = v), pct, "note.opacity"),
          range("Glow", 0, 1.5, 0.01, (d) => N(d).glow, (d, v) => (N(d).glow = v), pct, "note.glow", "Also scaled by Settings → Glow."),
          range("Shadow", 0, 1, 0.01, (d) => N(d).shadow, (d, v) => (N(d).shadow = v), pct, "note.shadow"),
          toggle("Highlight", (d) => N(d).highlight, (d, v) => (N(d).highlight = v), "note.hl"),
          imageSlots("Images (instead of the shape)", "note"),
          toggle("Tint images", (d) => N(d).tint, (d, v) => (N(d).tint = v), "note.tint"),
        ];
      case "receptor":
        return [
          shapePicker("Shape", true, (d) => R(d).shape, (d, v) => (R(d).shape = v as SkinDef["receptor"]["shape"]), "rec.shape"),
          seg("Style", [["outline", "Outline"], ["ghost", "Ghost"], ["filled", "Filled"], ["solid", "Solid"]], (d) => R(d).style, (d, v) => (R(d).style = v), "rec.style"),
          range("Size", 0.6, 1.3, 0.01, (d) => R(d).size, (d, v) => (R(d).size = v), pct, "rec.size"),
          range("Pressed size", 0.7, 1.2, 0.01, (d) => R(d).pressScale, (d, v) => (R(d).pressScale = v), pct, "rec.press", "Size while the key is held."),
          range("Outline", 0, 6, 0.5, (d) => R(d).outline, (d, v) => (R(d).outline = v), px, "rec.outline"),
          range("Opacity", 0.1, 1, 0.01, (d) => R(d).opacity, (d, v) => (R(d).opacity = v), pct, "rec.opacity"),
          range("Pressed glow", 0, 1.5, 0.01, (d) => R(d).glow, (d, v) => (R(d).glow = v), pct, "rec.glow"),
          imageSlots("Images (instead of the shape)", "receptor"),
        ];
      case "hold":
        return [
          range("Body width", 0.15, 1, 0.01, (d) => H(d).width, (d, v) => (H(d).width = v), pct, "hold.width"),
          toggle("Rounded body", (d) => H(d).round, (d, v) => (H(d).round = v), "hold.round"),
          toggle("Edge rails", (d) => H(d).rails, (d, v) => (H(d).rails = v), "hold.rails"),
          seg("End cap", [["shape", "Note shape"], ["bar", "Bar"], ["none", "None"]], (d) => H(d).cap, (d, v) => (H(d).cap = v), "hold.cap"),
          el("p", { className: "sms-desc sk-note" }, "Hold fill (solid, outline, striped) is in Playfield → Hold style."),
        ];
      case "hit":
        return [
          seg("Burst", [["ring", "Ring"], ["flash", "Flash"], ["shape", "Shape"], ["star", "Star"], ["none", "None"]], (d) => X(d).burst, (d, v) => (X(d).burst = v), "hit.burst"),
          seg("Particles", [["dot", "Dots"], ["square", "Squares"], ["spark", "Sparks"], ["shard", "Shards"], ["none", "None"]], (d) => X(d).particles, (d, v) => (X(d).particles = v), "hit.particles"),
          range("Burst size", 0.5, 2, 0.01, (d) => X(d).size, (d, v) => (X(d).size = v), mul, "hit.size"),
          range("Duration", 100, 600, 10, (d) => X(d).durationMs, (d, v) => (X(d).durationMs = v), ms, "hit.dur"),
          range("Lane flash", 0, 1, 0.01, (d) => X(d).laneFlash, (d, v) => (X(d).laneFlash = v), pct, "hit.flash", "The light up the lane on presses and hits."),
          range("Miss flash", 0, 1, 0.01, (d) => X(d).missWash, (d, v) => (X(d).missWash = v), pct, "hit.miss"),
          seg("Miss effect", [["fade", "Fade"], ["drop", "Drop"], ["cross", "Cross"]], (d) => X(d).miss, (d, v) => (X(d).miss = v), "hit.missfx"),
          el("p", { className: "sms-desc sk-note" }, "Reduce flashes and motion for every skin in Settings → Effects (Reduced / Off) and Studio → Interface → Motion. Judgement and combo text: Effects & HUD."),
        ];
      case "colors":
        return [
          seg("Lane colours", [["theme", "From my theme"], ["custom", "This skin's own"]], (d) => C(d).mode, (d, v) => (C(d).mode = v), "col.mode"),
          ...[0, 1, 2, 3].map((l) => color(`Lane ${l + 1}`, (d) => C(d).lanes[l]!, (d, v) => ((C(d).lanes[l] = v), (C(d).mode = "custom")), `col.l${l}`)),
          seg("Judgement colours", [[false, "From my theme"], [true, "This skin's own"]], (d) => C(d).judge !== null, (d, v) => (C(d).judge = v ? (C(d).judge ?? { perfect: "#ffe066", great: "#6cf0c2", good: "#6ab8ff", miss: "#ff5c7a" }) : null), "col.jmode"),
          ...(["perfect", "great", "good", "miss"] as const).map((k) =>
            color(k[0]!.toUpperCase() + k.slice(1), (d) => C(d).judge?.[k] ?? "#ffffff", (d, v) => (C(d).judge = { ...(C(d).judge ?? { perfect: "#ffe066", great: "#6cf0c2", good: "#6ab8ff", miss: "#ff5c7a" }), [k]: v }), `col.j${k}`),
          ),
        ];
      case "sound":
        return [
          toggle("Hit sounds", (d) => S(d).enabled, (d, v) => (S(d).enabled = v), "snd.on"),
          range("Skin volume", 0, 1, 0.01, (d) => S(d).volume, (d, v) => (S(d).volume = v), pct, "snd.vol", "All of this skin's sounds. Separate from Spotify's volume."),
          soundPick("Hit", (d) => S(d).hit, (d, v) => (S(d).hit = v), (d) => S(d).vol.hit, "snd.hit"),
          range("Hit volume", 0, 1, 0.01, (d) => S(d).vol.hit, (d, v) => (S(d).vol.hit = v), pct, "snd.vhit"),
          toggle("Different sound per lane", (d) => S(d).perLane, (d, v) => (S(d).perLane = v), "snd.perlane"),
          ...[0, 1, 2, 3].map((l) => soundPick(`Lane ${l + 1}`, (d) => S(d).lanes[l]!, (d, v) => ((S(d).lanes[l] = v), (S(d).perLane = true)), (d) => S(d).vol.hit, `snd.l${l}`)),
          soundPick("Hold release", (d) => S(d).holdEnd, (d, v) => (S(d).holdEnd = v), (d) => S(d).vol.holdEnd, "snd.hold"),
          range("Hold release volume", 0, 1, 0.01, (d) => S(d).vol.holdEnd, (d, v) => (S(d).vol.holdEnd = v), pct, "snd.vhold"),
          soundPick("Miss", (d) => S(d).miss, (d, v) => (S(d).miss = v), (d) => S(d).vol.miss, "snd.miss"),
          range("Miss volume", 0, 1, 0.01, (d) => S(d).vol.miss, (d, v) => (S(d).vol.miss = v), pct, "snd.vmiss"),
          soundPick("Combo milestone", (d) => S(d).milestone, (d, v) => (S(d).milestone = v), (d) => S(d).vol.milestone, "snd.ms"),
          seg("Milestone every", [[0, "Off"], [25, "25"], [50, "50"], [100, "100"], [200, "200"]], (d) => S(d).milestoneEvery, (d, v) => (S(d).milestoneEvery = v), "snd.every"),
          range("Pitch", 0.5, 2, 0.01, (d) => S(d).pitch, (d, v) => (S(d).pitch = v), mul, "snd.pitch"),
          range("Variation", 0, 0.2, 0.01, (d) => S(d).variation, (d, v) => (S(d).variation = v), pct, "snd.var", "A little random pitch on each hit, so streams sound less mechanical."),
          el("p", { className: "sms-desc sk-note" }, "Sounds play when a note is judged, through the app's own audio (never Spotify's player). Imported sounds: up to 1 MB and 5 seconds, stored on this device."),
        ];
    }
  }

  // ---------- Preview controls ----------
  let auto = true, paused = false, hud = true, rate = 1, density: PreviewDensity = "normal";
  function previewBar(): HTMLElement {
    const p = () => api.preview();
    const mk = (label: string, title: string, fn: (b: HTMLButtonElement) => void, pressed?: () => boolean) => {
      const b = el("button", { type: "button", className: "sk-mini", title }, label) as HTMLButtonElement;
      if (pressed) b.setAttribute("aria-pressed", String(pressed()));
      b.addEventListener("click", () => {
        fn(b);
        if (pressed) b.setAttribute("aria-pressed", String(pressed()));
      });
      return b;
    };
    const playPause = mk(paused ? "▶ Play" : "❚❚ Pause", "Pause or play the preview", (b) => {
      paused = !paused;
      p()?.setPaused(paused);
      b.textContent = paused ? "▶ Play" : "❚❚ Pause";
    });
    const restart = mk("↺ Restart", "Restart the preview", () => {
      if (paused) playPause.click(); // a restart plays from the top
      p()?.restart();
    });
    const mode = mk(auto ? "Auto-play" : "You play", "Auto-play, or play the preview yourself with your lane keys", (b) => {
      auto = !auto;
      p()?.setAuto(auto);
      b.textContent = auto ? "Auto-play" : "You play";
    }, () => !auto);
    const hudB = mk("HUD", "Show the score and accuracy", () => {
      hud = !hud;
      p()?.setHud(hud);
    }, () => hud);
    const speed = el("select", { className: "sk-select", "aria-label": "Preview speed" }, ...[0.25, 0.5, 1, 1.5, 2].map((v) => el("option", { value: String(v) }, `${v}×`)));
    speed.value = String(rate);
    speed.addEventListener("change", () => ((rate = Number(speed.value)), p()?.setRate(rate)));
    const dens = el("select", { className: "sk-select", "aria-label": "Preview note density" }, el("option", { value: "light" }, "Light"), el("option", { value: "normal" }, "Normal"), el("option", { value: "dense" }, "Dense"));
    dens.value = density;
    dens.addEventListener("change", () => ((density = dens.value as PreviewDensity), p()?.setDensity(density)));
    return el("div", { className: "sk-pbar" }, el("span", { className: "sk-label" }, "Preview"), playPause, restart, mode, hudB, speed, dens);
  }
  /** Re-applies the preview options after the preview is (re)mounted. */
  const applyPreview = () => {
    const p = api.preview();
    if (!p) return;
    p.setPaused(paused);
    p.setRate(rate);
    p.setHud(hud);
    if (density !== "normal") p.setDensity(density);
    if (!auto) p.setAuto(false);
  };

  // ---------- Render ----------
  function render(): void {
    syncs.length = 0;
    const d = activeDef();
    const name = d ? d.name : getSkin(activeId()).name;
    const kind = !d ? "Original (drawn by code)" : d.id.startsWith("p:") ? "Preset · editing makes your own copy" : `Your skin · from ${SKIN_PRESETS.find((p) => p.id === d.preset)?.name ?? "Custom"}`;
    const head = el("div", { className: "sk-head" }, el("div", { className: "sk-title" }, el("span", { className: "smania-kicker" }, "Active skin"), el("h3", null, name), el("span", { className: "sms-desc" }, kind)), status);
    const nodes: HTMLElement[] = [head, previewBar(), lanesCanvas];
    if (d) {
      const tabs = el("div", { className: "sk-tabs", role: "tablist", "aria-label": "Skin parts" });
      for (const c of COMPONENTS) {
        const b = el("button", { type: "button", role: "tab", "aria-selected": String(c.id === tab) }, c.label);
        b.addEventListener("click", () => ((tab = c.id), render()));
        tabs.append(b);
      }
      const resetC = el("button", { type: "button", className: "sk-mini", title: `Back to ${SKIN_PRESETS.find((p) => p.id === d.preset)?.name ?? "the preset"}'s ${COMPONENTS.find((c) => c.id === tab)!.label.toLowerCase()}` }, `Reset ${COMPONENTS.find((c) => c.id === tab)!.label.toLowerCase()}`);
      resetC.addEventListener("click", () => edit(`reset.${tab}`, (x) => ((x as unknown as Record<string, unknown>)[tab] = presetComponent(x.preset, tab))));
      const resetAll = el("button", { type: "button", className: "sk-mini", title: "Every part back to the preset it came from" }, "Reset skin");
      resetAll.addEventListener("click", () => edit("reset.all", (x) => COMPONENTS.forEach((c) => ((x as unknown as Record<string, unknown>)[c.id] = presetComponent(x.preset, c.id)))));
      nodes.push(el("div", { className: "sk-tabbar" }, tabs, el("div", { className: "sk-inline" }, resetC, resetAll)), el("div", { className: "sk-editor" }, ...componentView(tab)));
    } else {
      const go = el("button", { type: "button", className: "smania-btn" }, "Make an editable skin");
      go.addEventListener("click", () => {
        api.remember("skin.new");
        const c = duplicateSkin("p:classic");
        api.use(c.id);
        api.changed();
        render();
      });
      nodes.push(el("div", { className: "sk-editor" }, el("p", { className: "sms-desc" }, "Original skins are drawn by code and can't be edited. Pick a preset below (editing it makes your own copy) or make an editable skin."), go));
    }
    nodes.push(library());
    root.replaceChildren(...nodes);
    syncAll();
  }

  sounds.set(activeDef()?.sound ?? null);
  render();
  return {
    el: root,
    sync: render,
    applyPreview,
    dispose: () => {
      unsubAssets();
      sounds.dispose();
      clearTimeout(statusTimer);
    },
    sounds,
  };
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = el("input", { type: "file", accept, hidden: true });
    input.addEventListener("change", () => {
      resolve(input.files?.[0] ?? null);
      input.remove();
    });
    input.addEventListener("cancel", () => (resolve(null), input.remove()));
    document.body.append(input);
    input.click();
  });
}
