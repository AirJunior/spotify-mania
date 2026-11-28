// Playback controls through Spicetify.Player (Spotify's own playback engine).

type P = {
  togglePlay?: () => void;
  next?: () => void;
  back?: () => void;
  seek?: (ms: number) => void;
  getVolume?: () => number;
  setVolume?: (v: number) => void;
  getShuffle?: () => boolean;
  toggleShuffle?: () => void;
  getRepeat?: () => number;
  toggleRepeat?: () => void;
  getHeart?: () => boolean;
  toggleHeart?: () => void;
  playUri?: (uri: string, context?: unknown, options?: unknown) => Promise<void>;
};

const player = (): P => ((globalThis as { Spicetify?: { Player?: P } }).Spicetify?.Player ?? {});
const sp = () => (globalThis as { Spicetify?: { addToQueue?: (items: { uri: string }[]) => Promise<void>; removeFromQueue?: (items: { uri: string }[]) => Promise<void> } }).Spicetify;

type LibApi = { contains?: (...uris: string[]) => Promise<unknown>; add?: (o: { uris: string[] }) => Promise<void>; remove?: (o: { uris: string[] }) => Promise<void> };
const libraryApi = (): LibApi | undefined => (globalThis as { Spicetify?: { Platform?: { LibraryAPI?: LibApi } } }).Spicetify?.Platform?.LibraryAPI;

/** Spotify context URI of the user's Liked Songs (needs the logged-in username). */
export function likedContextUri(): string | undefined {
  const user = (globalThis as { Spicetify?: { Platform?: { username?: string } } }).Spicetify?.Platform?.username;
  return user ? `spotify:user:${user}:collection` : undefined;
}

export const controls = {
  togglePlay: () => player().togglePlay?.(),
  next: () => player().next?.(),
  back: () => player().back?.(),
  seek: (ms: number) => player().seek?.(Math.max(0, Math.round(ms))),
  volume: () => player().getVolume?.() ?? 1,
  setVolume: (v: number) => player().setVolume?.(Math.max(0, Math.min(1, v))),
  shuffle: () => player().getShuffle?.() ?? false,
  toggleShuffle: () => player().toggleShuffle?.(),
  /** 0 off, 1 context, 2 track. */
  repeat: () => player().getRepeat?.() ?? 0,
  toggleRepeat: () => player().toggleRepeat?.(),
  liked: () => player().getHeart?.() ?? false,
  toggleLike: () => player().toggleHeart?.(),
  /** Plays any track, saved or not (optionally within its album/playlist context). */
  play: async (uri: string, contextUri?: string) => {
    const p = player();
    if (typeof p.playUri !== "function") throw new Error("Playback isn't available.");
    await (contextUri ? p.playUri(contextUri, {}, { skipTo: { uri } }) : p.playUri(uri));
  },
  addToQueue: async (uri: string) => {
    const f = sp()?.addToQueue;
    if (typeof f !== "function") throw new Error("Queue isn't available.");
    await f([{ uri }]);
  },
  /** Is it in Liked Songs? Null when Spotify's library API isn't available (the option is then hidden). */
  isSaved: async (uri: string): Promise<boolean | null> => {
    const api = libraryApi();
    if (!api?.contains || !api.add || !api.remove) return null;
    try {
      const r = await api.contains(uri);
      return Array.isArray(r) ? !!r[0] : !!r;
    } catch {
      return null;
    }
  },
  setSaved: async (uri: string, saved: boolean): Promise<void> => {
    const api = libraryApi();
    const f = saved ? api?.add : api?.remove;
    if (typeof f !== "function") throw new Error("Liked Songs can't be changed here.");
    await f.call(api, { uris: [uri] });
  },
  removeFromQueue: async (uri: string) => {
    const f = sp()?.removeFromQueue;
    if (typeof f === "function") await f([{ uri }]);
  },
};
