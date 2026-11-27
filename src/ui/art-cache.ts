// Remembers album-art URLs of Spotify tracks seen anywhere in the app (playlist
// rows, now playing), so charts can show their song's artwork. Charts don't
// store artwork themselves. Local only; capped; any storage failure is ignored.

const KEY = "spotify-mania:art-cache";
const MAX = 3000;
let mem: Map<string, string> | null = null;
/** Spotify CDN URLs, or small inline images (placeholder covers). */
const okUrl = (u: string) => u.startsWith("https://") ||(u.startsWith("data:image/") && u.length <= 8000);
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function load(): Map<string, string> {
  if (mem) return mem;
  mem = new Map();
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) for (const p of raw) if (Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "string" && okUrl(p[1])) mem.set(p[0], p[1]);
  } catch {
    /* start empty */
  }
  return mem;
}

export function rememberArt(uri: string | null | undefined, url: string | null | undefined): void {
  if (!uri || !url || !okUrl(url)) return;
  const m = load();
  if (m.get(uri) === url) return;
  m.delete(uri);
  m.set(uri, url);
  while (m.size > MAX) m.delete(m.keys().next().value!);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify([...m]));
    } catch {
      /* not persisted */
    }
  }, 500);
}

export function artFor(uri: string | null | undefined): string | null {
  return uri ? (load().get(uri) ?? null) : null;
}
