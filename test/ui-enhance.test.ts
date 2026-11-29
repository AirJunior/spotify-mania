// Interface enhancements: list selection, drag reorder maths, queue/playlist actions
// against a fake Spicetify.Platform, and the Interface settings defaults.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { clickSelect, emptySelection, moveItem, reorderIndex } = await import("../src/ui/selection.ts");
const q = await import("../src/integration/spicetify/queue.ts");
const { DEFAULT_SETTINGS, sanitizeSettings } = await import("../src/settings/settings.ts");

const sel = (s: { selected: Set<number> }) => [...s.selected].sort((a, b) => a - b);

describe("selection", () => {
  it("click selects one, Ctrl toggles, Shift selects the range from the anchor", () => {
    let s = clickSelect(emptySelection(), 2, { ctrl: false, shift: false });
    assert.deepEqual(sel(s), [2]);
    s = clickSelect(s, 5, { ctrl: true, shift: false });
    assert.deepEqual(sel(s), [2, 5]);
    s = clickSelect(s, 2, { ctrl: true, shift: false });
    assert.deepEqual(sel(s), [5]);
    s = clickSelect(s, 3, { ctrl: false, shift: true });
    assert.deepEqual(sel(s), [2, 3]);
    s = clickSelect(s, 0, { ctrl: true, shift: true });
    assert.deepEqual(sel(s), [0, 1, 2, 3]);
  });
  it("with multi-select off, modifier clicks select one song", () => {
    const s = clickSelect(clickSelect(emptySelection(), 1, { ctrl: false, shift: false }, false), 4, { ctrl: false, shift: true }, false);
    assert.deepEqual(sel(s), [4]);
  });
  it("drops land before/after the target row", () => {
    const l = ["a", "b", "c", "d"];
    assert.deepEqual(moveItem(l, 0, 2, true), ["b", "c", "a", "d"]);
    assert.deepEqual(moveItem(l, 0, 2, false), ["b", "a", "c", "d"]);
    assert.deepEqual(moveItem(l, 3, 0, false), ["d", "a", "b", "c"]);
    assert.deepEqual(moveItem(l, 1, 1, true), l);
    assert.equal(reorderIndex(2, 0, false), 0);
    assert.deepEqual(l, ["a", "b", "c", "d"]);
  });
});

describe("queue and playlist actions", () => {
  const calls: [string, unknown[]][] = [];
  const rec = (name: string, ret?: unknown) => (...a: unknown[]) => (calls.push([name, a]), ret);
  const queued = [{ uri: "spotify:track:q1", uid: "u1" }, { uri: "spotify:track:q2", uid: "u2" }];
  const install = (player: Record<string, unknown>, playlist: Record<string, unknown> = {}) =>
    ((globalThis as { Spicetify?: unknown }).Spicetify = { Platform: { PlayerAPI: player, PlaylistAPI: playlist } });

  it("play next inserts before the first queued song; falls back to add", async () => {
    calls.length = 0;
    install({ getQueue: () => ({ queued, nextUp: [] }), insertIntoQueue: rec("insert"), addToQueue: rec("add") });
    await q.playNext(["spotify:track:x"]);
    assert.deepEqual(calls[0], ["insert", [[{ uri: "spotify:track:x" }], { before: queued[0] }]]);
    install({ addToQueue: rec("add") });
    await q.playNext(["spotify:track:y"]);
    assert.equal(calls[1]![0], "add");
    install({});
    await assert.rejects(q.playNext(["spotify:track:z"]));
  });
  it("lists queued songs and moves them with Spotify's own items", async () => {
    calls.length = 0;
    install({ getQueue: () => ({ queued: [...queued, { nope: 1 }] }), reorderQueue: rec("reorder") });
    const items = q.queuedItems();
    assert.deepEqual(items.map((i) => i.uid), ["u1", "u2"]);
    assert.equal(q.queueCaps().reorder, true);
    await q.moveInQueue(items[0]!, { after: items[1]! });
    assert.deepEqual(calls[0], ["reorder", [[queued[0]], { after: queued[1] }]]);
  });
  it("adds to playlists in chunks of 100 at the end and validates renames", async () => {
    calls.length = 0;
    install({}, { add: rec("add"), updateDetails: rec("rename") });
    await q.addToPlaylist("spotify:playlist:p", Array.from({ length: 230 }, (_, i) => `spotify:track:${i}`));
    assert.deepEqual(calls.map((c) => (c[1][1] as string[]).length), [100, 100, 30]);
    assert.deepEqual(calls[0]![1][2], { after: "end" });
    await assert.rejects(q.renamePlaylist("spotify:playlist:p", "  "));
    await q.renamePlaylist("spotify:playlist:p", " New ");
    assert.deepEqual(calls[3], ["rename", ["spotify:playlist:p", { name: "New" }]]);
  });
  it("reads edit permission, null when Spotify doesn't say", async () => {
    install({}, { getMetadata: async (u: string) => (u.endsWith("mine") ? { permissions: { canEditItems: true } } : u.endsWith("theirs") ? { isOwnedBySelf: false } : {}) });
    assert.equal(await q.canEditPlaylist("spotify:playlist:mine"), true);
    assert.equal(await q.canEditPlaylist("spotify:playlist:theirs"), false);
    assert.equal(await q.canEditPlaylist("spotify:playlist:unknown"), null);
  });
});

describe("interface settings", () => {
  it("defaults are on (compact off, double-click plays Mania) and bad values are repaired", () => {
    const d = { ...DEFAULT_SETTINGS };
    assert.equal(d.uiMenus && d.uiHoverActions && d.uiMultiSelect && d.uiDragDrop, true);
    assert.equal(d.uiCompactRows, false);
    assert.equal(d.uiDoubleClick, "mania");
    const s = sanitizeSettings({ ...d, uiDoubleClick: "bogus" as never, uiMenus: "yes" as never });
    assert.equal(s.uiDoubleClick, "mania");
    assert.equal(s.uiMenus, true);
  });
});
