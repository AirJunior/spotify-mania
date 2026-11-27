// Updating existing presets: overwrite in place, detect changes, track the preset in use.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("preset updates", () => {
  it("overwrites a custom preset in place, refuses built-ins, and tracks changes", async () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    const P = await import("../src/customize/presets.ts");
    const { DEFAULT_SETTINGS } = await import("../src/settings/settings.ts");
    const { themeLook } = await import("../src/customize/look.ts");
    const look = themeLook("arcade");
    const saved = P.savePreset({ name: "Mine", kind: "combined", category: "Custom", favourite: true, look, gameplay: P.pickGameplay(DEFAULT_SETTINGS) });
    P.setActivePreset(saved.id);
    assert.equal(P.activePreset()?.id, saved.id);
    assert.equal(P.presetModified(saved, look, DEFAULT_SETTINGS), false);

    // Change the setup: the preset in use now reads as modified.
    const changed = { ...DEFAULT_SETTINGS, laneWidth: DEFAULT_SETTINGS.laneWidth + 10 };
    assert.equal(P.presetModified(saved, look, changed), true);

    // Update in place: same id, name, favourite; new contents; no duplicate created.
    const before = P.listPresets().length;
    const up = P.updatePreset(saved.id, look, changed);
    assert.equal(up.id, saved.id);
    assert.equal(up.name, "Mine");
    assert.equal(up.favourite, true);
    assert.equal(up.gameplay?.laneWidth, changed.laneWidth);
    assert.equal(P.listPresets().length, before);
    assert.equal(P.presetModified(P.activePreset()!, look, changed), false);

    // Built-ins can't be overwritten.
    const builtin = P.listPresets().find((p) => p.builtIn)!;
    assert.throws(() => P.updatePreset(builtin.id, look, changed), /Built-in/);

    // Deleting the preset in use clears it.
    P.deletePreset(saved.id);
    assert.equal(P.activePreset(), null);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});
