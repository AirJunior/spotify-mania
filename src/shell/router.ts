// Shell routing on top of Spotify's own history (Platform.History), so the
// mouse back/forward buttons work. Routes live in the query string of the
// app's path: /spotify-mania?v=album&uri=spotify:album:… . Native Spotify
// paths are mapped onto shell routes (see nativeToRoute).

export type Route =
  | { v: "home" }
  | { v: "search"; q?: string }
  | { v: "library" }
  | { v: "liked" }
  | { v: "album"; uri: string }
  | { v: "artist"; uri: string }
  | { v: "playlist"; uri: string }
  | { v: "queue" }
  | { v: "lyrics" }
  | { v: "play" }
  | { v: "charts" }
  | { v: "achievements" }
  | { v: "architect"; uri?: string }
  | { v: "settings" }
  | { v: "studio" }
  | { v: "diagnostics" };

export const APP_PATH = "/spotify-mania";

export function encodeRoute(r: Route): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(r)) if (v !== undefined && v !== "") p.set(k, String(v));
  return `${APP_PATH}?${p.toString()}`;
}

const VIEWS = new Set(["home", "search", "library", "liked", "album", "artist", "playlist", "queue", "lyrics", "play", "charts", "achievements", "architect", "settings", "studio", "diagnostics"]);

export function decodeRoute(search: string): Route {
  const p = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const v = p.get("v") ?? "home";
  if (!VIEWS.has(v)) return { v: "home" };
  if (v === "album" || v === "artist" || v === "playlist") {
    const uri = p.get("uri") ?? "";
    return uri.startsWith(`spotify:${v}:`) ? ({ v, uri } as Route) : { v: "home" };
  }
  if (v === "architect") {
    const uri = p.get("uri") ?? "";
    return uri.startsWith("spotify:playlist:") ? { v, uri } : { v };
  }
  if (v === "search") return { v, ...(p.get("q") ? { q: p.get("q")! } : {}) };
  return { v } as Route;
}

/** Native Spotify paths → shell routes. Null = leave native (allowed page). */
export function nativeToRoute(pathname: string): Route | null {
  const parts = pathname.split("/").filter(Boolean);
  const [a, b] = parts;
  if (a === "preferences" || a === "settings") return null; // Spotify's own settings stay native
  if ((a === "album" || a === "artist" || a === "playlist") && b) return { v: a, uri: `spotify:${a}:${b}` } as Route;
  if (a === "track" && b) return { v: "search" };
  if (a === "collection" && (b === "tracks" || !b)) return b ? { v: "liked" } : { v: "library" };
  if (a === "collection") return { v: "library" };
  if (a === "search") return { v: "search", ...(b ? { q: decodeURIComponent(b) } : {}) };
  if (a === "queue") return { v: "queue" };
  if (a === "lyrics") return { v: "lyrics" };
  return { v: "home" };
}

/** Session key the theme uses to hand a native deep link (album, artist…) to the shell. */
export const PENDING_KEY = "spotify-mania:pending-route";

/**
 * Shell navigation with its own back/forward stack. It does not depend on
 * Spotify's URL (which isn't reliable to read on every client); the theme
 * opens the shell and hands over deep links via PENDING_KEY.
 */
export class Router {
  private stack: Route[] = [{ v: "home" }];
  private index = 0;
  private readonly listeners = new Set<(r: Route) => void>();

  get route(): Route {
    return this.stack[this.index]!;
  }

  go(r: Route): void {
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(r);
    if (this.stack.length > 100) this.stack.shift();
    this.index = this.stack.length - 1;
    this.emit();
  }

  /** Changes the current entry without notifying (e.g. while typing a search). */
  replace(r: Route): void {
    this.stack[this.index] = r;
  }

  /**
   * Lyrics as a toggle: opens the lyrics page, or, when it is already open,
   * returns to the page before it (Home if there is none).
   */
  toggleLyrics(): void {
    this.toggle("lyrics");
  }

  /** Opens a page, or when it is already open goes back to the page before it (Home if none). */
  toggle(v: "lyrics" | "queue"): void {
    if (this.route.v !== v) return this.go({ v });
    if (this.index > 0) this.back();
    else this.go({ v: "home" });
  }

  back(): void {
    if (this.index > 0) (this.index--, this.emit());
  }

  forward(): void {
    if (this.index < this.stack.length - 1) (this.index++, this.emit());
  }

  /** Takes a pending deep link left by the theme, if any. */
  takePending(): Route | null {
    try {
      const raw = sessionStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(PENDING_KEY);
      return decodeRoute(encodeRoute(JSON.parse(raw) as Route).split("?")[1] ?? "");
    } catch {
      return null;
    }
  }

  subscribe(fn: (r: Route) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const l of this.listeners) l(this.route);
  }

  dispose(): void {
    this.listeners.clear();
  }

}
