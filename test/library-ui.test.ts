import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeLibraryItem, toMs, uriToPath, type LibraryItem } from "../src/integration/spicetify/library.ts";
import { availableSorts, availableTypes, queryLibrary } from "../src/ui/library-model.ts";
import { extractPreviewUrl } from "../src/integration/spicetify/preview-source.ts";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings/settings.ts";

const item = (p: Partial<LibraryItem> & { name: string; type: LibraryItem["type"] }): LibraryItem => ({
  uri: `spotify:${p.type}:${p.name}`,
  creator: null,
  imageUrl: null,
  addedAt: null,
  lastPlayedAt: null,
  pinned: false,
  ...p,
});

const lib = [
  item({ name: "Zed Mix", type: "playlist", creator: "me", addedAt: 3, lastPlayedAt: 50 }),
  item({ name: "alpha album", type: "album", creator: "Band", addedAt: 9 }),
  item({ name: "Beta", type: "artist", addedAt: 1, lastPlayedAt: 99 }),
  item({ name: "Chill", type: "playlist", creator: "Spotify", addedAt: 5, pinned: true }),
  item({ name: "Folder", type: "folder" }),
];

describe("library model", () => {
  it("filters by type and hides folders", () => {
    assert.deepEqual(queryLibrary(lib, { filter: "playlist", sort: "alpha", query: "" }).map((i) => i.name), ["Chill", "Zed Mix"]);
    assert.equal(queryLibrary(lib, { filter: "all", sort: "alpha", query: "" }).length, 4);
  });
  it("sorts with pinned first, by the chosen field", () => {
    assert.deepEqual(queryLibrary(lib, { filter: "all", sort: "alpha", query: "" }).map((i) => i.name), ["Chill", "alpha album", "Beta", "Zed Mix"]);
    assert.deepEqual(queryLibrary(lib, { filter: "all", sort: "added", query: "" }).map((i) => i.name), ["Chill", "alpha album", "Zed Mix", "Beta"]);
    assert.deepEqual(queryLibrary(lib, { filter: "all", sort: "recents", query: "" }).map((i) => i.name), ["Chill", "Beta", "Zed Mix", "alpha album"]);
  });
  it("search combines with the filter and matches creator", () => {
    assert.deepEqual(queryLibrary(lib, { filter: "playlist", sort: "alpha", query: "spot" }).map((i) => i.name), ["Chill"]);
    assert.deepEqual(queryLibrary(lib, { filter: "album", sort: "alpha", query: "zed" }), []);
  });
  it("offers only chips and sorts the data supports", () => {
    assert.deepEqual(availableTypes(lib), ["playlist", "album", "artist"]);
    assert.deepEqual(availableSorts([item({ name: "x", type: "artist" })]), ["alpha"]);
    assert.deepEqual(availableSorts(lib), ["recents", "added", "alpha", "creator"]);
  });
});

describe("library normalisers (items)", () => {
  it("maps Spotify library entries", () => {
    const n = normalizeLibraryItem({ type: "playlist", uri: "spotify:playlist:1", name: "P", owner: { name: "Me" }, images: [{ url: "https://i.scdn.co/image/x" }], addedAt: "2024-01-02T00:00:00Z", pinned: true });
    assert.equal(n?.type, "playlist");
    assert.equal(n?.creator, "Me");
    assert.equal(n?.addedAt, Date.parse("2024-01-02T00:00:00Z"));
    assert.equal(n?.pinned, true);
    assert.equal(normalizeLibraryItem({ uri: "spotify:user:abc:collection" })?.type, "collection");
    assert.equal(normalizeLibraryItem({ uri: "nope" }), null);
  });
  it("parses timestamps and builds page paths", () => {
    assert.equal(toMs(1700000000), 1700000000000);
    assert.equal(toMs({ milliseconds: 5e12 }), 5e12);
    assert.equal(toMs("bad"), null);
    assert.equal(uriToPath("spotify:album:abc"), "/album/abc");
    assert.equal(uriToPath("spotify:user:me:collection"), "/collection/tracks");
    assert.equal(uriToPath("spotify:weird"), null);
  });
});

describe("preview helpers", () => {
  it("extracts the preview URL for the requested track from a trackPreview response", () => {
    const res = { data: { lookup: [
      { __typename: "TrackResponseWrapper", data: { uri: "spotify:track:other", previews: { audioPreviewsV2: { items: [{ url: "https://p.scdn.co/x" }] } } } },
      { __typename: "TrackResponseWrapper", data: { uri: "spotify:track:mine", previews: { audioPreviews: { items: [{ url: "https://p.scdn.co/mp3-preview/abc" }] } } } },
    ] } };
    assert.equal(extractPreviewUrl(res, "spotify:track:mine"), "https://p.scdn.co/mp3-preview/abc");
    assert.equal(extractPreviewUrl(res, "spotify:track:none"), null);
    assert.equal(extractPreviewUrl({ data: { lookup: [{ data: { uri: "spotify:track:mine", previews: {} } }] } }, "spotify:track:mine"), null);
    assert.equal(extractPreviewUrl(null, "x"), null);
  });
});

describe("settings: bindings and previews", () => {
  it("keeps valid bindings and rejects duplicates or reserved keys", () => {
    assert.deepEqual(sanitizeSettings({ bindings: ["KeyA", "KeyS", "KeyK", "KeyL"] }).bindings, ["KeyA", "KeyS", "KeyK", "KeyL"]);
    assert.deepEqual(sanitizeSettings({ bindings: ["KeyA", "KeyA", "KeyK", "KeyL"] }).bindings, DEFAULT_SETTINGS.bindings);
    assert.deepEqual(sanitizeSettings({ bindings: ["Escape", "KeyS", "KeyK", "KeyL"] }).bindings, DEFAULT_SETTINGS.bindings);
    assert.equal(sanitizeSettings({ hoverPreviews: "loud" }).hoverPreviews, "always");
    assert.equal(sanitizeSettings({ previewVolume: 4 }).previewVolume, 1);
  });
});
