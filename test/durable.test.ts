// Durable settings backup and playlist header details.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { restorePlan, snapshotOf } from "../src/platform/durable.ts";
import { detailsFrom, fmtSaves, fmtTotal, plainDescription } from "../src/integration/spicetify/playlist-meta.ts";

const storage = (o: Record<string, string>) => {
  const keys = Object.keys(o);
  return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => o[k] ?? null };
};

describe("durable backup", () => {
  it("copies our keys, not caches or other apps' keys", () => {
    const snap = snapshotOf(storage({ "spotify-mania:settings": "{}", "spotify-mania:look": "L", "spotify-mania:lyrics-cache-v2": "big", "spotify-mania:track-summaries": "x", "other:thing": "1" }));
    assert.deepEqual(Object.keys(snap).sort(), ["spotify-mania:look", "spotify-mania:settings"]);
  });
  it("restores only after a wipe, never over existing keys", () => {
    const backup = { "spotify-mania:settings": "S", "spotify-mania:look": "L", "spotify-mania:skins": "K" };
    assert.deepEqual(restorePlan({}, backup), backup, "everything was wiped");
    assert.deepEqual(restorePlan({ "spotify-mania:settings": "new" }, backup), {}, "settings exist: nothing to do");
    assert.deepEqual(restorePlan({ "spotify-mania:look": "mine" }, backup), { "spotify-mania:settings": "S", "spotify-mania:skins": "K" });
    assert.deepEqual(restorePlan({}, null), {});
    assert.deepEqual(restorePlan({}, { "spotify-mania:look": "L" }), {}, "a backup without settings isn't trusted");
  });
});

describe("playlist details", () => {
  it("reads Spotify's metadata and strips HTML from the description", () => {
    const d = detailsFrom({ name: "x", description: 'Best of <a href="spotify:artist:1">Air</a> &amp; friends', owner: { displayName: "Air", uri: "spotify:user:air", images: [{ url: "https://i/1.jpg" }] }, totalLength: 846, totalLikes: 1234, duration: { milliseconds: 183600000 }, isPublished: true, isOwnedBySelf: true });
    assert.equal(d.description, "Best of Air & friends");
    assert.deepEqual(d.owner, { name: "Air", uri: "spotify:user:air", imageUrl: "https://i/1.jpg" });
    assert.equal(d.followers, 1234);
    assert.equal(d.totalLength, 846);
    assert.equal(d.durationMs, 183600000);
    assert.equal(d.isPublic, true);
    const empty = detailsFrom(null);
    assert.equal(empty.owner, null);
    assert.equal(empty.followers, null);
    assert.equal(plainDescription("It&#39;s &lt;fine&gt;"), "It's <fine>");
  });
  it("formats lengths and saves like Spotify", () => {
    assert.equal(fmtTotal(183600000), "about 51 hr");
    assert.equal(fmtTotal(2 * 3600000 + 14 * 60000), "2 hr 14 min");
    assert.equal(fmtTotal(37 * 60000 + 12000), "37 min 12 sec");
    assert.equal(fmtSaves(1), "1 save");
    assert.equal(fmtSaves(12345), "12,345 saves");
  });
});
