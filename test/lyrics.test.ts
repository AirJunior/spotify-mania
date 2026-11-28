import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fetchLyrics, lrclibMatches, parseLrc } from "../src/integration/lyrics.ts";

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const status = (n: number) => ({ ok: false, status: n, json: async () => ({}) }) as Response;
const URI = "spotify:track:4uLU6hMCjMI75M1A2tKUQC";

describe("lyrics parsing", () => {
  it("reads enhanced-LRC word timings; plain LRC lines carry none", () => {
    const l = parseLrc("[00:10.00]<00:10.00>Never <00:10.40>gonna <00:10.90>give\n[00:12.00]plain line");
    assert.equal(l[0]!.text, "Never gonna give");
    assert.deepEqual(l[0]!.words!.map((w) => w.t), [10000, 10400, 10900]);
    assert.equal(l[1]!.words, undefined);
  });
});

describe("lyrics providers", () => {
  it("Spotify first: exact track, line-synced, no network call to LRCLIB", async () => {
    const calls: string[] = [];
    const cosmos = { get: async (u: string) => (calls.push(u), { lyrics: { syncType: "LINE_SYNCED", lines: [{ startTimeMs: "1000", words: "Hello" }, { startTimeMs: "3000", words: "♪" }] } }) };
    const l = await fetchLyrics({ title: "A", artist: "B", uri: URI }, (async () => { throw new Error("should not be called"); }) as unknown as typeof fetch, { cosmos, order: ["spotify", "lrclib"] });
    assert.equal(l?.provider, "Spotify");
    assert.equal(l?.sync, "line");
    assert.equal(l?.synced?.[0]?.t, 1000);
    assert.ok(calls[0]!.includes("/color-lyrics/v2/track/4uLU6hMCjMI75M1A2tKUQC"));
  });

  it("falls back to LRCLIB when Spotify has none, and prefers timed lyrics over unsynced", async () => {
    const cosmos = { get: async () => ({ lyrics: { syncType: "UNSYNCED", lines: [{ words: "plain words" }] } }) };
    const fake = (async (u: string) => (u.includes("/get?") ? ok({ syncedLyrics: "[00:01.00]timed", duration: 200 }) : status(404))) as unknown as typeof fetch;
    const l = await fetchLyrics({ title: "Song", artist: "Band", album: "Al", durationMs: 200000, uri: URI.replace("Q", "R") }, fake, { cosmos });
    assert.equal(l?.provider, "LRCLIB");
    assert.equal(l?.sync, "line");
    const none = await fetchLyrics({ title: "Nope", artist: "X", uri: URI.replace("Q", "S") }, (async () => status(404)) as unknown as typeof fetch, { cosmos: { get: async () => { throw new Error("404"); } } });
    assert.equal(none, null);
  });

  it("respects provider order and switches", async () => {
    let spotifyCalled = false;
    const cosmos = { get: async () => ((spotifyCalled = true), { lyrics: { syncType: "LINE_SYNCED", lines: [{ startTimeMs: "0", words: "x" }] } }) };
    const l = await fetchLyrics({ title: "T2", artist: "A2", uri: URI.replace("Q", "T") }, (async () => ok([{ trackName: "T2", artistName: "A2", syncedLyrics: "[00:01.00]lrc" }])) as unknown as typeof fetch, { cosmos, order: ["lrclib"] });
    assert.equal(l?.provider, "LRCLIB");
    assert.equal(spotifyCalled, false);
  });

  it("never shows another song's lyrics: title, artist and duration must agree", () => {
    const q = { title: "Yellow - Remastered", artist: "Coldplay", durationMs: 266000 };
    assert.equal(lrclibMatches({ trackName: "Yellow", artistName: "Coldplay", duration: 267 }, q), true);
    assert.equal(lrclibMatches({ trackName: "Yellow Submarine", artistName: "The Beatles", duration: 158 }, q), false);
    assert.equal(lrclibMatches({ trackName: "Yellow", artistName: "Someone Else", duration: 266 }, q), false);
    assert.equal(lrclibMatches({ trackName: "Yellow", artistName: "Coldplay", duration: 300 }, q), false);
  });

  it("retries a failing server once, and doesn't cache 'nothing' when every source failed", async () => {
    let n = 0;
    const flaky = (async () => (++n === 1 ? status(503) : ok([{ trackName: "Flaky", artistName: "Band", syncedLyrics: "[00:01.00]ok" }]))) as unknown as typeof fetch;
    const l = await fetchLyrics({ title: "Flaky", artist: "Band" }, flaky, { cosmos: null, order: ["lrclib"] });
    assert.equal(l?.synced?.[0]?.text, "ok");
    assert.equal(n, 2);
    let m = 0;
    const down = (async () => ((m++, status(500)))) as unknown as typeof fetch;
    assert.equal(await fetchLyrics({ title: "Down", artist: "X" }, down, { cosmos: null, order: ["lrclib"] }), null);
    const before = m;
    await fetchLyrics({ title: "Down", artist: "X" }, down, { cosmos: null, order: ["lrclib"] });
    assert.ok(m > before, "an offline failure is retried next time, not cached");
  });
});
