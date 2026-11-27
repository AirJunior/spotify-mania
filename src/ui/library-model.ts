// Library filtering, sorting and search. Pure, so it is unit-tested.
// Sort options are offered only when the data actually has the field.

import type { LibraryItem, LibraryItemType } from "../integration/spicetify/library.ts";

export type LibraryFilter = "all" | LibraryItemType;
export type LibrarySort = "recents" | "added" | "alpha" | "creator";

export const SORT_LABELS: Record<LibrarySort, string> = {
  recents: "Recents",
  added: "Recently added",
  alpha: "Alphabetical",
  creator: "Creator",
};

export const TYPE_LABELS: Record<LibraryItemType, string> = {
  playlist: "Playlists",
  album: "Albums",
  artist: "Artists",
  show: "Podcasts",
  audiobook: "Audiobooks",
  folder: "Folders",
  collection: "Liked",
  other: "Other",
};

/** Filter chips worth showing: types present in the library, in Spotify's order. */
export function availableTypes(items: readonly LibraryItem[]): LibraryItemType[] {
  const order: LibraryItemType[] = ["playlist", "album", "artist", "show", "audiobook"];
  const present = new Set(items.map((i) => i.type));
  return order.filter((t) => present.has(t));
}

/** Sorts supported by the data in the current filter. */
export function availableSorts(items: readonly LibraryItem[]): LibrarySort[] {
  const sorts: LibrarySort[] = [];
  if (items.some((i) => i.lastPlayedAt !== null || i.addedAt !== null)) sorts.push("recents");
  if (items.some((i) => i.addedAt !== null)) sorts.push("added");
  sorts.push("alpha");
  if (items.some((i) => i.creator)) sorts.push("creator");
  return sorts;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export function queryLibrary(
  items: readonly LibraryItem[],
  opts: { filter: LibraryFilter; sort: LibrarySort; query: string },
): LibraryItem[] {
  const q = opts.query.trim().toLowerCase();
  const out = items.filter(
    (i) =>
      i.type !== "folder" &&
      (opts.filter === "all" || i.type === opts.filter) &&
      (!q || i.name.toLowerCase().includes(q) || (i.creator?.toLowerCase().includes(q) ?? false)),
  );
  const desc = (a: number | null, b: number | null) => (b ?? -Infinity) - (a ?? -Infinity);
  const byName = (a: LibraryItem, b: LibraryItem) => collator.compare(a.name, b.name);
  const cmp: Record<LibrarySort, (a: LibraryItem, b: LibraryItem) => number> = {
    recents: (a, b) => desc(a.lastPlayedAt ?? a.addedAt, b.lastPlayedAt ?? b.addedAt) || byName(a, b),
    added: (a, b) => desc(a.addedAt, b.addedAt) || byName(a, b),
    alpha: byName,
    creator: (a, b) => collator.compare(a.creator ?? "￿", b.creator ?? "￿") || byName(a, b),
  };
  // Pinned items stay on top, as in Spotify.
  return out.sort((a, b) => Number(b.pinned) - Number(a.pinned) || cmp[opts.sort](a, b));
}

// ---------- Remembered browsing choices ----------

export interface LibraryPrefs {
  filter: LibraryFilter;
  sort: LibrarySort;
  view: "list" | "grid";
}

const SORTS: readonly LibrarySort[] = ["recents", "added", "alpha", "creator"];
const FILTERS: readonly string[] = ["all", "playlist", "album", "artist", "show", "audiobook", "folder", "collection", "other"];

/** Reads saved library choices (filter, sort, view); anything invalid falls back. */
export function loadLibraryPrefs(key: string, fallback: LibraryPrefs): LibraryPrefs {
  try {
    const r = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<LibraryPrefs> | null;
    if (!r || typeof r !== "object") return { ...fallback };
    return {
      filter: typeof r.filter === "string" && FILTERS.includes(r.filter) ? r.filter : fallback.filter,
      sort: SORTS.includes(r.sort as LibrarySort) ? (r.sort as LibrarySort) : fallback.sort,
      view: r.view === "list" || r.view === "grid" ? r.view : fallback.view,
    };
  } catch {
    return { ...fallback };
  }
}

export function saveLibraryPrefs(key: string, p: LibraryPrefs): void {
  try {
    localStorage.setItem(key, JSON.stringify(p));
  } catch {
    /* not persisted */
  }
}

/**
 * The sort actually applied: the user's choice when the current items support
 * it, otherwise the first available one. The choice itself is never overwritten.
 */
export function effectiveSort(wanted: LibrarySort, available: readonly LibrarySort[]): LibrarySort {
  return available.includes(wanted) ? wanted : (available[0] ?? "alpha");
}
