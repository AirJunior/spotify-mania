// Playlist Architect: optimiser behaviour, constraints, reorder planning, storage.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { arrange, noConstraints } = await import("../src/architect/optimize.ts");
const { CURVE_PRESETS, curveFn } = await import("../src/architect/curves.ts");
const { camelotOf, energyOf, featuresOf, findDuplicates, comparePlaylists, keyDistance, tempoDistance, baseTitle } = await import("../src/architect/model.ts");
const { planMoves, simulateMoves, applyOrder, rowToTrack } = await import("../src/integration/spicetify/playlist-edit.ts");
const { trackSummaryFromAnalysis } = await import("../src/integration/spicetify/spotify-analysis.ts");
const store = await import("../src/architect/store.ts");
type ArchTrack = import("../src/architect/model.ts").ArchTrack;
type TrackFeatures = import("../src/architect/model.ts").TrackFeatures;
type ArrangeConfig = import("../src/architect/optimize.ts").ArrangeConfig;

/** A deterministic synthetic playlist: varied energy, tempo, keys, 8 artists, albums of 3. */
function playlist(n: number, opts: { noData?: boolean } = {}) {
  let s = 12345;
  const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const tracks: ArchTrack[] = [];
  const feats: TrackFeatures[] = [];
  for (let i = 0; i < n; i++) {
    const artist = `Artist ${i % 8}`;
    tracks.push({ uri: `spotify:track:t${i}`, uid: `u${i}`, title: `Song ${i}`, artists: [artist], artistUris: [`spotify:artist:a${i % 8}`], album: `Album ${Math.floor(i / 3)}`, albumUri: `spotify:album:al${Math.floor(i / 3)}`, durationMs: 150000 + Math.floor(r() * 120000), artUrl: null });
    feats.push(opts.noData ? { energy: null, bpm: null, camelot: null, familiarity: 0 } : { energy: Math.round(r() * 100) / 100, bpm: 80 + Math.floor(r() * 90), camelot: { n: 1 + Math.floor(r() * 12), letter: r() < 0.5 ? "A" : "B" }, familiarity: r() < 0.3 ? 0.8 : 0 });
  }
  return { tracks, feats };
}
const cfg = (o: Partial<ArrangeConfig> = {}): ArrangeConfig => ({ mode: "energy", curve: CURVE_PRESETS.build.points, smoothness: 0.2, weights: { curve: 2, tempo: 1, key: 0.8, energyJump: 1, artist: 1 }, constraints: noConstraints(), seed: 7, ...o });
const isPerm = (order: number[], n: number) => order.length === n && new Set(order).size === n && order.every((i) => i >= 0 && i < n);
const corr = (xs: number[], ys: number[]) => {
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  xs.forEach((x, i) => ((sxy += (x - mx) * (ys[i]! - my)), (sxx += (x - mx) ** 2), (syy += (ys[i]! - my) ** 2)));
  return sxy / Math.sqrt(sxx * syy);
};

describe("optimiser", () => {
  const { tracks, feats } = playlist(40);

  it("every mode gives a valid order, the modes differ, and a seed reproduces", () => {
    const orders: Record<string, string> = {};
    for (const mode of ["energy", "flow", "discovery", "party", "chill", "shuffle", "custom"] as const) {
      const r = arrange(tracks, feats, cfg({ mode }));
      assert.ok(isPerm(r.order, 40), mode);
      assert.deepEqual(arrange(tracks, feats, cfg({ mode })).order, r.order, `${mode} reproducible`);
      orders[mode] = r.order.join();
    }
    assert.equal(new Set(Object.values(orders)).size, 7, "seven different orders");
    assert.notEqual(arrange(tracks, feats, cfg({ mode: "shuffle", seed: 8 })).order.join(), orders["shuffle"], "another seed, another shuffle");
  });

  it("the drawn curve really shapes the order (build rises, cooldown falls) and fits better than before", () => {
    const energyAt = (order: number[]) => order.map((i) => feats[i]!.energy!);
    const build = arrange(tracks, feats, cfg());
    assert.ok(corr(build.order.map((_, p) => p), energyAt(build.order)) > 0.8);
    assert.ok(build.after.curveFit! < build.before.curveFit!);
    const cool = arrange(tracks, feats, cfg({ curve: CURVE_PRESETS.cooldown.points }));
    assert.ok(corr(cool.order.map((_, p) => p), energyAt(cool.order)) < -0.8);
  });

  it("flow improves hand-offs; party avoids big drops; not just a sort by tempo or energy", () => {
    const flow = arrange(tracks, feats, cfg({ mode: "flow" }));
    assert.ok(flow.after.smoothTempo! > flow.before.smoothTempo!);
    assert.ok(flow.after.keyCompat! >= flow.before.keyCompat!);
    const byBpm = [...tracks.keys()].sort((a, b) => feats[a]!.bpm! - feats[b]!.bpm!);
    assert.notEqual(flow.order.join(), byBpm.join());
    const party = arrange(tracks, feats, cfg({ mode: "party" }));
    assert.ok(party.after.maxDrop! < party.before.maxDrop!);
  });

  it("constraints hold: pins, first/last, groups, albums, artists, sections", () => {
    const c = noConstraints();
    c.pinned = [5, 17];
    c.lockFirst = true;
    c.lockLast = true;
    c.groups = [[30, 2, 11]];
    c.sections = { 20: [0, 0.34], 21: [0.66, 1] };
    c.separateArtists = ["artist 3"];
    const r = arrange(tracks, feats, cfg({ constraints: c }));
    assert.equal(r.order[0], 0);
    assert.equal(r.order[39], 39);
    assert.equal(r.order[5], 5);
    assert.equal(r.order[17], 17);
    const p = (i: number) => r.order.indexOf(i);
    assert.equal(p(2), p(30) + 1);
    assert.equal(p(11), p(2) + 1);
    assert.ok(p(20) < 40 * 0.4, `section start: ${p(20)}`);
    assert.ok(p(21) > 40 * 0.6, `section end: ${p(21)}`);
    assert.equal(r.after.artistRepeats, 0, "no artist back to back");
    assert.ok(r.satisfied);
    assert.deepEqual(r.conflicts, []);
    // Albums: consecutive same-album runs stay together and in order.
    const ca = noConstraints();
    ca.preserveAlbums = true;
    const ra = arrange(tracks, feats, cfg({ constraints: ca }));
    for (let a = 0; a < 13; a++) {
      const ps = [a * 3, a * 3 + 1, a * 3 + 2].map((i) => ra.order.indexOf(i));
      assert.ok(ps[1] === ps[0]! + 1 && ps[2] === ps[1]! + 1, `album ${a} intact`);
    }
  });

  it("contradictions are reported instead of silently ignored", () => {
    // All songs by one artist: repeats are unavoidable.
    const one = playlist(6);
    one.tracks.forEach((t) => (t.artists = ["Solo"]));
    const r = arrange(one.tracks, one.feats, cfg({ mode: "flow" }));
    assert.ok(r.conflicts.some((x) => /could not be avoided/.test(x)));
  });

  it("missing analysis: still a valid arrangement, and the report says so", () => {
    const { tracks: t2, feats: f2 } = playlist(25, { noData: true });
    const r = arrange(t2, f2, cfg());
    assert.ok(isPerm(r.order, 25));
    assert.equal(r.coverage.energy, 0);
    assert.equal(r.after.curveFit, null);
    assert.ok(r.explanation.some((x) => /0 of 25/.test(x)));
    // Partial data: tracks without energy don't break the curve fit.
    const mix = playlist(30);
    mix.feats[3] = { energy: null, bpm: null, camelot: null, familiarity: 0 };
    assert.ok(isPerm(arrange(mix.tracks, mix.feats, cfg()).order, 30));
  });

  it("large playlists stay quick", () => {
    const big = playlist(600);
    const t0 = performance.now();
    const r = arrange(big.tracks, big.feats, cfg({ mode: "flow" }));
    const ms = performance.now() - t0;
    assert.ok(isPerm(r.order, 600));
    assert.ok(ms < 8000, `took ${Math.round(ms)} ms`);
  });
});

describe("reordering a Spotify playlist", () => {
  it("plans few moves that land exactly on the target", () => {
    let s = 9;
    const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let k = 0; k < 30; k++) {
      const cur = Array.from({ length: 50 }, (_, i) => `u${i}`);
      const tgt = cur.slice().sort(() => r() - 0.5);
      const moves = planMoves(cur, tgt);
      assert.deepEqual(simulateMoves(cur, moves), tgt);
      assert.ok(moves.length < 50);
    }
    const cur = ["a", "b", "c", "d", "e"];
    assert.equal(planMoves(cur, ["b", "c", "d", "e", "a"]).length, 1, "one song moved = one move");
    assert.equal(planMoves(cur, cur).length, 0);
    assert.throws(() => planMoves(cur, ["a", "b", "c", "d", "x"]), /changed/);
  });

  it("applies through the editor and verifies by reading back; errors surface", async () => {
    let rows: ArchTrack[] = Array.from({ length: 8 }, (_, i) => ({ uri: `spotify:track:t${i}`, uid: `u${i}`, title: `S${i}`, artists: ["A"], artistUris: [], album: "", albumUri: null, durationMs: 1, artUrl: null }));
    const calls: string[] = [];
    const editor = {
      caps: () => ({ read: true, reorder: true, add: true, remove: true, create: true }),
      rows: async () => rows.slice(),
      move: async (_u: string, row: { uid: string }, pos: { before?: unknown; after?: { uid: string } }) => {
        calls.push(row.uid);
        const item = rows.find((x) => x.uid === row.uid)!;
        rows = rows.filter((x) => x !== item);
        const at = "after" in pos && pos.after && typeof pos.after === "object" ? rows.findIndex((x) => x.uid === pos.after!.uid) + 1 : 0;
        rows.splice(at, 0, item);
      },
      add: async () => {},
      remove: async () => {},
      create: async () => "spotify:playlist:new",
      canEdit: async () => true,
    };
    const target = ["u3", "u0", "u1", "u2", "u7", "u4", "u5", "u6"];
    const res = await applyOrder(editor as never, "spotify:playlist:p", target);
    assert.equal(res.verified, true);
    assert.deepEqual(rows.map((x) => x.uid), target);
    assert.equal(res.moved, calls.length);
    const failing = { ...editor, move: async () => { throw new Error("Forbidden"); } };
    const err = await applyOrder(failing as never, "spotify:playlist:p", ["u0", "u1", "u2", "u3", "u4", "u5", "u7", "u6"]).then(() => null, (e: Error) => e);
    assert.match(String(err?.message), /Forbidden/);
  });

  it("reads playlist rows with their uid, skipping podcasts and local files", () => {
    const t = rowToTrack({ uid: "row1", uri: "spotify:track:x", name: "X", artists: [{ name: "A", uri: "spotify:artist:a" }], album: { name: "Al", uri: "spotify:album:al", images: [{ url: "spotify:image:abc" }] }, duration: { milliseconds: 1000 } })!;
    assert.equal(t.uid, "row1");
    assert.equal(t.artUrl, "https://i.scdn.co/image/abc");
    assert.equal(rowToTrack({ uri: "spotify:episode:e" }), null);
    assert.equal(rowToTrack({ uri: "spotify:local:x" }), null);
  });
});

describe("model and storage", () => {
  it("summary, energy and keys from Spotify's analysis payload", () => {
    const s = trackSummaryFromAnalysis({ track: { tempo: 120, tempo_confidence: 0.8, loudness: -6, key: 0, mode: 1, key_confidence: 0.7, duration: 200 }, segments: [{ start: 0, duration: 1, loudness_start: -30, loudness_max: -10 }, { start: 1, duration: 1, loudness_start: -12, loudness_max: -10 }] })!;
    assert.equal(s.tempo, 120);
    assert.equal(s.attackRate, 1 / 200);
    assert.deepEqual(camelotOf(s), { n: 8, letter: "B" }, "C major = 8B");
    assert.deepEqual(camelotOf({ ...s, key: 9, mode: 0 }), { n: 8, letter: "A" }, "A minor = 8A");
    assert.equal(camelotOf({ ...s, keyConfidence: 0.2 }), null, "unreliable key not used");
    const loud = energyOf(s)!;
    assert.ok(loud > energyOf({ ...s, loudness: -16 })!);
    assert.equal(energyOf(null), null);
    assert.equal(featuresOf({ ...s, tempoConfidence: 0.1 }, 0).bpm, null, "uncertain tempo not used");
    assert.equal(keyDistance({ n: 8, letter: "B" }, { n: 9, letter: "B" }), 1);
    assert.equal(keyDistance({ n: 8, letter: "B" }, { n: 8, letter: "A" }), 1);
    assert.equal(tempoDistance(70, 141), 1, "half/double time");
  });

  it("duplicates, versions and playlist comparison", () => {
    const t = (uri: string, title: string, artist = "A") => ({ uri, uid: null, title, artists: [artist], artistUris: [], album: "", albumUri: null, durationMs: 1, artUrl: null });
    const list = [t("u1", "Song"), t("u1", "Song"), t("u2", "Song - Remastered 2011"), t("u3", "Other"), t("u4", "Song", "B")];
    const d = findDuplicates(list);
    assert.deepEqual(d.find((x) => x.kind === "exact")!.indexes, [0, 1]);
    assert.deepEqual(d.find((x) => x.kind === "version")!.indexes, [0, 2]);
    assert.equal(baseTitle("Song (Live at Wembley)"), "song");
    const c = comparePlaylists(list, [t("u3", "Other"), t("u9", "New")]);
    assert.equal(c.both.length, 1);
    assert.equal(c.onlyA.length, 3);
    assert.equal(c.onlyB[0]!.uri, "u9");
  });

  it("curves follow their points; presets, snapshots and the summary cache persist", () => {
    const f = curveFn([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    assert.ok(Math.abs(f(0.5) - 0.5) < 0.01);
    assert.ok(curveFn(CURVE_PRESETS.cooldown.points)(0.9) < curveFn(CURVE_PRESETS.cooldown.points)(0.1));
    mem.clear();
    store.saveArrangePreset({ name: "Night", mode: "chill", curve: CURVE_PRESETS.relaxed.points, smoothness: 0.3, weights: { curve: 1, tempo: 1, key: 1, energyJump: 1, artist: 1 }, avoidRepeatArtists: true, preserveAlbums: false });
    assert.equal(store.listArrangePresets()[0]!.name, "Night");
    store.deleteArrangePreset("Night");
    assert.equal(store.listArrangePresets().length, 0);
    for (let k = 0; k < 7; k++) store.addSnapshot("p", { at: k, reason: "r", uids: [`u${k}`], uris: [] });
    assert.equal(store.snapshotsFor("p").length, 5, "last 5 kept");
    assert.equal(store.snapshotsFor("p")[0]!.at, 6);
    store.cacheSummaries({ "spotify:track:a": 0 });
    store.resetSummaryMemory();
    assert.equal(store.cachedSummary("spotify:track:a"), 0, "a 'none' result is remembered too");
    assert.equal(store.cachedSummary("spotify:track:zz"), undefined);
  });
});
