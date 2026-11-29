// Lyrics timeline: turns provider lines into what the renderer shows, and
// answers "what is happening at time t" cheaply. Pure (no DOM), so it's tested.
//
// Honesty rules: word progress uses only real word timestamps (and real end
// times when the source has them). Line-synced lyrics get a line-level sweep
// over the line's duration; no per-word timing is ever invented. Instrumental
// breaks are only shown where the timing says nothing is sung.

import type { LyricLine, LyricWord, Lyrics } from "../integration/lyrics.ts";

export type Side = "main" | "duet" | "group";

export interface TimedWord {
  t: number;
  end: number;
  text: string;
  /** Held long enough to deserve emphasis (≥ HELD_MS). */
  held: boolean;
}

export interface Item {
  kind: "line" | "interlude";
  t: number;
  end: number;
  text: string;
  words: TimedWord[] | null;
  side: Side;
  bg: { t: number; end: number; text: string; words: TimedWord[] | null } | null;
  translations: { lang: string; text: string }[];
  roman: string;
}

export const HELD_MS = 900;
/** Gaps at least this long between sung lines become an instrumental break. */
export const INTERLUDE_MS = 6000;
const isGap = (text: string) => !text.trim() || /^[♪♫\s.…]+$/.test(text.trim());

function timeWords(words: LyricWord[] | undefined, lineEnd: number): TimedWord[] | null {
  if (!words?.length) return null;
  return words.map((w, i) => {
    const next = words[i + 1]?.t ?? lineEnd;
    // A word ends at its own end time when given, else when the next word starts (capped at 1.5 s: pauses aren't "singing").
    const end = w.end !== undefined && w.end > w.t ? w.end : Math.min(next, w.t + 1500);
    return { t: w.t, end: Math.max(w.t + 1, end), text: w.text, held: end - w.t >= HELD_MS };
  });
}

/** Singer side: the first singer is "main", others "duet", group agents (v1000…) "group". */
function sides(lines: LyricLine[]): (l: LyricLine) => Side {
  const order: string[] = [];
  for (const l of lines) if (l.agent && !order.includes(l.agent) && !/^v?1000$/.test(l.agent)) order.push(l.agent);
  if (order.length < 2) return (l) => (l.agent && /^v?1000$/.test(l.agent) && order.length ? "group" : "main");
  return (l) => (!l.agent ? "main" : /^v?1000$/.test(l.agent) ? "group" : l.agent === order[0] ? "main" : "duet");
}

/** Builds the display timeline for synced lyrics (sorted, with interludes). */
export function buildTimeline(lyrics: Lyrics | null, durationMs = 0): Item[] {
  const lines = lyrics?.synced;
  if (!lines?.length) return [];
  const side = sides(lines);
  const out: Item[] = [];
  const sorted = [...lines].sort((a, b) => a.t - b.t);
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i]!;
    const nextT = sorted[i + 1]?.t ?? (durationMs > l.t ? durationMs : l.t + 6000);
    const lastWord = l.words?.[l.words.length - 1];
    // No end time from the source: the line lasts until the next one, but a sweep never drags on for minutes
    // (e.g. the last line before the outro): it takes about as long as reading it.
    const end = l.end !== undefined && l.end > l.t ? l.end : lastWord?.end ?? Math.min(nextT, l.t + Math.max(3500, l.text.length * 120));
    if (isGap(l.text)) {
      // A source marking a break ("♪" or an empty line): interlude until the next line.
      if (nextT - l.t >= 2500) out.push({ kind: "interlude", t: l.t, end: nextT, text: "", words: null, side: "main", bg: null, translations: [], roman: "" });
      continue;
    }
    const prev = out[out.length - 1];
    if (prev && prev.kind === "line" && l.t - prev.end >= INTERLUDE_MS && l.end !== undefined) {
      // Real end times show a long silence before this line.
      out.push({ kind: "interlude", t: prev.end, end: l.t, text: "", words: null, side: "main", bg: null, translations: [], roman: "" });
    } else if (!prev && l.t >= INTERLUDE_MS) {
      out.push({ kind: "interlude", t: 0, end: l.t, text: "", words: null, side: "main", bg: null, translations: [], roman: "" });
    }
    const bg = l.bg ? { t: l.bg.t, end: l.bg.end ?? l.bg.words?.[l.bg.words.length - 1]?.end ?? end, text: l.bg.text, words: timeWords(l.bg.words, l.bg.end ?? end) } : null;
    out.push({ kind: "line", t: l.t, end: Math.max(end, bg?.end ?? 0), text: l.text, words: timeWords(l.words, end), side: side(l), bg, translations: l.translations ?? [], roman: l.roman ?? "" });
  }
  return out;
}

/** Index of the item that started last at or before t (−1 before the first). */
export function itemAt(items: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.t <= t) (ans = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return ans;
}

/** Items being sung at t (overlapping lines, e.g. duets or a line still ringing when the next starts). */
export function activeItems(items: readonly Item[], t: number, cur = itemAt(items, t)): number[] {
  const out: number[] = [];
  for (let k = cur; k >= 0 && k >= cur - 3; k--) {
    const it = items[k]!;
    if (k === cur || (t < it.end && it.kind === "line")) out.unshift(k);
  }
  return out;
}

/** 0..1 through a word (0 before it starts, 1 once it ends). */
export const wordProgress = (w: { t: number; end: number }, t: number): number => (t <= w.t ? 0 : t >= w.end ? 1 : (t - w.t) / (w.end - w.t));

/** Index of the word being sung (or last sung) at t; −1 before the first. */
export function wordAt(words: readonly { t: number }[], t: number): number {
  return itemAt(words, t);
}

/** 0..1 through an item. */
export const itemProgress = (it: { t: number; end: number }, t: number): number => Math.max(0, Math.min(1, (t - it.t) / Math.max(1, it.end - it.t)));

/** Picks the translation to show: the requested language, else the first one. */
export function pickTranslation(list: readonly { lang: string; text: string }[], lang: string): string {
  if (!list.length) return "";
  const want = lang.trim().toLowerCase();
  const hit = want ? list.find((x) => x.lang.toLowerCase() === want || x.lang.toLowerCase().startsWith(`${want}-`)) : null;
  return (hit ?? list[0]!).text;
}

/** What the lyrics offer beyond plain lines (for showing the right toggles). */
export function layersOf(items: readonly Item[]): { translation: string[]; roman: boolean; bg: boolean; duet: boolean; words: boolean } {
  const langs = new Set<string>();
  let roman = false, bg = false, duet = false, words = false;
  for (const it of items) {
    for (const tr of it.translations) langs.add(tr.lang || "?");
    roman ||= !!it.roman;
    bg ||= !!it.bg;
    duet ||= it.side === "duet";
    words ||= !!it.words;
  }
  return { translation: [...langs], roman, bg, duet, words };
}
