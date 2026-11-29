// Mods, share codes, playlist marathon helpers and word-timed TTML lyrics.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decodeShareCode, encodeShareCode, notesFingerprint, unshareableReason } from "../src/charts/share-code.ts";
import { generateChartSet } from "../src/analysis/chart-generator.ts";
import { rhythmFromSpotifyAnalysis } from "../src/integration/spicetify/spotify-analysis.ts";
import { fetchLyrics, parseTtml, ttmlTime } from "../src/integration/lyrics.ts";
import { sanitizeSettings } from "../src/settings/settings.ts";
import { marathonTotals, pickChart } from "../src/ui/app/marathon.ts";
import { validateChart, type Chart } from "../src/core/chart/chart.ts";
import { SPOTIFY_FIXTURES } from "./gen-fixtures.ts";

const TRACK = "spotify:track:4uLU6hMCjMI75M1A2tKUQC";
const set = (style: "balanced" | "technical" = "balanced", variation = 0) =>
  generateChartSet(rhythmFromSpotifyAnalysis(SPOTIFY_FIXTURES["pop110"]!)!, { trackId: TRACK, title: "Pop", artist: "Fixture", source: "spotify-analysis" }, { style, variation });

describe("share codes", () => {
  it("round-trip: the code rebuilds the identical chart", () => {
    const charts = set("technical", 3);
    const hard = charts.find((c) => c.meta.difficulty === "Hard")!;
    const code = encodeShareCode(hard)!;
    assert.match(code, /^SM1-G4-4uLU6hMCjMI75M1A2tKUQC-T-3-H-[0-9a-z]+$/);
    const info = decodeShareCode(`  here: ${code} !`);
    assert.ok(typeof info !== "string");
    assert.equal(info.trackUri, TRACK);
    assert.equal(info.style, "technical");
    assert.equal(info.variation, 3);
    assert.equal(info.difficulty, "Hard");
    // Rebuilding from the decoded fields gives the same notes.
    const again = set(info.style as "technical", info.variation).find((c) => c.meta.difficulty === info.difficulty)!;
    assert.equal(notesFingerprint(again), info.fingerprint);
    // A different variation is a different chart.
    assert.notEqual(notesFingerprint(set("technical", 4).find((c) => c.meta.difficulty === "Hard")!), info.fingerprint);
  });

  it("only Spotify-generated charts are shareable; bad codes give a message", () => {
    const c = set()[0]!;
    assert.equal(unshareableReason(c), null);
    const authored: Chart = { ...c, meta: { ...c.meta, generated: false } };
    assert.ok(unshareableReason(authored));
    assert.equal(encodeShareCode(authored), null);
    const audio: Chart = { ...c, meta: { ...c.meta, source: "audio-file" } };
    assert.equal(encodeShareCode(audio), null);
    assert.equal(typeof decodeShareCode("hello"), "string");
    assert.equal(typeof decodeShareCode("SM1-G4-short-B-0-N-abc"), "string");
  });
});

describe("marathon helpers", () => {
  const recs = set().map((chart) => ({ chart, kind: "generated" as const }));
  it("picks the wanted difficulty, else the nearest", () => {
    assert.equal(pickChart(recs as never, "Hard")!.meta.difficulty, "Hard");
    const noHard = recs.filter((r) => r.chart.meta.difficulty !== "Hard");
    assert.ok(["Normal", "Expert"].includes(pickChart(noHard as never, "Hard")!.meta.difficulty));
    assert.equal(pickChart(recs as never, "Hard", () => false), null);
  });
  it("totals add scores, count skips and keep the best chain", () => {
    const r = (score: number, acc: number, chainBest: number, failed = false) => ({ score, accuracy: acc, failed, fullCombo: false, maxCombo: 10, chain: { end: 0, best: chainBest } }) as never;
    const song = { title: "t", artists: "a", album: "", trackUri: null, charts: [] };
    const t = marathonTotals([
      { song, result: r(500, 0.9, 120), skipped: null },
      { song, result: null, skipped: "Skipped." },
      { song, result: r(300, 0.8, 340, true), skipped: null },
    ]);
    assert.equal(t.score, 800);
    assert.equal(t.cleared, 1);
    assert.equal(t.skipped, 1);
    assert.ok(Math.abs(t.accuracy! - 0.85) < 1e-9);
    assert.equal(t.bestChain, 340);
  });
});

describe("TTML lyrics (AMLL TTML DB)", () => {
  const xml = `<tt xmlns="http://www.w3.org/ns/ttml"><body><div>
    <p begin="00:01.000" end="00:03.000"><span begin="00:01.000" end="00:01.400">Hello</span> <span begin="00:01.400" end="00:02.000">world &amp; you</span><span ttm:role="x-bg"><span begin="00:02.100" end="00:02.500">(ooh)</span></span><span ttm:role="x-translation" xml:lang="de">Hallo Welt</span></p>
    <p begin="1:02.5" end="1:04">untimed line</p></div></body></tt>`;

  it("reads word timings, skips background vocals and translations", () => {
    const l = parseTtml(xml);
    assert.equal(l.length, 2);
    assert.equal(l[0]!.text, "Hello world & you");
    assert.deepEqual(l[0]!.words!.map((w) => [w.t, w.text]), [[1000, "Hello "], [1400, "world & you"]]);
    assert.equal(l[1]!.t, 62500);
    assert.equal(l[1]!.words, undefined);
    assert.equal(ttmlTime("1:02:03.5"), 3723500);
    assert.equal(ttmlTime("12.5s"), 12500);
    assert.ok(Number.isNaN(ttmlTime("abc")));
  });

  it("is tried first by exact Spotify track id and wins with word timing", async () => {
    const calls: string[] = [];
    const fake = (async (u: string) => (calls.push(u), u.includes("amll-ttml-db") ? ({ ok: true, status: 200, text: async () => xml }) : ({ ok: false, status: 404, json: async () => ({}) }))) as unknown as typeof fetch;
    const l = await fetchLyrics({ title: "A", artist: "B", uri: "spotify:track:0096wJntoqxtkmSXMn55Pr" }, fake, { cosmos: null, fresh: true });
    assert.equal(l?.provider, "AMLL TTML DB");
    assert.equal(l?.sync, "line"); // the untimed line keeps it from being fully word-synced
    assert.ok(calls[0]!.endsWith("/spotify-lyrics/0096wJntoqxtkmSXMn55Pr.ttml"));
    assert.equal(calls.length, 1);
  });

  it("the old default provider order upgrades to include AMLL; custom orders are kept", () => {
    assert.deepEqual(sanitizeSettings({ lyricsProviders: ["spotify", "lrclib"] } as never).lyricsProviders, ["amll", "spotify", "lrclib"]);
    assert.deepEqual(sanitizeSettings({ lyricsProviders: ["lrclib", "spotify"] } as never).lyricsProviders, ["lrclib", "spotify"]);
  });
});
