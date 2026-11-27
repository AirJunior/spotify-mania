import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collect, toTrack } from "../src/integration/spicetify/catalog.ts";
import { decodeRoute, encodeRoute, nativeToRoute } from "../src/shell/router.ts";
import { cleanTitle, fetchLyrics, lineAt, parseLrc } from "../src/integration/lyrics.ts";

describe("catalog entity walker", () => {
  it("collects tracks/albums/artists/playlists from a GraphQL-style search response", () => {
    const res = {
      searchV2: {
        tracksV2: {
          items: [
            { item: { data: { uri: "spotify:track:1", name: "Song", artists: { items: [{ uri: "spotify:artist:a", profile: { name: "Band" } }] }, albumOfTrack: { uri: "spotify:album:x", name: "Album", coverArt: { sources: [{ url: "https://i.scdn.co/image/s", width: 64 }, { url: "https://i.scdn.co/image/l", width: 640 }] } }, duration: { totalMilliseconds: 201000 }, playability: { playable: true } } } },
            { item: { data: { uri: "spotify:track:2", name: "Blocked", playability: { playable: false } } } },
          ],
        },
        albumsV2: { items: [{ data: { uri: "spotify:album:x", name: "Album", artists: { items: [{ profile: { name: "Band" } }] }, date: { year: 2020 } } }] },
        artists: { items: [{ data: { uri: "spotify:artist:a", profile: { name: "Band" } } }] },
      },
    };
    const { tracks, entities } = collect(res);
    assert.equal(tracks.length, 2);
    assert.deepEqual(
      { ...tracks[0]! },
      { uri: "spotify:track:1", title: "Song", artists: "Band", artistUris: ["spotify:artist:a"], album: "Album", albumUri: "spotify:album:x", artUrl: "https://i.scdn.co/image/l", durationMs: 201000, playable: true },
    );
    assert.equal(tracks[1]!.playable, false);
    // The album inside the track was seen first (as albumOfTrack) → still collected once.
    assert.deepEqual(entities.map((e) => e.kind).sort(), ["album", "artist"]);
    assert.equal(entities.find((e) => e.kind === "album")!.sub, "Band · 2020");
  });

  it("reads Web API shaped tracks", () => {
    const t = toTrack({ uri: "spotify:track:9", name: "X", artists: [{ name: "A", uri: "spotify:artist:1" }], album: { name: "Al", uri: "spotify:album:2", images: [{ url: "https://i.scdn.co/image/z" }] }, duration_ms: 1000 })!;
    assert.equal(t.artists, "A");
    assert.equal(t.albumUri, "spotify:album:2");
    assert.equal(t.artUrl, "https://i.scdn.co/image/z");
    assert.equal(t.durationMs, 1000);
  });
});

describe("shell routing", () => {
  it("round-trips routes through the URL", () => {
    for (const r of [{ v: "home" }, { v: "search", q: "daft punk" }, { v: "album", uri: "spotify:album:abc" }, { v: "queue" }] as const) {
      assert.deepEqual(decodeRoute(encodeRoute(r).split("?")[1]!), r);
    }
    assert.deepEqual(decodeRoute("?v=album&uri=spotify:artist:x"), { v: "home" }, "mismatched uri rejected");
    assert.deepEqual(decodeRoute("?v=nonsense"), { v: "home" });
  });

  it("maps native Spotify pages into the shell, leaving Spotify settings native", () => {
    assert.deepEqual(nativeToRoute("/album/123"), { v: "album", uri: "spotify:album:123" });
    assert.deepEqual(nativeToRoute("/artist/9"), { v: "artist", uri: "spotify:artist:9" });
    assert.deepEqual(nativeToRoute("/collection/tracks"), { v: "liked" });
    assert.deepEqual(nativeToRoute("/search/hello%20world"), { v: "search", q: "hello world" });
    assert.deepEqual(nativeToRoute("/"), { v: "home" });
    assert.equal(nativeToRoute("/preferences"), null);
  });
});

describe("lyrics", () => {
  it("parses LRC (multiple stamps, fractions) and finds the active line", () => {
    const lines = parseLrc("[ar:x]\n[00:01.50]First\n[00:03.2][00:10.00]Chorus\n[00:05.123]Third\nno stamp");
    assert.deepEqual(lines.map((l) => l.t), [1500, 3200, 5123, 10000]);
    assert.equal(lines[1]!.text, "Chorus");
    assert.equal(lineAt(lines, 0), -1);
    assert.equal(lineAt(lines, 3300), 1);
    assert.equal(lineAt(lines, 99999), 3);
  });

  it("cleans titles for searching", () => {
    assert.equal(cleanTitle("Song - Remastered 2011"), "Song");
    assert.equal(cleanTitle("Song (feat. Someone)"), "Song");
  });

  it("uses exact lookup, falls back to search by closest duration, and fails soft", async () => {
    const calls: string[] = [];
    const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
    const notFound = { ok: false, json: async () => ({}) } as Response;
    const fake = (async (url: string) => {
      calls.push(url);
      if (url.includes("/get?")) return notFound;
      return ok([
        { duration: 300, syncedLyrics: "[00:01.00]wrong" },
        { duration: 201, plainLyrics: "plain only" },
        { duration: 202, syncedLyrics: "[00:02.00]right" },
      ]);
    }) as unknown as typeof fetch;
    const l = await fetchLyrics({ title: "Song - Live", artist: "Band, Guest", album: "Al", durationMs: 201000 }, fake);
    assert.equal(l?.synced?.[0]?.text, "right");
    assert.ok(calls[0]!.includes("/get?") && calls[1]!.includes("track_name=Song&artist_name=Band"));
    const fail = await fetchLyrics({ title: "Other", artist: "X" }, (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    assert.equal(fail, null);
  });
});

describe("lyrics toggle", () => {
  it("opens lyrics, and pressing again returns to the previous page (or Home)", async () => {
    const { Router } = await import("../src/shell/router.ts");
    const r = new Router();
    r.go({ v: "library" });
    r.toggleLyrics();
    assert.equal(r.route.v, "lyrics");
    r.toggleLyrics();
    assert.equal(r.route.v, "library");
    const fresh = new Router();
    fresh.replace({ v: "lyrics" });
    fresh.toggleLyrics();
    assert.equal(fresh.route.v, "home");
  });
});

describe("queue toggle", () => {
  it("pressing Queue on the queue page returns to the previous page", async () => {
    const { Router } = await import("../src/shell/router.ts");
    const r = new Router();
    r.go({ v: "lyrics" });
    r.toggle("queue");
    assert.equal(r.route.v, "queue");
    r.toggle("queue");
    assert.equal(r.route.v, "lyrics");
  });
});
