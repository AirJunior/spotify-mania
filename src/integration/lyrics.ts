// Lyrics: a small provider architecture with ordered fallback, retry and
// caching, plus LRC / enhanced-LRC parsing.
//
// Providers (in the user's order, each can be turned off):
// - Spotify: the lyrics Spotify's own client shows for this exact track
//   (Spicetify.CosmosAsync → spclient color-lyrics, the same request the
//   Spotify app makes for the logged-in user). Keyed by track id, so it can't
//   be the wrong song. Line-synced or unsynced.
// - AMLL TTML DB (https://github.com/amll-dev/amll-ttml-db, CC0-1.0): a
//   community-made database of word-by-word timed lyrics, indexed by Spotify
//   track id (exact match). Fetched per track from GitHub's raw file host.
// - LRCLIB (https://lrclib.net): free public database. Exact lookup by title,
//   artist, album and duration; otherwise a search with strict matching
//   (title, artist and duration must agree). Some entries are "enhanced LRC"
//   with real per-word timestamps.
//
// No scraping, no tokens, no unofficial mirrors. Word-level timing is only
// reported when a source actually provides it.

export interface LyricWord {
  /** Start time (ms). */
  t: number;
  /** End time (ms), when the source gives one (TTML). */
  end?: number;
  /** Text including any trailing space. */
  text: string;
}

/** A secondary vocal (background vocals) attached to a line. */
export interface LyricVocal {
  t: number;
  end?: number;
  text: string;
  words?: LyricWord[];
}

export interface LyricLine {
  t: number; // ms
  /** End time (ms), when the source gives one (TTML). */
  end?: number;
  text: string;
  /** Real word timings (enhanced LRC, TTML); absent for line-synced lyrics. */
  words?: LyricWord[];
  /** Singer id from the source (TTML ttm:agent), e.g. "v1", "v2". */
  agent?: string;
  /** Background vocals sung with this line (TTML x-bg). */
  bg?: LyricVocal;
  /** Translations from the source, by language. */
  translations?: { lang: string; text: string }[];
  /** Romanisation from the source. */
  roman?: string;
}

export type SyncLevel = "word" | "line" | "none";

export interface Lyrics {
  synced: LyricLine[] | null;
  plain: string[] | null;
  instrumental: boolean;
  /** What the timing really supports. */
  sync: SyncLevel;
  /** Provider that supplied these lyrics. */
  provider: string;
}

export interface LyricsQuery {
  title: string;
  artist: string;
  album?: string | null;
  durationMs?: number;
  /** spotify:track:… (needed by the Spotify provider). */
  uri?: string | null;
}

export type ProviderId = "amll" | "spotify" | "lrclib";
export const PROVIDERS: { id: ProviderId; name: string }[] = [
  { id: "amll", name: "AMLL TTML DB" },
  { id: "spotify", name: "Spotify" },
  { id: "lrclib", name: "LRCLIB" },
];

// ---------- Parsing ----------

const STAMP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_STAMP = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const ms = (m: RegExpMatchArray) => Number(m[1]) * 60000 + Number(m[2]) * 1000 + (m[3] ? Number(m[3].padEnd(3, "0")) : 0);

/** Parses LRC ("[mm:ss.xx] line", several stamps per line) and enhanced LRC word tags ("<mm:ss.xx>word"). */
export function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(STAMP)];
    if (!stamps.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, "");
    const tags = [...body.matchAll(WORD_STAMP)];
    let words: LyricWord[] | undefined;
    if (tags.length) {
      words = [];
      for (let i = 0; i < tags.length; i++) {
        const from = tags[i]!.index! + tags[i]![0].length;
        const to = i + 1 < tags.length ? tags[i + 1]!.index! : body.length;
        const text = body.slice(from, to).replace(/\s+/g, " ");
        if (text.trim()) words.push({ t: ms(tags[i]!), text });
      }
      if (!words.length) words = undefined;
    }
    const text = body.replace(WORD_STAMP, "").replace(/\s+/g, " ").trim();
    for (const m of stamps) out.push({ t: ms(m), text, ...(words ? { words } : {}) });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Index of the line active at time t (−1 before the first line). */
export function lineAt(lines: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.t <= t) (ans = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return ans;
}

/** "Song - Remastered 2011 (feat. X)" → "Song". */
export function cleanTitle(title: string): string {
  return title.replace(/\s*[([](feat|ft|with)\.?[^)\]]*[)\]]/gi, "").replace(/\s+-\s+.*$/, "").trim() || title;
}

/** Lower-case, accents and punctuation removed, for matching. */
export const norm = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9぀-ヿ一-鿿가-힯]+/g, " ").trim();

// ---------- TTML (word-timed lyrics, as used by AMLL TTML DB) ----------

/** "01:02.345", "1:02:03.4", "62.345s" or "62.345" → ms. NaN when unreadable. */
export function ttmlTime(v: string | undefined): number {
  if (!v) return NaN;
  const s = v.trim();
  if (/^[\d.]+s$/.test(s)) return Math.round(parseFloat(s) * 1000);
  const parts = s.split(":").map(Number);
  if (!parts.length || parts.some((x) => !Number.isFinite(x))) return NaN;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return Math.round(sec * 1000);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k[0] === "#") return String.fromCodePoint(k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    return ENTITIES[k] ?? "";
  });
const xmlAttr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
/** Parses the spans of one <p> (or one x-bg span): words, plain text, and nested roles. */
function parseSpans(body: string): { words: LyricWord[]; text: string; bg: LyricVocal | null; translations: { lang: string; text: string }[]; roman: string } {
  const words: LyricWord[] = [];
  let text = "";
  let bg: LyricVocal | null = null;
  const translations: { lang: string; text: string }[] = [];
  let roman = "";
  // Walk tokens; role spans (bg / translation / roman) are captured whole by depth.
  const re = /<(\/?)span\b([^>]*?)(\/?)>|([^<]+)|<[^>]*>/g;
  const stack: { role: string; start: number; attrs: string }[] = [];
  let m: RegExpExecArray | null;
  let roleDepth = 0;
  while ((m = re.exec(body))) {
    if (m[4] !== undefined) {
      if (roleDepth) continue;
      const chunk = decodeXml(m[4]);
      text += chunk;
      if (words.length) words[words.length - 1]!.text += chunk.replace(/\s+/g, " ");
      continue;
    }
    if (m[2] === undefined) continue;
    if (m[1] === "/") {
      const top = stack.pop();
      if (top?.role) {
        roleDepth--;
        if (!roleDepth) {
          const inner = body.slice(top.start, m.index);
          if (top.role === "x-bg") {
            const sub = parseSpans(inner);
            const timed = sub.words.filter((w) => w.text.trim());
            const bt = ttmlTime(xmlAttr(top.attrs, "begin"));
            const be = ttmlTime(xmlAttr(top.attrs, "end"));
            const t0 = Number.isFinite(bt) ? bt : (timed[0]?.t ?? NaN);
            const clean = sub.text.replace(/\s+/g, " ").trim().replace(/^\((.*)\)$/, "$1");
            if (clean && Number.isFinite(t0)) bg = { t: t0, ...(Number.isFinite(be) ? { end: be } : {}), text: clean, ...(timed.length ? { words: timed.map((w, i) => (i === 0 ? { ...w, text: w.text.replace(/^\(/, "") } : i === timed.length - 1 ? { ...w, text: w.text.replace(/\)(\s*)$/, "$1") } : w)) } : {}) };
            if (sub.translations.length) translations.push(...sub.translations);
          } else {
            const plain = decodeXml(inner.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
            if (plain && top.role === "x-translation") translations.push({ lang: xmlAttr(top.attrs, "xml:lang") ?? "", text: plain });
            if (plain && top.role === "x-roman") roman = roman ? `${roman} ${plain}` : plain;
          }
        }
      }
      continue;
    }
    if (m[3] === "/") continue;
    const role = xmlAttr(m[2], "ttm:role") ?? "";
    const isRole = role === "x-bg" || role === "x-translation" || role === "x-roman";
    if (roleDepth || isRole) {
      stack.push({ role: !roleDepth && isRole ? role : "", start: re.lastIndex, attrs: m[2] });
      if (!roleDepth && isRole) roleDepth = 1;
      else if (roleDepth) {
        // nested span inside a role span: track depth with an empty marker
        stack[stack.length - 1]!.role = "";
      }
      continue;
    }
    stack.push({ role: "", start: re.lastIndex, attrs: m[2] });
    const wt = ttmlTime(xmlAttr(m[2], "begin"));
    const we = ttmlTime(xmlAttr(m[2], "end"));
    if (Number.isFinite(wt)) words.push({ t: wt, ...(Number.isFinite(we) ? { end: we } : {}), text: "" });
  }
  return { words, text, bg, translations, roman };
}

/** Translations / romanisations given in the TTML head (Apple-style), keyed by line id. */
function headLayers(xml: string): { tr: Map<string, { lang: string; text: string }[]>; ro: Map<string, string> } {
  const tr = new Map<string, { lang: string; text: string }[]>();
  const ro = new Map<string, string>();
  for (const block of xml.matchAll(/<(translation|transliteration)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const lang = xmlAttr(block[2]!, "xml:lang") ?? "";
    for (const t of block[3]!.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
      const key = xmlAttr(t[1]!, "for");
      const text = decodeXml(t[2]!.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
      if (!key || !text) continue;
      if (block[1] === "translation") tr.set(key, [...(tr.get(key) ?? []), { lang, text }]);
      else ro.set(key, text);
    }
  }
  return { tr, ro };
}

/**
 * Parses TTML lyrics: one line per <p>, one word (or syllable) per timed
 * <span>, with each word's end time. Keeps what the source provides:
 * background vocals (x-bg), the singer (ttm:agent), translations and
 * romanisation (inline roles or the Apple-style head). Nothing is invented.
 */
export function parseTtml(xml: string): LyricLine[] {
  const out: LyricLine[] = [];
  const head = headLayers(xml);
  // A lone <span> between </p> and <p> isn't a line; only <p> elements count.
  for (const pm of xml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
    const t = ttmlTime(xmlAttr(pm[1]!, "begin"));
    if (!Number.isFinite(t)) continue;
    const e = ttmlTime(xmlAttr(pm[1]!, "end"));
    const agent = xmlAttr(pm[1]!, "ttm:agent");
    const key = xmlAttr(pm[1]!, "itunes:key");
    const p = parseSpans(pm[2]!);
    const timed = p.words.filter((w) => w.text.trim());
    const translations = [...p.translations, ...(key ? (head.tr.get(key) ?? []) : [])];
    const roman = p.roman || (key ? (head.ro.get(key) ?? "") : "");
    out.push({
      t,
      ...(Number.isFinite(e) ? { end: e } : {}),
      text: p.text.replace(/\s+/g, " ").trim(),
      ...(timed.length ? { words: timed } : {}),
      ...(agent ? { agent } : {}),
      ...(p.bg ? { bg: p.bg } : {}),
      ...(translations.length ? { translations } : {}),
      ...(roman ? { roman } : {}),
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

function syncOf(lines: LyricLine[] | null): SyncLevel {
  if (!lines?.length) return "none";
  const sung = lines.filter((l) => l.text.trim() && l.text.trim() !== "♪");
  return sung.length && sung.every((l) => l.words?.length) ? "word" : "line";
}

// ---------- Providers ----------

type Fetch = typeof fetch;
type Cosmos = { get(url: string): Promise<unknown> };

/** Spotify's own lyrics for this track (only inside Spotify). Null when it has none. */
async function spotifyProvider(q: LyricsQuery, cosmos: Cosmos | null): Promise<Lyrics | null> {
  const id = /^spotify:track:([A-Za-z0-9]{22})$/.exec(q.uri ?? "")?.[1];
  if (!id || !cosmos) return null;
  let body: { lyrics?: { syncType?: string; lines?: { startTimeMs?: string; words?: string }[] } } | null;
  try {
    body = (await cosmos.get(`https://spclient.wg.spotify.com/color-lyrics/v2/track/${id}?format=json&vocalRemoval=false&market=from_token`)) as typeof body;
  } catch {
    return null; // 404 = no lyrics for this track; other failures fall through to the next provider
  }
  const ly = body?.lyrics;
  if (!ly?.lines?.length) return null;
  if (ly.syncType === "LINE_SYNCED") {
    const synced = ly.lines.map((l) => ({ t: Number(l.startTimeMs) || 0, text: (l.words ?? "").trim() })).sort((a, b) => a.t - b.t);
    return { synced, plain: synced.map((l) => l.text), instrumental: false, sync: "line", provider: "Spotify" };
  }
  return { synced: null, plain: ly.lines.map((l) => (l.words ?? "").trim()), instrumental: false, sync: "none", provider: "Spotify" };
}

const AMLL = "https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/spotify-lyrics";

/** Word-timed lyrics from AMLL TTML DB for this exact Spotify track. Null when the database has none. */
async function amllProvider(q: LyricsQuery, fetchFn: Fetch): Promise<Lyrics | null> {
  const id = /^spotify:track:([A-Za-z0-9]{22})$/.exec(q.uri ?? "")?.[1];
  if (!id) return null;
  const res = await fetchFn(`${AMLL}/${id}.ttml`);
  if (!res.ok) {
    if (res.status >= 500) throw new Error(`AMLL ${res.status}`);
    return null; // 404: not in the database
  }
  const synced = parseTtml(await res.text());
  if (!synced.length) return null;
  return { synced, plain: synced.map((l) => l.text), instrumental: false, sync: syncOf(synced), provider: "AMLL TTML DB" };
}

type LrcRecord = { trackName?: string; artistName?: string; syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean; duration?: number };
const LRCLIB = "https://lrclib.net/api";

function fromLrclib(r: LrcRecord): Lyrics {
  const parsed = r.syncedLyrics ? parseLrc(r.syncedLyrics) : null;
  const synced = parsed && parsed.length ? parsed : null;
  return { synced, plain: r.plainLyrics ? r.plainLyrics.split(/\r?\n/) : null, instrumental: r.instrumental === true, sync: syncOf(synced), provider: "LRCLIB" };
}

/** Version markers that change the lyrics or their timing (remasters don't). */
const VERSION_TAGS: [string, RegExp][] = [
  ["live", /\blive\b|\bunplugged\b/],
  ["remix", /\bremix\b|\b[a-z]+ mix\b|\bmix\)/],
  ["acoustic", /\bacoustic\b/],
  ["instrumental", /\binstrumental\b|\bkaraoke\b|\boff vocal\b/],
  ["demo", /\bdemo\b/],
  ["speed", /\bsped up\b|\bslowed\b|\bnightcore\b|\breverb\b/],
  ["cover", /\bcover\b/],
];
/** Which version markers a title carries ("Song - Live at Wembley" → {live}). */
export function versionTags(title: string): Set<string> {
  const t = title.toLowerCase();
  return new Set(VERSION_TAGS.filter(([, re]) => re.test(t)).map(([k]) => k));
}

/** Does a search result really belong to this song? (Missing fields aren't held against it.) */
export function lrclibMatches(r: LrcRecord, q: LyricsQuery): boolean {
  const target = (q.durationMs ?? 0) / 1000;
  if (target && r.duration && Math.abs(r.duration - target) > 3) return false;
  // A live / remix / acoustic … version must match the version playing (and the other way round).
  if (r.trackName) {
    const a = versionTags(r.trackName);
    const b = versionTags(q.title);
    if (a.size !== b.size || [...a].some((x) => !b.has(x))) return false;
  }
  if (r.trackName) {
    const a = norm(cleanTitle(r.trackName));
    const b = norm(cleanTitle(q.title));
    if (a !== b && !a.startsWith(b) && !b.startsWith(a)) return false;
  }
  if (r.artistName) {
    const ra = norm(r.artistName);
    const first = norm(q.artist.split(",")[0]!);
    if (first && !ra.includes(first) && !first.includes(ra)) return false;
  }
  return true;
}

async function lrclibProvider(q: LyricsQuery, fetchFn: Fetch): Promise<Lyrics | null> {
  const artist = q.artist.split(",")[0]!.trim();
  if (q.album && q.durationMs) {
    const url = `${LRCLIB}/get?track_name=${encodeURIComponent(q.title)}&artist_name=${encodeURIComponent(artist)}&album_name=${encodeURIComponent(q.album)}&duration=${Math.round(q.durationMs / 1000)}`;
    const res = await fetchFn(url); // simple GET: no custom headers, so no CORS preflight
    if (res.ok) return fromLrclib((await res.json()) as LrcRecord);
    if (res.status >= 500) throw new Error(`LRCLIB ${res.status}`);
  }
  const url = `${LRCLIB}/search?track_name=${encodeURIComponent(cleanTitle(q.title))}&artist_name=${encodeURIComponent(artist)}`;
  const res = await fetchFn(url);
  if (!res.ok) {
    if (res.status >= 500) throw new Error(`LRCLIB ${res.status}`);
    return null;
  }
  const list = (await res.json()) as LrcRecord[];
  if (!Array.isArray(list)) return null;
  const target = (q.durationMs ?? 0) / 1000;
  const ranked = list
    .filter((r) => lrclibMatches(r, q))
    .sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) || Math.abs((a.duration ?? 0) - target) - Math.abs((b.duration ?? 0) - target));
  return ranked[0] ? fromLrclib(ranked[0]) : null;
}

// ---------- Orchestration: order, fallback, retry, cache ----------

export interface FetchLyricsOptions {
  /** Enabled providers, in priority order. */
  order?: ProviderId[];
  cosmos?: Cosmos | null;
  /** Skip the cache (the "Retry" button). */
  fresh?: boolean;
}

export const DEFAULT_ORDER: ProviderId[] = ["amll", "spotify", "lrclib"];
export type LyricsResult = Lyrics | null;
const memo = new Map<string, Promise<LyricsResult>>();
const STORE_KEY = "spotify-mania:lyrics-cache-v2";
const MAX_STORED = 60;
const FOUND_TTL = 30 * 24 * 3600_000;
const MISSING_TTL = 24 * 3600_000;

type Stored = Record<string, { at: number; v: Lyrics | null }>;
function readStore(): Stored {
  try {
    return (JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) ?? "{}") as Stored) ?? {};
  } catch {
    return {};
  }
}
function writeStore(key: string, v: Lyrics | null): void {
  try {
    const s = readStore();
    s[key] = { at: Date.now(), v };
    const keys = Object.keys(s).sort((a, b) => s[b]!.at - s[a]!.at);
    for (const k of keys.slice(MAX_STORED)) delete s[k];
    globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: memory cache still works */
  }
}

/** Retries once after a short pause on network/server errors. */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    await new Promise((r) => setTimeout(r, 700));
    return fn();
  }
}

const defaultCosmos = (): Cosmos | null => (globalThis as { Spicetify?: { CosmosAsync?: Cosmos } }).Spicetify?.CosmosAsync ?? null;

/**
 * Lyrics for a song: tries providers in order and prefers the best timing
 * (word > line > unsynced). Results, including "none found", are cached.
 * Resolves null when nothing matched; never throws.
 */
export function fetchLyrics(q: LyricsQuery, fetchFn: Fetch = fetch, opts: FetchLyricsOptions = {}): Promise<LyricsResult> {
  const order = opts.order ?? DEFAULT_ORDER;
  const key = `${q.uri ?? ""}|${q.title}|${q.artist.split(",")[0]!.trim()}|${q.album ?? ""}|${Math.round((q.durationMs ?? 0) / 1000)}|${order.join(">")}`;
  if (!opts.fresh) {
    const hit = memo.get(key);
    if (hit) return hit;
    const stored = readStore()[key];
    if (stored && Date.now() - stored.at < (stored.v ? FOUND_TTL : MISSING_TTL)) {
      const p = Promise.resolve(stored.v);
      memo.set(key, p);
      return p;
    }
  }
  const cosmos = opts.cosmos === undefined ? defaultCosmos() : opts.cosmos;
  const p = (async () => {
    let best: Lyrics | null = null;
    let failures = 0;
    for (const id of order) {
      let got: Lyrics | null = null;
      try {
        got = id === "spotify" ? await spotifyProvider(q, cosmos) : id === "amll" ? await withRetry(() => amllProvider(q, fetchFn)) : await withRetry(() => lrclibProvider(q, fetchFn));
      } catch {
        failures++;
        continue;
      }
      if (!got) continue;
      if (!best || rank(got) > rank(best)) best = got;
      if (got.sync !== "none") break; // timed lyrics found; unsynced ones keep looking for better
    }
    try {
      globalThis.localStorage?.removeItem("spotify-mania:lyrics-cache"); // the old cache (before v2)
    } catch {
      /* ignore */
    }
    // Don't cache "nothing" when every provider failed (offline): try again next time.
    if (best || failures < order.length) writeStore(key, best);
    else memo.delete(key);
    return best;
  })();
  memo.set(key, p);
  if (memo.size > 40) memo.delete(memo.keys().next().value!); // recent songs only; older ones come from storage
  return p;
}

const rank = (l: Lyrics) => (l.sync === "word" ? 3 : l.sync === "line" ? 2 : l.instrumental ? 1.5 : 1);
