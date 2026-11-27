import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { contrast, parseColor, toHex } from "../src/customize/color.ts";
import { DEFAULT_LOOK, layerFor, lookCss, migrateFromSettings, resolvedHex, sanitizeLook, themeLook, type Look } from "../src/customize/look.ts";
import { exportPalette, exportPreset, importPalette, importPreset, sanitizeGameplay } from "../src/customize/presets.ts";

describe("colour parsing", () => {
  it("accepts HEX, RGB and HSL forms and rejects junk", () => {
    assert.equal(toHex(parseColor("#fa0")!), "#ffaa00");
    assert.equal(toHex(parseColor("#ffb43d80")!), "#ffb43d80");
    assert.equal(toHex(parseColor("rgb(255, 180, 61)")!), "#ffb43d");
    assert.equal(toHex(parseColor("rgba(255,180,61,0.5)")!), "#ffb43d80");
    assert.equal(toHex(parseColor("hsl(0 100% 50%)")!), "#ff0000");
    assert.equal(toHex(parseColor("hsla(120, 100%, 25%, 1)")!), "#008000");
    for (const bad of ["", "red", "#12", "rgb(1,2)", "url(x)", "#gggggg", "expression(alert(1))"]) assert.equal(parseColor(bad), null, bad);
  });
  it("computes WCAG contrast", () => {
    assert.equal(Math.round(contrast(parseColor("#ffffff")!, parseColor("#000000")!)), 21);
    assert.equal(contrast(parseColor("#777777")!, parseColor("#777777")!), 1);
  });
});

describe("look model", () => {
  it("resolves linked tokens, follows the accent unless unlinked, and survives link cycles", () => {
    const look = themeLook("marquee");
    look.global.tokens.accent = "#00ff00";
    const h = resolvedHex(look, "global");
    assert.equal(h.lane1, "#00ff00"); // lane 1 is linked to the accent
    assert.equal(h.selected.slice(0, 7), "#00ff00"); // selected = accent at low alpha
    assert.notEqual(h.selected, "#00ff00");
    look.global.tokens.lane1 = "#123456"; // unlinked
    assert.equal(resolvedHex(look, "global").lane1, "#123456");
    const cyc = sanitizeLook({ global: { tokens: { accent: { link: "accent2" }, accent2: { link: "accent" } } } });
    assert.match(resolvedHex(cyc, "global").accent, /^#[0-9a-f]{6,8}$/);
  });

  it("screens inherit the global layer until they override, and only overridden properties differ", () => {
    const look = themeLook("marquee");
    assert.equal(layerFor(look, "gameplay").overridden, false);
    look.screens.gameplay = { inherit: false, tokens: { accent: "#0000ff" }, type: {}, bg: {} };
    assert.equal(resolvedHex(look, "gameplay").accent, "#0000ff");
    assert.equal(resolvedHex(look, "gameplay").lane1, "#0000ff"); // links re-resolve inside the screen
    assert.equal(resolvedHex(look, "gameplay").bg, resolvedHex(look, "global").bg);
    assert.equal(resolvedHex(look, "menus").accent, resolvedHex(look, "global").accent);
    look.screens.gameplay.inherit = true;
    assert.equal(resolvedHex(look, "gameplay").accent, resolvedHex(look, "global").accent);
    assert.match(lookCss({ ...look, screens: { gameplay: { inherit: false, tokens: { accent: "#0000ff" }, type: {}, bg: {} } } }), /\.smania-game[^{]*\{[^}]*--sm-accent:#0000ff/);
  });

  it("sanitises hostile or broken looks into safe values", () => {
    const l = sanitizeLook({
      global: { tokens: { bg: "red;} body{display:none", accent: "#ffb43d" }, type: { ui: "Comic Sans\"; } * { color: red", tracking: 99 }, bg: { kind: "video", imageId: "../../etc", blur: -5 } },
      ui: { radius: 1e9, motion: "wild" },
      screens: { gameplay: { inherit: "no", tokens: { accent: { link: "nope" } } }, evil: {} },
    });
    assert.equal(l.global.tokens.bg, DEFAULT_LOOK.global.tokens.bg);
    assert.equal(l.global.type.ui, "Rubik");
    assert.equal(l.global.type.tracking, 0.2);
    assert.equal(l.global.bg.kind, "theme");
    assert.equal(l.global.bg.imageId, null);
    assert.equal(l.global.bg.blur, 0);
    assert.equal(l.ui.radius, 2.5);
    assert.equal(l.ui.motion, "full");
    assert.equal(l.screens.gameplay?.inherit, true);
    assert.equal(l.screens.gameplay?.tokens.accent, undefined);
    assert.ok(!("evil" in l.screens));
    assert.ok(!lookCss(l).includes("display:none"));
    assert.deepEqual(sanitizeLook(null), sanitizeLook(undefined));
  });

  it("migrates the old theme, accent and lane-style settings", () => {
    const m = migrateFromSettings({ theme: "midnight", accent: "#7dffb2", laneStyle: "theme" });
    const h = resolvedHex(m, "global");
    assert.equal(h.accent, "#7dffb2");
    assert.equal(h.bg, "#0a0f1a");
    assert.equal(h.lane1, "#5ee0ff"); // "theme" lanes kept the theme's own colour
  });
});

describe("presets and sharing", () => {
  const look: Look = themeLook("sunset");
  it("round-trips a combined preset and strips local images", () => {
    look.global.bg = { ...look.global.bg, kind: "image", imageId: "img-abc" };
    const text = exportPreset({ id: "p-x", name: "Mine", kind: "combined", category: "Showy", favourite: false, builtIn: false, look, gameplay: { noteSkin: "neon", laneGap: 8 }, updatedAt: 1 });
    const { preset } = importPreset(text);
    assert.equal(preset.name, "Mine");
    assert.equal(preset.look?.global.tokens.accent, look.global.tokens.accent);
    assert.equal(preset.look?.global.bg.imageId, null);
    assert.equal(preset.gameplay?.noteSkin, "neon");
    assert.equal(preset.gameplay?.laneGap, 8);
  });
  it("rejects foreign, oversized, malformed and future-version files", () => {
    assert.throws(() => importPreset("{"), /valid JSON/);
    assert.throws(() => importPreset(JSON.stringify({ format: "other" })), /isn't a spotify!mania preset/);
    assert.throws(() => importPreset(JSON.stringify({ format: "spotify-mania-preset", version: 9 })), /Unsupported/);
    assert.throws(() => importPreset("x".repeat(300_000)), /too large/);
    assert.throws(() => importPreset(JSON.stringify({ format: "spotify-mania-preset", version: 1, preset: { kind: "virus" } })), /missing/);
  });
  it("cleans gameplay values and ignores keys it doesn't know", () => {
    const g = sanitizeGameplay({ noteSkin: "<img>", laneGap: 999, bindings: ["KeyQ"], audioOffsetMs: 200 });
    assert.equal(g.noteSkin, "bars");
    assert.equal(g.laneGap, 24);
    assert.ok(!("bindings" in g) && !("audioOffsetMs" in g));
  });
  it("palette files: valid colours in, junk out", () => {
    const t = importPalette(exportPalette(look.global.tokens));
    assert.equal(t.accent, look.global.tokens.accent);
    assert.throws(() => importPalette(JSON.stringify({ format: "spotify-mania-palette", version: 1, tokens: { accent: "nope" } })), /no usable/);
  });
});
