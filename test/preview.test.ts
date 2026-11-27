// Selection-driven previews: follow the selected song, debounce fast moves,
// never overlap, handle missing previews, respect the setting.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

class FakeAudio {
  static playing = 0;
  paused = true;
  preload = "";
  volume = 1;
  private src: string | null = null;
  addEventListener(): void {}
  getAttribute(n: string): string | null {
    return n === "src" ? this.src : null;
  }
  removeAttribute(): void {
    this.src = null;
  }
  load(): void {}
  set srcValue(v: string) {
    this.src = v;
  }
  async play(): Promise<void> {
    if (this.paused) FakeAudio.playing++;
    this.paused = false;
  }
  pause(): void {
    if (!this.paused) FakeAudio.playing--;
    this.paused = true;
  }
}
Object.defineProperty(FakeAudio.prototype, "src", {
  set(this: FakeAudio, v: string) {
    this.srcValue = v;
  },
  get(this: FakeAudio) {
    return this.getAttribute("src") ?? "";
  },
});

const g = globalThis as Record<string, unknown>;
g["Audio"] = FakeAudio;
g["window"] = { addEventListener() {} };
g["document"] = { addEventListener() {}, visibilityState: "visible" };

const el = () => {
  const classes = new Set<string>();
  return { isConnected: true, classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), has: (c: string) => classes.has(c) } };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("song previews (selection)", () => {
  it("previews only the song the selector settles on, one at a time", async () => {
    const { PreviewPlayer } = await import("../src/preview/preview-player.ts");
    const resolved: string[] = [];
    let mode: "always" | "off" | "paused" = "always";
    const p = new PreviewPlayer({
      resolve: async (uri) => (resolved.push(uri), uri === "spotify:track:none" ? null : `https://p/${uri}`),
      isMusicPlaying: () => false,
      settings: () => ({ mode, volume: 0.5 }),
    });
    const a = el();
    const b = el();
    const c = el();
    // Scrolling past A and B quickly, stopping on C: only C is previewed.
    p.select("spotify:track:a", a as never);
    await wait(100);
    p.select("spotify:track:b", b as never);
    await wait(100);
    p.select("spotify:track:c", c as never);
    await wait(600);
    assert.deepEqual(resolved, ["spotify:track:c"]);
    assert.equal(p.status, "playing");
    assert.equal(FakeAudio.playing, 1);
    assert.ok(c.classList.has("smania-previewing"));

    // Moving between difficulties of the same song keeps the preview going and moves the marker.
    const c2 = el();
    p.select("spotify:track:c", c2 as never);
    assert.equal(p.status, "playing");
    assert.ok(c2.classList.has("smania-previewing") && !c.classList.has("smania-previewing"));

    // A new song stops the old one at once (no overlap while the new one waits).
    p.select("spotify:track:d", el() as never);
    assert.equal(FakeAudio.playing, 0);
    await wait(600);
    assert.equal(FakeAudio.playing, 1);

    // A song without a preview: nothing plays, status says so.
    p.select("spotify:track:none", el() as never);
    await wait(600);
    assert.equal(p.status, "unavailable");
    assert.equal(FakeAudio.playing, 0);

    // A selection with no Spotify track stops the preview.
    p.select("spotify:track:e", el() as never);
    await wait(600);
    p.select(null, null);
    assert.equal(FakeAudio.playing, 0);

    // Previews off: nothing starts.
    mode = "off";
    resolved.length = 0;
    p.select("spotify:track:f", el() as never);
    await wait(600);
    assert.deepEqual(resolved, []);

    // Starting gameplay (stop) cancels a pending preview.
    mode = "always";
    p.select("spotify:track:g", el() as never);
    p.stop();
    await wait(600);
    assert.equal(FakeAudio.playing, 0);
    assert.ok(!resolved.includes("spotify:track:g"));
  });

  it("respects 'only while Spotify is paused'", async () => {
    const { PreviewPlayer } = await import("../src/preview/preview-player.ts");
    const p = new PreviewPlayer({ resolve: async (u) => `https://p/${u}`, isMusicPlaying: () => true, settings: () => ({ mode: "paused", volume: 1 }) });
    const before = FakeAudio.playing;
    p.select("spotify:track:x", el() as never);
    await wait(600);
    assert.equal(FakeAudio.playing, before);
    assert.match(p.lastDetail, /Skipped/);
  });
});
