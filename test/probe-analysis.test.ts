import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  describeError,
  extrapolatePosition,
  intervalStats,
  spotifyImageToUrl,
  summarizeAudioAnalysis,
} from "../src/integration/spicetify/probe-analysis.ts";

describe("intervalStats", () => {
  it("returns null with fewer than two samples", () => {
    assert.equal(intervalStats([]), null);
    assert.equal(intervalStats([5]), null);
  });

  it("computes gap statistics", () => {
    const s = intervalStats([0, 100, 200, 310, 400]);
    assert.ok(s);
    assert.equal(s.samples, 4);
    assert.equal(s.meanMs, 100);
    assert.equal(s.minMs, 90);
    assert.equal(s.maxMs, 110);
    assert.equal(s.p95Ms, 110);
  });
});

describe("extrapolatePosition", () => {
  const base = { timestamp: 1_000, positionAsOfTimestamp: 5_000, isPaused: false, duration: 200_000 };

  it("advances with wall-clock time while playing", () => {
    assert.equal(extrapolatePosition(base, 1_250), 5_250);
  });

  it("freezes while paused or buffering", () => {
    assert.equal(extrapolatePosition({ ...base, isPaused: true }, 9_999), 5_000);
    assert.equal(extrapolatePosition({ ...base, isBuffering: true }, 9_999), 5_000);
  });

  it("applies playback speed and treats 0/invalid speed as 1", () => {
    assert.equal(extrapolatePosition({ ...base, speed: 1.5 }, 2_000), 6_500);
    assert.equal(extrapolatePosition({ ...base, speed: 0 }, 2_000), 6_000);
  });

  it("clamps to [0, duration]", () => {
    assert.equal(extrapolatePosition({ ...base, duration: 5_100 }, 9_000), 5_100);
    assert.equal(extrapolatePosition({ ...base, positionAsOfTimestamp: -50, isPaused: true }, 0), 0);
  });
});

describe("spotifyImageToUrl", () => {
  it("converts spotify:image URIs", () => {
    assert.equal(spotifyImageToUrl("spotify:image:ab67616d0000b273abc"), "https://i.scdn.co/image/ab67616d0000b273abc");
  });
  it("passes https through and rejects everything else", () => {
    assert.equal(spotifyImageToUrl("https://i.scdn.co/image/x"), "https://i.scdn.co/image/x");
    assert.equal(spotifyImageToUrl("http://insecure/x"), null);
    assert.equal(spotifyImageToUrl(undefined), null);
    assert.equal(spotifyImageToUrl(""), null);
  });
});

describe("summarizeAudioAnalysis", () => {
  it("summarises a valid response", () => {
    const s = summarizeAudioAnalysis({
      track: { tempo: 128, tempo_confidence: 0.8, time_signature: 4, duration: 210.5 },
      sections: [{}, {}],
      bars: [{}],
      beats: [{}, {}, {}],
      tatums: [],
      segments: [{}],
    });
    assert.deepEqual(s, {
      ok: true,
      tempo: 128,
      tempoConfidence: 0.8,
      timeSignature: 4,
      durationSec: 210.5,
      counts: { sections: 2, bars: 1, beats: 3, tatums: 0, segments: 1 },
    });
  });

  it("rejects empty, error and beat-less responses", () => {
    assert.equal(summarizeAudioAnalysis(null).ok, false);
    assert.equal(summarizeAudioAnalysis("nope").ok, false);
    const err = summarizeAudioAnalysis({ error: { status: 404, message: "analysis not found" } });
    assert.equal(err.ok, false);
    if (!err.ok) assert.match(err.reason, /analysis not found/);
    assert.equal(summarizeAudioAnalysis({ code: 403, message: "forbidden" }).ok, false);
    assert.equal(summarizeAudioAnalysis({ track: {}, beats: [], segments: [] }).ok, false);
  });
});

describe("describeError", () => {
  it("handles strings, Errors and objects", () => {
    assert.equal(describeError("URI is invalid."), "URI is invalid.");
    assert.equal(describeError(new Error("boom")), "boom");
    assert.equal(describeError({ message: "m" }), "m");
    assert.equal(describeError({ status: 500 }), '{"status":500}');
    assert.equal(describeError(42), "42");
  });
});
