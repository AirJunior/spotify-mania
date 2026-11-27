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
  removeFromQueue: async (uri: string) => {
    const f = sp()?.removeFromQueue;
    if (typeof f === "function") await f([{ uri }]);
  },
};
