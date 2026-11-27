import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { itemsOf, normalizePlaylists, normalizeTrack } from "../src/integration/spicetify/library.ts";

describe("library normalisers", () => {
  it("normalises track shapes and rejects non-tracks", () => {
    const t = normalizeTrack({
      uri: "spotify:track:abc",
      name: "Song",
      artists: [{ name: "A" }, { name: "B" }],
      album: { name: "Al", images: [{ url: "spotify:image:ab12" }] },
      duration: { milliseconds: 1234 },
    });
    assert.deepEqual(t, { uri: "spotify:track:abc", title: "Song", artists: "A, B", album: "Al", artUrl: "https://i.scdn.co/image/ab12", durationMs: 1234 });
    assert.equal(normalizeTrack({ uri: "spotify:episode:x", name: "Pod" }), null);
    assert.equal(normalizeTrack(null), null);
    assert.equal(normalizeTrack({ track: { uri: "spotify:track:z", duration_ms: 5 } })?.durationMs, 5);
  });

  it("finds item arrays and flattens playlist folders", () => {
    assert.equal(itemsOf({ items: [1, 2] }).length, 2);
    assert.equal(itemsOf({ tracks: { items: [1] } }).length, 1);
    assert.deepEqual(itemsOf("nope"), []);
    const lists = normalizePlaylists({
      items: [
        { type: "playlist", uri: "spotify:playlist:1", name: "One" },
        { type: "folder", name: "F", items: [{ type: "playlist", uri: "spotify:playlist:2", name: "Two" }] },
        { type: "something", uri: "spotify:album:3" },
      ],
    });
    assert.deepEqual(lists.map((l) => l.name), ["One", "Two"]);
  });
});
