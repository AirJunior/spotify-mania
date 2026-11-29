// Skin Studio: skin definitions, presets, sanitising, the library, files,
// asset validation, hit-sound synthesis and drawing every shape/fill.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { presetDef, sanitizeSkin, SKIN_PRESETS, SHAPES, skinAssets, presetComponent } = await import("../src/skins/def.ts");
const store = await import("../src/skins/store.ts");
const { validateAsset } = await import("../src/skins/assets.ts");
const { synthSound } = await import("../src/audio/hitsounds.ts");
const { buildSkin, shade } = await import("../src/render/skins/custom.ts");
const { BUILTIN_SOUNDS } = await import("../src/skins/def.ts");
const { sanitizeSettings, DEFAULT_SETTINGS } = await import("../src/settings/settings.ts");

/** A canvas context that accepts every call and counts drawing operations. */
function fakeCtx() {
  const counts = { fill: 0, stroke: 0, drawImage: 0 };
  const grad = { addColorStop() {} };
  const target: Record<string, unknown> = {};
  const g = new Proxy(target, {
    get(t, k: string) {
      if (k in t) return t[k];
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => grad;
      if (k in counts) return () => counts[k as keyof typeof counts]++;
      return () => {};
    },
    set(t, k: string, v) {
      t[k] = v;
      return true;
    },
  });
  return { g: g as unknown as CanvasRenderingContext2D, counts };
}

describe("skin definitions", () => {
  it("has 12 distinct presets that configure components, not just colours", () => {
    assert.equal(SKIN_PRESETS.length, 12);
    const defs = SKIN_PRESETS.map((p) => presetDef(p.id));
    assert.equal(new Set(defs.map((d) => JSON.stringify({ ...d, id: 0, name: 0, preset: 0 }))).size, 12);
    assert.ok(new Set(defs.map((d) => d.note.shape)).size >= 7, "many note shapes");
    assert.ok(new Set(defs.map((d) => d.hit.burst)).size >= 4, "several hit bursts");
    assert.ok(new Set(defs.map((d) => d.sound.hit)).size >= 6, "several hit sounds");
  });
  it("presetDef returns fresh copies (editing one never changes the preset)", () => {
    const a = presetDef("neon");
    a.note.glow = 0;
    a.colors.lanes[0] = "#000000";
    assert.notEqual(presetDef("neon").note.glow, 0);
    assert.notEqual(presetDef("neon").colors.lanes[0], "#000000");
  });
  it("sanitises malformed skins: clamps, repairs and drops unsafe values", () => {
    const s = sanitizeSkin({ id: "u:ok", name: "  X  ", preset: "pixel", note: { shape: "blob", aspect: 99, opacity: -1, images: ["img-abc", "../../etc", 5] }, colors: { mode: "custom", lanes: ["#FFFFFF", "red", null, "#123456"] }, sound: { hit: "javascript:x", lanes: ["asset:snd-a1", "asset:../x"], milestoneEvery: 7, pitch: 9 } });
    assert.equal(s.id, "u:ok");
    assert.equal(s.name, "X");
    assert.equal(s.note.shape, presetDef("pixel").note.shape);
    assert.equal(s.note.aspect, 1.2);
    assert.equal(s.note.opacity, 0.2);
    assert.deepEqual(s.note.images, ["img-abc", null, null, null]);
    assert.deepEqual(s.colors.lanes, ["#ffffff", presetDef("pixel").colors.lanes[1], presetDef("pixel").colors.lanes[2], "#123456"]);
    assert.equal(s.sound.hit, presetDef("pixel").sound.hit);
    assert.equal(s.sound.lanes[0], "asset:snd-a1");
    assert.equal(s.sound.lanes[1], presetDef("pixel").sound.lanes[1]);
    assert.equal(s.sound.milestoneEvery, 100);
    assert.equal(s.sound.pitch, 2);
    assert.deepEqual(sanitizeSkin("garbage").note, presetDef("custom").note);
    assert.deepEqual(skinAssets(s).sort(), ["img-abc", "snd-a1"]);
  });
  it("a component resets to its preset's", () => {
    assert.deepEqual(presetComponent("retro", "colors"), presetDef("retro").colors);
  });
});

describe("skin library", () => {
  it("copies presets into your skins; presets can't be overwritten", () => {
    mem.clear();
    const d = store.duplicateSkin("p:neon", undefined, 1000);
    assert.match(d.id, /^u:/);
    assert.equal(d.name, "My Neon");
    assert.equal(d.preset, "neon");
    assert.throws(() => store.putSkin(presetDef("neon")));
    const e = store.duplicateSkin("p:neon", undefined, 1001);
    assert.equal(e.name, "My Neon 2", "names stay unique");
    assert.equal(store.listSkins().length, 2);
  });
  it("saves edits, renames, favourites, deletes, and survives corrupted storage", () => {
    mem.clear();
    const d = store.duplicateSkin("p:circles", "Mine", 5);
    store.putSkin({ ...d, note: { ...d.note, glow: 0.25 } }, 10);
    assert.equal(store.getSkinDef(d.id)!.note.glow, 0.25);
    assert.equal(store.getSkinDef(d.id)!.updated, 10);
    store.renameSkin(d.id, "Renamed");
    assert.equal(store.getSkinDef(d.id)!.name, "Renamed");
    assert.throws(() => store.renameSkin(d.id, "   "));
    store.toggleFavourite(d.id);
    assert.equal(store.getSkinDef(d.id)!.fav, true);
    const snap = store.skinsSnapshot();
    store.deleteSkin(d.id);
    assert.equal(store.getSkinDef(d.id), null);
    store.restoreSkins(snap);
    assert.equal(store.getSkinDef(d.id)!.name, "Renamed", "undo restores a deleted skin");
    mem.set("spotify-mania:skins", "{not json");
    store.restoreSkins("[]");
    mem.set("spotify-mania:skins", "{not json");
    assert.ok(Array.isArray(store.listSkins()));
  });
  it("exports and imports skins with assets remapped; rejects other files", () => {
    mem.clear();
    const d = store.duplicateSkin("p:pixel", "Export me");
    const withAssets = store.putSkin({ ...d, note: { ...d.note, images: ["img-old1", null, null, null] }, sound: { ...d.sound, hit: "asset:snd-old2", miss: "asset:snd-gone" } });
    const json = store.skinFileJson(withAssets, { "img-old1": "data:image/png;base64,AAAA", "snd-old2": "data:audio/wav;base64,AAAA" });
    const { skin, assets } = store.parseSkinFile(json);
    assert.equal(Object.keys(assets).length, 2);
    const added = store.addImportedSkin(skin, new Map([["img-old1", "img-new1"], ["snd-old2", "snd-new2"]]));
    assert.notEqual(added.id, withAssets.id);
    assert.equal(added.name, "Export me 2");
    assert.equal(added.note.images[0], "img-new1");
    assert.equal(added.sound.hit, "asset:snd-new2");
    assert.equal(added.sound.miss, "none", "a missing asset falls back to silence");
    assert.throws(() => store.parseSkinFile("{}"), /isn't a spotify!mania skin/);
    assert.throws(() => store.parseSkinFile("nope"), /not JSON/);
  });
  it("the noteSkin setting accepts presets and your skins", () => {
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, noteSkin: "u:abc123" }).noteSkin, "u:abc123");
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, noteSkin: "p:neon" }).noteSkin, "p:neon");
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, noteSkin: "x:<script>" }).noteSkin, DEFAULT_SETTINGS.noteSkin);
    assert.equal(store.getSkinDef("u:does-not-exist"), null, "a deleted skin falls back to the default in game");
  });
});

describe("assets and sounds", () => {
  it("validates imported files by type and size", () => {
    assert.equal(validateAsset("image", "image/png", 1000), null);
    assert.match(validateAsset("image", "image/svg+xml", 1000)!, /PNG/);
    assert.match(validateAsset("image", "image/png", 3 * 1024 * 1024)!, /2 MB/);
    assert.equal(validateAsset("sound", "audio/wav", 2000), null);
    assert.match(validateAsset("sound", "audio/wav", 2 * 1024 * 1024)!, /1 MB/);
    assert.match(validateAsset("sound", "video/mp4", 100)!, /WAV/);
  });
  it("synthesises every built-in sound: short, audible, in range, deterministic", () => {
    for (const s of BUILTIN_SOUNDS) {
      const a = synthSound(s, 44100);
      assert.ok(a.length > 400 && a.length < 44100, s);
      let peak = 0;
      for (const v of a) peak = Math.max(peak, Math.abs(v));
      assert.ok(peak > 0.1 && peak <= 1, `${s} peak ${peak}`);
      assert.equal(Math.abs(a[0]!), 0, `${s} starts silent (no click)`);
      assert.deepEqual(synthSound(s, 44100).slice(0, 50), a.slice(0, 50));
    }
  });
});

describe("drawing", () => {
  it("draws notes, receptors, hits, misses and caps for every shape and fill", () => {
    const fills = ["solid", "gradient", "hollow", "glass", "split"] as const;
    for (const shape of SHAPES.map((s) => s.id)) {
      for (const fill of fills) {
        const base = presetDef("custom");
        const sk = buildSkin({ ...base, note: { ...base.note, shape, fill, outline: 2, shadow: 0.5 } });
        const { g, counts } = fakeCtx();
        for (let lane = 0; lane < 4; lane++) {
          const n = { lane, cx: 40, cy: 20, w: 60, h: 20, color: "#ff8800" };
          sk.note(g, n);
          sk.receptor(g, n, false);
          sk.receptor(g, n, true);
          sk.hit(g, n, 0.3, "#ffffff", lane === 1);
          sk.miss(g, n, 0.5);
          sk.holdCap(g, 40, 10, 20, "#ff8800");
        }
        assert.ok(counts.fill + counts.stroke > 8, `${shape}/${fill} draws`);
      }
    }
  });
  it("draws an imported image instead of the shape, and falls back when it's missing", () => {
    const base = presetDef("custom");
    const def = { ...base, note: { ...base.note, images: ["img-x", null, null, null] as [string | null, null, null, null] } };
    const img = { naturalWidth: 32, naturalHeight: 16 } as unknown as HTMLImageElement;
    const { g, counts } = fakeCtx();
    buildSkin(def, (id) => (id === "img-x" ? img : null)).note(g, { lane: 0, cx: 0, cy: 0, w: 60, h: 20, color: "#ff8800" });
    assert.equal(counts.drawImage, 1);
    const f = fakeCtx();
    buildSkin(def, () => null).note(f.g, { lane: 0, cx: 0, cy: 0, w: 60, h: 20, color: "#ff8800" });
    assert.equal(f.counts.drawImage, 0);
    assert.ok(f.counts.fill > 0, "missing image: the shape is drawn");
  });
  it("skin values reach the renderer's skin contract", () => {
    const d = presetDef("futuristic");
    const sk = buildSkin(d);
    assert.equal(sk.hitMs, d.hit.durationMs);
    assert.equal(sk.particles, d.hit.particles);
    assert.equal(sk.hold.rails, d.hold.rails);
    assert.equal(shade("#808080", 1), "#ffffff");
    assert.equal(shade("#808080", -1), "#000000");
  });
});
