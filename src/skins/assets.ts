// Skin assets: images (notes, receptors) and sounds imported by the user.
// Stored on this device only (IndexedDB, shared with background images),
// validated on import, cached once loaded. A missing asset simply falls back to
// the drawn shape or to silence; nothing breaks.

import { getAsset, imageUrl, putAsset } from "../customize/backgrounds.ts";

export const MAX_SKIN_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_SKIN_SOUND_BYTES = 1024 * 1024;
const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif)$/;
const SOUND_TYPES = /^audio\/(wav|x-wav|wave|mpeg|mp3|ogg|webm|mp4|x-m4a|aac|flac)$/;

export type AssetKind = "image" | "sound";

/** Checks a chosen file; returns an error message or null. Pure (testable). */
export function validateAsset(kind: AssetKind, type: string, size: number): string | null {
  if (kind === "image") {
    if (!IMAGE_TYPES.test(type)) return "Choose a PNG, JPEG, WebP or GIF image.";
    if (size > MAX_SKIN_IMAGE_BYTES) return "Skin images can be up to 2 MB.";
  } else {
    if (!SOUND_TYPES.test(type)) return "Choose a WAV, MP3, OGG, M4A or FLAC file.";
    if (size > MAX_SKIN_SOUND_BYTES) return "Hit sounds can be up to 1 MB (a short clip).";
  }
  if (size <= 0) return "That file is empty.";
  return null;
}

const newId = (kind: AssetKind) => `${kind === "image" ? "img" : "snd"}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Validates and stores a file; returns its asset id. Images are checked to decode. */
export async function importAsset(kind: AssetKind, file: Blob): Promise<string> {
  const err = validateAsset(kind, file.type, file.size);
  if (err) throw new Error(err);
  if (kind === "image") {
    const ok = await new Promise<boolean>((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => (URL.revokeObjectURL(url), resolve(img.naturalWidth > 0 && img.naturalWidth <= 4096 && img.naturalHeight <= 4096));
      img.onerror = () => (URL.revokeObjectURL(url), resolve(false));
      img.src = url;
    });
    if (!ok) throw new Error("That image couldn't be read (or is larger than 4096 px).");
  }
  const id = newId(kind);
  await putAsset(id, file);
  return id;
}

// ---------- Images for drawing ----------

const images = new Map<string, HTMLImageElement | null>();
const listeners = new Set<() => void>();
/** Called when a skin image finishes loading (renderers redraw their sprites). */
export function onSkinAsset(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The loaded image, or null (and starts loading it). Never throws. */
export function skinImage(id: string): HTMLImageElement | null {
  if (typeof Image === "undefined") return null;
  if (images.has(id)) {
    const img = images.get(id)!;
    return img && img.complete && img.naturalWidth ? img : null;
  }
  images.set(id, null);
  void imageUrl(id).then((url) => {
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      images.set(id, img);
      for (const f of [...listeners]) f();
    };
    img.src = url;
  });
  return null;
}

/** Waits until these images are loaded (or missing); used before a run starts. */
export async function preloadSkinImages(ids: string[], timeoutMs = 1500): Promise<void> {
  const want = ids.filter((id) => id.startsWith("img-"));
  if (!want.length) return;
  want.forEach(skinImage);
  const done = () => want.every((id) => skinImage(id) !== null);
  const t0 = Date.now();
  while (!done() && Date.now() - t0 < timeoutMs) await new Promise((r) => setTimeout(r, 50));
}

// ---------- Export / import ----------

const toDataUrl = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

/** Packs assets for an exported skin file (missing ones are left out). */
export async function packAssets(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const b = await getAsset(id);
    if (b) out[id] = await toDataUrl(b);
  }
  return out;
}

/** Restores assets from an imported skin file; returns old id → new id for the ones that were valid. */
export async function unpackAssets(packed: Record<string, unknown>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const [id, data] of Object.entries(packed)) {
    if (typeof data !== "string" || !data.startsWith("data:")) continue;
    try {
      const blob = await (await fetch(data)).blob();
      const kind: AssetKind = id.startsWith("snd-") ? "sound" : "image";
      map.set(id, await importAsset(kind, blob));
    } catch {
      /* invalid asset: the skin falls back to the drawn shape / silence */
    }
  }
  return map;
}
