import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  SETTINGS_VERSION,
  duplicateLanes,
  loadSettings,
  migrateStored,
  resetSettings,
  sanitizeSettings,
  saveSettings,
  type KeyValueStore,
} from "../src/settings/settings.ts";
import { tapStats } from "../src/ui/calibration-screen.ts";
import { laneColors, playfieldConfig } from "../src/ui/appearance.ts";
import { migrateFromSettings, setLook, themeLook } from "../src/customize/look.ts";
import { Game } from "../src/core/gameplay/game.ts";
import type { Chart } from "../src/core/chart/chart.ts";

class MemStore implements KeyValueStore {
  map = new Map<string, string>();
  get(k: string) {
    return this.map.get(k) ?? null;
  }
  set(k: string, v: string) {
    this.map.set(k, v);
  }
  remove(k: string) {
    this.map.delete(k);
  }
}

describe("settings: validation", () => {
  it("clamps, rejects bad enums/colours/bindings and keeps good values", () => {
    const s = sanitizeSettings({
      scrollSpeed: 50,
      audioOffsetMs: -9999,
      visualOffsetMs: 12.6,
      countdownMs: "3s",
      theme: "neon",
      accent: "red",
      laneStyle: "rainbow",
      holdStyle: "striped",
      glow: -1,
      showCombo: "yes",
      bindings: ["KeyA", "KeyA", "KeyK", "KeyL"],
    });
    assert.equal(s.scrollSpeed, 3);
    assert.equal(s.audioOffsetMs, -300);
    assert.equal(s.visualOffsetMs, 13);
    assert.equal(s.countdownMs, DEFAULT_SETTINGS.countdownMs);
    assert.equal(s.theme, "marquee");
    assert.equal(s.accent, "");
    assert.equal(s.laneStyle, "rainbow");
    assert.equal(s.holdStyle, "striped");
    assert.equal(s.glow, 0);
    assert.equal(s.showCombo, true);
    assert.deepEqual(s.bindings, ["KeyD", "KeyF", "KeyJ", "KeyK"]);
    assert.equal(sanitizeSettings({ accent: "#ABCDEF" }).accent, "#abcdef");
  });

  it("reports duplicate key bindings", () => {
    assert.deepEqual(duplicateLanes(["KeyD", "KeyF", "KeyD", "KeyK"]), [0, 2]);
    assert.deepEqual(duplicateLanes(["KeyD", "KeyF", "KeyJ", "KeyK"]), []);
  });
});

describe("settings: persistence and migration", () => {
  it("round-trips through storage with a version envelope", () => {
    const store = new MemStore();
    const s = sanitizeSettings({ scrollSpeed: 2.2, theme: "midnight", audioOffsetMs: 35, bindings: ["KeyS", "KeyD", "KeyK", "KeyL"] });
    saveSettings(s, store);
    const raw = JSON.parse(store.get(SETTINGS_KEY)!);
    assert.equal(raw.version, SETTINGS_VERSION);
    assert.deepEqual(loadSettings(store), s);
  });

  it("migrates the v1 key and removes it", () => {
    const store = new MemStore();
    store.set("spotify-mania:settings:v1", JSON.stringify({ scrollSpeed: 2, effects: "reduced", bindings: ["KeyA", "KeyS", "KeyK", "KeyL"] }));
    const s = loadSettings(store);
    assert.equal(s.scrollSpeed, 2);
    assert.equal(s.effects, "reduced");
    assert.deepEqual(s.bindings, ["KeyA", "KeyS", "KeyK", "KeyL"]);
    assert.equal(s.audioOffsetMs, 0); // new in v2 → default
    assert.equal(store.get("spotify-mania:settings:v1"), null);
    assert.equal(JSON.parse(store.get(SETTINGS_KEY)!).version, SETTINGS_VERSION);
  });

  it("survives corrupt and future data", () => {
    const store = new MemStore();
    store.set(SETTINGS_KEY, "{not json");
    assert.deepEqual(loadSettings(store), sanitizeSettings(null));
    const future = migrateStored({ version: 99, settings: { scrollSpeed: 1.7, somethingNew: true } });
    assert.equal(future.scrollSpeed, 1.7);
  });

  it("resets one category without touching others", () => {
    const s = sanitizeSettings({ scrollSpeed: 2.5, audioOffsetMs: 40, visualOffsetMs: -20, theme: "contrast" });
    const t = resetSettings(s, "timing");
    assert.equal(t.audioOffsetMs, 0);
    assert.equal(t.visualOffsetMs, 0);
    assert.equal(t.scrollSpeed, 2.5);
    assert.equal(t.theme, "contrast");
    assert.deepEqual(resetSettings(s), sanitizeSettings(null));
  });
});

describe("calibration", () => {
  it("computes mean and spread, ignoring warm-up and stray taps", () => {
    const targets = Array.from({ length: 20 }, (_, i) => 1000 + i * 500);
    const taps = targets.map((t, i) => t + (i < 4 ? 200 : 30 + (i % 3) - 1));
    taps.splice(10, 0, targets[9]! + 240); // a stray double tap
    const st = tapStats(taps, targets)!;
    assert.ok(Math.abs(st.mean - 30) < 3, `mean ${st.mean}`);
    assert.ok(st.sd < 5);
    assert.equal(tapStats([1, 2, 3], targets), null);
  });

  it("audio offset shifts judging: a press late by the offset is on time", () => {
    const chart: Chart = { format: "spotify-mania-chart", version: 2, id: "t", meta: { trackId: null, title: "t", artist: "a", durationMs: 5000, difficulty: "x", source: "builtin" }, timing: { offsetMs: 0, bpm: [] }, notes: [{ t: 1000, lane: 0 }] };
    let delta = NaN;
    const g = new Game(chart, { countdownMs: 0, audioOffsetMs: 50, onJudgement: (_l, _j, _p, d) => (delta = d) });
    g.start(0);
    g.tick(0);
    g.input(0, true, 1050, 1050); // clock 1050 = heard 1000
    assert.equal(delta, 0);
  });
});

describe("appearance", () => {
  it("maps a migrated look (theme, accent, lane style) and settings into renderer config", () => {
    setLook(migrateFromSettings({ theme: "midnight", laneStyle: "accent", accent: "#7dffb2" }), false);
    const s = sanitizeSettings({ noteScale: 1.4, holdStyle: "outline", showCombo: false, bindings: ["KeyA", "KeyS", "KeyK", "KeyL"] });
    const cfg = playfieldConfig(s);
    assert.deepEqual(cfg.laneColors, ["#7dffb2", "#9d7bff", "#9d7bff", "#7dffb2"]);
    assert.equal(cfg.accent, "#7dffb2");
    assert.equal(cfg.noteScale, 1.4);
    assert.equal(cfg.holdStyle, "outline");
    assert.equal(cfg.showCombo, false);
    assert.deepEqual(cfg.keyLabels, ["A", "S", "K", "L"]);
    setLook(migrateFromSettings({ laneStyle: "rainbow" }), false);
    assert.equal(new Set(laneColors()).size, 4);
    setLook(themeLook("marquee"), false);
  });
});
