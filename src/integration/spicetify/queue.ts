// Queue and playlist actions through Spotify's own client APIs (Spicetify.Platform):
//   PlayerAPI.addToQueue([{uri}])                       add to the end of your queue
//   PlayerAPI.insertIntoQueue([{uri}], {before: item})  play next (before the first queued song)
//   PlayerAPI.reorderQueue([item], {before|after: item}) move a queued song
//   PlayerAPI.removeFromQueue([item])                   remove queued songs
//   PlayerAPI.getQueue() → { queued, nextUp, … }         the queue with row ids
//   PlaylistAPI.add(uri, [uris], {after: "end"})         add to a playlist
//   PlaylistAPI.updateDetails(uri, {name})              rename a playlist
// All were confirmed in the installed Spotify (1.2.x) bundle; each is checked at
// runtime and a missing one throws a readable error (the UI hides the action).

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object";
const platform = (): Rec | null => ((globalThis as { Spicetify?: { Platform?: Rec } }).Spicetify?.Platform as Rec) ?? null;
const fn = (api: string, name: string) => {
  const a = platform()?.[api];
  return isRec(a) && typeof a[name] === "function" ? (a[name] as (...args: unknown[]) => unknown).bind(a) : null;
};

export interface QueueItem {
  uri: string;
  uid: string;
  /** Spotify's own item object (passed back to PlayerAPI unchanged). */
  raw: unknown;
}

export const queueCaps = () => ({ playNext: !!fn("PlayerAPI", "insertIntoQueue") && !!fn("PlayerAPI", "getQueue"), reorder: !!fn("PlayerAPI", "reorderQueue") && !!fn("PlayerAPI", "getQueue"), remove: !!fn("PlayerAPI", "removeFromQueue") });
export const playlistCaps = () => ({ add: !!fn("PlaylistAPI", "add"), rename: !!fn("PlaylistAPI", "updateDetails"), create: !!fn("RootlistAPI", "createPlaylist"), read: !!fn("PlaylistAPI", "getContents") });

/** Songs you queued yourself (not the rest of the album/playlist), in order. */
export function queuedItems(): QueueItem[] {
  const get = fn("PlayerAPI", "getQueue");
  if (!get) return [];
  const q = get() as Rec | null;
  const list = Array.isArray(q?.["queued"]) ? (q!["queued"] as unknown[]) : [];
  return list
    .map((x) => {
      const r = isRec(x) ? x : {};
      const uri = typeof r["uri"] === "string" ? r["uri"] : "";
      const uid = typeof r["uid"] === "string" ? r["uid"] : "";
      return uri ? { uri, uid, raw: x } : null;
    })
    .filter((x): x is QueueItem => x !== null);
}

/** The first song that will play next (queued first, else the next one in the context). */
function firstUpcoming(): unknown | null {
  const get = fn("PlayerAPI", "getQueue");
  const q = (get?.() ?? null) as Rec | null;
  for (const key of ["queued", "nextUp"]) {
    const list = q?.[key];
    if (Array.isArray(list) && list.length) return list[0];
  }
  return null;
}

/** Plays these songs right after the current one (in this order). */
export async function playNext(uris: string[]): Promise<void> {
  const insert = fn("PlayerAPI", "insertIntoQueue");
  const add = fn("PlayerAPI", "addToQueue");
  const items = uris.map((uri) => ({ uri }));
  const first = firstUpcoming();
  if (insert && first) return void (await insert(items, { before: first }));
  if (add) return void (await add(items));
  throw new Error("Spotify's queue isn't available here.");
}

export async function addToQueue(uris: string[]): Promise<void> {
  const add = fn("PlayerAPI", "addToQueue");
  if (add) return void (await add(uris.map((uri) => ({ uri }))));
  const legacy = (globalThis as { Spicetify?: { addToQueue?: (x: { uri: string }[]) => Promise<void> } }).Spicetify?.addToQueue;
  if (legacy) return legacy(uris.map((uri) => ({ uri })));
  throw new Error("Spotify's queue isn't available here.");
}

/** Moves a queued song before or after another queued song. */
export async function moveInQueue(item: QueueItem, where: { before: QueueItem } | { after: QueueItem }): Promise<void> {
  const f = fn("PlayerAPI", "reorderQueue");
  if (!f) throw new Error("Reordering the queue isn't available in this Spotify version.");
  await f([item.raw], "before" in where ? { before: where.before.raw } : { after: where.after.raw });
}

export async function removeQueued(items: QueueItem[]): Promise<void> {
  const f = fn("PlayerAPI", "removeFromQueue");
  if (!f) throw new Error("Removing from the queue isn't available in this Spotify version.");
  await f(items.map((i) => i.raw));
}

export async function addToPlaylist(playlistUri: string, uris: string[]): Promise<void> {
  const f = fn("PlaylistAPI", "add");
  if (!f) throw new Error("Adding to playlists isn't available in this Spotify version.");
  for (let i = 0; i < uris.length; i += 100) await f(playlistUri, uris.slice(i, i + 100), { after: "end" });
}

export async function renamePlaylist(playlistUri: string, name: string): Promise<void> {
  const f = fn("PlaylistAPI", "updateDetails");
  if (!f) throw new Error("Renaming isn't available in this Spotify version.");
  if (!name.trim()) throw new Error("A playlist needs a name.");
  await f(playlistUri, { name: name.trim() });
}

/** Can you add to / reorder this playlist? Null when Spotify doesn't say. Cached for a minute. */
const editCache = new Map<string, { at: number; v: boolean | null }>();
export async function canEditPlaylist(uri: string): Promise<boolean | null> {
  const hit = editCache.get(uri);
  if (hit && Date.now() - hit.at < 60000) return hit.v;
  const f = fn("PlaylistAPI", "getMetadata");
  let v: boolean | null = null;
  if (f) {
    try {
      const m = (await f(uri)) as Rec;
      const meta = isRec(m["metadata"]) ? (m["metadata"] as Rec) : m;
      const perms = isRec(meta["permissions"]) ? (meta["permissions"] as Rec) : null;
      if (perms && typeof perms["canEditItems"] === "boolean") v = perms["canEditItems"] as boolean;
      else if (typeof meta["isOwnedBySelf"] === "boolean") v = meta["isOwnedBySelf"] as boolean;
    } catch {
      v = null;
    }
  }
  editCache.set(uri, { at: Date.now(), v });
  return v;
}
