// Lyrics remaster: TTML structure (background vocals, duets, translations,
// romanisation, word end times), version-aware matching, the timeline
// (interludes, overlaps, word progress), styles, settings migration, palette.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { parseTtml, versionTags, lrclibMatches } = await import("../src/integration/lyrics.ts");
const { buildTimeline, activeItems, itemAt, wordProgress, pickTranslation, layersOf, HELD_MS } = await import("../src/lyrics/timeline.ts");
const { STYLES, sanitizeStyle, styleParams, saveStyle, listStyles, renameStyle, duplicateStyle, deleteStyle, defaultCustom } = await import("../src/lyrics/styles.ts");
const { sanitizeSettings, DEFAULT_SETTINGS } = await import("../src/settings/settings.ts");
const { paletteFrom } = await import("../src/lyrics/backdrop.ts");

const TTML = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:itunes="http://music.apple.com/lyric-ttml-internal">
<head><metadata><ttm:agent type="person" xml:id="v1"/><ttm:agent type="person" xml:id="v2"/>
<iTunesMetadata><translations><translation type="replacement" xml:lang="en"><text for="L2">Hello world</text></translation></translations>
<transliterations><transliteration xml:lang="ja-Latn"><text for="L2">konnichiwa sekai</text></transliteration></transliterations></iTunesMetadata></metadata></head>
<body><div>
<p begin="00:01.000" end="00:03.000" ttm:agent="v1" itunes:key="L1"><span begin="00:01.000" end="00:01.400">Hold</span> <span begin="00:01.400" end="00:02.900">on</span><span ttm:role="x-bg" begin="00:02.000" end="00:02.800"><span begin="00:02.000" end="00:02.400">(hold</span> <span begin="00:02.400" end="00:02.800">on)</span></span><span ttm:role="x-translation" xml:lang="es">Espera</span></p>
<p begin="00:03.200" end="00:05.000" ttm:agent="v2" itunes:key="L2"><span begin="00:03.200" end="00:04.000">こんにちは</span><span begin="00:04.000" end="00:05.000">世界</span></p>
<p begin="00:14.000" end="00:15.000" ttm:agent="v1000" itunes:key="L3"><span begin="00:14.000" end="00:15.000">Together</span></p>
</div></body></tt>`;

describe("TTML structure", () => {
  const lines = parseTtml(TTML);
  it("keeps words with end times, the singer, background vocals and translations", () => {
    assert.equal(lines.length, 3);
    const [a, b, c] = lines;
    assert.equal(a!.text, "Hold on");
    assert.deepEqual(a!.words!.map((w) => [w.text.trim(), w.t, w.end]), [["Hold", 1000, 1400], ["on", 1400, 2900]]);
    assert.equal(a!.end, 3000);
    assert.equal(a!.agent, "v1");
    assert.equal(a!.bg!.text, "hold on", "brackets around background vocals are dropped");
    assert.deepEqual(a!.bg!.words!.map((w) => w.text.trim()), ["hold", "on"]);
    assert.deepEqual(a!.translations, [{ lang: "es", text: "Espera" }]);
    assert.equal(b!.agent, "v2");
    assert.deepEqual(b!.translations, [{ lang: "en", text: "Hello world" }], "head translations are matched by line key");
    assert.equal(b!.roman, "konnichiwa sekai");
    assert.equal(c!.agent, "v1000");
  });
  it("the timeline: sides, held words, interludes, overlaps", () => {
    const items = buildTimeline({ synced: lines, plain: null, instrumental: false, sync: "word", provider: "t" }, 20000);
    assert.deepEqual(items.map((i) => i.kind), ["line", "line", "interlude", "line"], "a 9 s silence between real end times is a break");
    assert.deepEqual(items.filter((i) => i.kind === "line").map((i) => i.side), ["main", "duet", "group"]);
    assert.equal(items[0]!.words![1]!.held, 1500 >= HELD_MS, "a 1.5 s word is held");
    assert.equal(items[0]!.words![0]!.held, false);
    const l = layersOf(items);
    assert.deepEqual(l.translation.sort(), ["en", "es"]);
    assert.equal(l.roman && l.bg && l.duet && l.words, true);
    // Overlap: line 0 still sounding when line 1 starts.
    const overlap = [{ ...items[0]!, end: 3500 }, items[1]!];
    assert.deepEqual(activeItems(overlap, 3300), [0, 1]);
    assert.deepEqual(activeItems(overlap, 3600), [1]);
    assert.equal(itemAt(items, 500), -1);
  });
  it("word progress follows real timings only", () => {
    const w = { t: 1000, end: 2000 };
    assert.equal(wordProgress(w, 900), 0);
    assert.equal(wordProgress(w, 1500), 0.5);
    assert.equal(wordProgress(w, 2500), 1);
  });
  it("line-timed lyrics get no invented words; '♪' lines become breaks", () => {
    const items = buildTimeline({ synced: [{ t: 0, text: "One" }, { t: 4000, text: "♪" }, { t: 12000, text: "Two" }], plain: null, instrumental: false, sync: "line", provider: "t" }, 20000);
    assert.deepEqual(items.map((i) => [i.kind, i.words]), [["line", null], ["interlude", null], ["line", null]]);
    assert.equal(items[1]!.end, 12000);
  });
  it("picks the requested translation language, else the first", () => {
    const list = [{ lang: "es", text: "Hola" }, { lang: "en-GB", text: "Hello" }];
    assert.equal(pickTranslation(list, "en"), "Hello");
    assert.equal(pickTranslation(list, ""), "Hola");
    assert.equal(pickTranslation(list, "fr"), "Hola");
  });
});

describe("version-aware matching", () => {
  it("recognises live / remix / acoustic … versions (not remasters)", () => {
    assert.deepEqual([...versionTags("Song - Live at Wembley")], ["live"]);
    assert.deepEqual([...versionTags("Song (Acoustic Version)")], ["acoustic"]);
    assert.deepEqual([...versionTags("Song - Remastered 2011")], []);
    assert.deepEqual([...versionTags("Song (Radio Edit)")], []);
  });
  it("rejects lyrics from another version of the song", () => {
    const q = { title: "Song", artist: "Band", durationMs: 200000 };
    assert.equal(lrclibMatches({ trackName: "Song", artistName: "Band", duration: 200 }, q), true);
    assert.equal(lrclibMatches({ trackName: "Song (Live)", artistName: "Band", duration: 201 }, q), false);
    assert.equal(lrclibMatches({ trackName: "Song", artistName: "Band", duration: 200 }, { ...q, title: "Song - Acoustic" }), false);
    assert.equal(lrclibMatches({ trackName: "Song - Remix", artistName: "Band", duration: 200 }, { ...q, title: "Song (Remix)" }), true);
  });
});

describe("styles", () => {
  it("eight genuinely different built-in styles", () => {
    assert.equal(STYLES.length, 8);
    const sig = (p: (typeof STYLES)[number]["p"]) => `${p.font}|${p.layout}|${p.word}|${p.line}|${p.decor}|${p.align}`;
    assert.equal(new Set(STYLES.map((s) => sig(s.p))).size, 8);
    assert.ok(new Set(STYLES.map((s) => s.p.word)).size >= 5, "several word animations");
    assert.ok(new Set(STYLES.map((s) => s.p.layout)).size >= 4, "every arrangement is used");
  });
  it("sanitises untrusted style data", () => {
    const s = sanitizeStyle({ font: "comic", size: 99, visible: 3.6, colors: { active: "#ABCDEF", past: "red" }, word: "explode" });
    assert.equal(s.font, defaultCustom().font);
    assert.equal(s.size, 2);
    assert.equal(s.visible, 4);
    assert.equal(s.colors.active, "#abcdef");
    assert.equal(s.colors.past, null);
    assert.equal(s.word, defaultCustom().word);
    assert.deepEqual(styleParams("neon", s), STYLES.find((x) => x.id === "neon")!.p);
    assert.equal(styleParams("custom", s), s);
  });
  it("saves, renames, duplicates and deletes your styles", () => {
    mem.clear();
    const a = saveStyle("Mine", defaultCustom());
    renameStyle(a.id, "Renamed");
    const b = duplicateStyle(a.id)!;
    assert.deepEqual(listStyles().map((x) => x.name), ["Renamed", "Renamed copy"]);
    deleteStyle(a.id);
    assert.deepEqual(listStyles().map((x) => x.id), [b.id]);
    assert.throws(() => saveStyle("  ", defaultCustom()));
  });
  it("older settings (lyricsMode) move to a style and layout", () => {
    const old = (mode: string) => sanitizeSettings({ ...DEFAULT_SETTINGS, lyricsStyle: undefined, lyricsLayout: undefined, lyricsMode: mode } as unknown as typeof DEFAULT_SETTINGS);
    assert.deepEqual([old("cinema").lyricsStyle, old("cinema").lyricsLayout], ["cinematic", "immersive"]);
    assert.deepEqual([old("beat").lyricsStyle, old("beat").lyricsLayout], ["neon", "visualiser"]);
    assert.deepEqual([old("classic").lyricsStyle, old("classic").lyricsLayout], ["karaoke", "full"]);
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, lyricsOffsetMs: 99999 }).lyricsOffsetMs, 3000);
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, lyricsLang: "<x>" }).lyricsLang, "");
  });
});

describe("artwork palette", () => {
  it("finds distinct colours and a dark base; greyscale stays its own tone", () => {
    const px = (cols: [number, number, number][]) => new Uint8ClampedArray(cols.flatMap(([r, g, b]) => [r, g, b, 255]));
    const p = paletteFrom(px([...Array(40).fill([230, 40, 40]), ...Array(30).fill([40, 80, 230]), ...Array(20).fill([40, 200, 90])]))!;
    assert.deepEqual([p.c1, p.c2, p.c3].map((c) => c.slice(1, 3) > c.slice(5, 7) ? "warm" : "cool").sort(), ["cool", "cool", "warm"]);
    assert.ok(parseInt(p.base.slice(1, 3), 16) < 80, "dark base");
    const g = paletteFrom(px(Array(50).fill([128, 128, 128])))!;
    assert.equal(g.c1, g.c2);
    assert.equal(paletteFrom(new Uint8ClampedArray(0)), null);
  });
});
