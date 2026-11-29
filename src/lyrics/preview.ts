// Live lyrics preview for the Studio: the real renderer playing a short,
// original demo song on a loop, with word timing, a held note, background
// vocals, a duet, a translation, romanisation and an instrumental break, so
// every style and setting can be seen working.

import type { Lyrics, LyricLine } from "../integration/lyrics.ts";
import type { Settings } from "../settings/settings.ts";
import { el } from "../ui/dom.ts";
import { globalsFrom } from "./mount.ts";
import { LyricsRenderer } from "./renderer.ts";
import { styleParams } from "./styles.ts";
import { buildTimeline } from "./timeline.ts";

const words = (t0: number, parts: [string, number][]) => {
  let t = t0;
  return parts.map(([text, d]) => {
    const w = { t, end: t + d, text };
    t += d;
    return w;
  });
};

/** An original demo song (written for the preview). */
export function demoLyrics(): Lyrics {
  const L = (t: number, parts: [string, number][], extra: Partial<LyricLine> = {}): LyricLine => {
    const w = words(t, parts);
    return { t, end: w[w.length - 1]!.end, text: parts.map((p) => p[0]).join("").trim(), words: w, agent: "v1", ...extra };
  };
  const synced: LyricLine[] = [
    L(800, [["City ", 380], ["lights ", 380], ["are ", 260], ["humming ", 520], ["low ", 600]]),
    L(3200, [["Every ", 360], ["window ", 420], ["keeps ", 360], ["a ", 200], ["glow ", 1300]], { bg: { t: 4400, end: 5600, text: "keeps a glow", words: words(4400, [["keeps ", 400], ["a ", 300], ["glow", 500]]) } }),
    L(6200, [["Tell ", 300], ["me ", 300], ["where ", 380], ["the ", 260], ["night ", 400], ["will ", 300], ["go", 900]], { agent: "v2", translations: [{ lang: "es", text: "Dime adónde irá la noche" }] }),
    L(9300, [["Follow ", 420], ["the ", 260], ["beat ", 420], ["and ", 260], ["you'll ", 360], ["know", 1100]], { roman: "follow the beat and you'll know" }),
    { t: 12600, text: "♪" },
    L(17600, [["We're ", 360], ["singing ", 520], ["out ", 360], ["loud ", 1400]], { agent: "v1000" }),
  ];
  return { synced, plain: null, instrumental: false, sync: "word", provider: "Demo" };
}
const LOOP_MS = 21500;

export function mountLyricsPreview(host: HTMLElement, initial: Settings): { update(s: Settings): void; dispose(): void } {
  const bg = el("div", { className: "lxs-bg", "aria-hidden": "true" });
  const box = el("div", { className: "lxs" }, bg);
  host.append(box);
  const r = new LyricsRenderer(box, "preview");
  let s = initial;
  const apply = () => r.setStyle(styleParams(s.lyricsStyle, s.lyricsCustom), globalsFrom(s, s.lyricsLayout !== "full"));
  apply();
  r.setContent(buildTimeline(demoLyrics(), LOOP_MS));
  box.dataset["layout"] = s.lyricsLayout;
  const t0 = performance.now();
  let raf = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    r.frame(((now - t0) % LOOP_MS) + s.lyricsOffsetMs, now);
  };
  raf = requestAnimationFrame(loop);
  return {
    update(next) {
      s = next;
      box.dataset["layout"] = s.lyricsLayout;
      apply();
    },
    dispose() {
      cancelAnimationFrame(raf);
      r.dispose();
      box.remove();
    },
  };
}
