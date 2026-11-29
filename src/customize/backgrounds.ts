// Background layers for the client and individual screens. One extensible
// layer element per host: fill (solid / gradient / local image / album art /
// animated preset), optional particles, a dim overlay, and optional parallax
// and music reaction. Local images live in IndexedDB on this device only.

import { getLook, layerFor, subscribeLook, type BgLook, type Scope } from "./look.ts";

const DB = "spotify-mania-assets";
const STORE = "images";
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("Image storage isn't available here."));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Couldn't open image storage."));
  });
}

/** Stores a user-chosen image (never uploaded). Returns its id. */
export async function storeImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) throw new Error("Choose a PNG, JPEG, WebP, GIF or AVIF image.");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("That image is larger than 12 MB.");
  const id = `img-${Date.now().toString(36)}`;
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(file, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Couldn't save the image."));
  });
  return id;
}

const urls = new Map<string, Promise<string | null>>();
/** Object URL for a stored image (cached), or null if it's gone. */
export function imageUrl(id: string): Promise<string | null> {
  let p = urls.get(id);
  if (!p) {
    p = db()
      .then(
        (d) =>
          new Promise<string | null>((resolve) => {
            const req = d.transaction(STORE).objectStore(STORE).get(id);
            req.onsuccess = () => resolve(req.result instanceof Blob ? URL.createObjectURL(req.result) : null);
            req.onerror = () => resolve(null);
          }),
      )
      .catch(() => null);
    urls.set(id, p);
  }
  return p;
}

/** CSS background for the fill (image URLs are set separately). */
function fillCss(bg: BgLook): string {
  switch (bg.kind) {
    case "solid":
      return bg.color;
    case "gradient":
      return `linear-gradient(${bg.angle}deg, ${bg.color}, ${bg.color2})`;
    case "album":
      return `var(--sm-np-art, none) center / cover no-repeat, ${bg.color}`;
    default:
      return bg.color;
  }
}

/**
 * Mounts (and keeps updated) the background layer for `scope` inside `host`.
 * With onlyWhenOverridden, nothing is drawn unless that screen has its own
 * background (otherwise the client background behind it shows through).
 */
export function mountBackground(host: HTMLElement, scope: Scope, onlyWhenOverridden = false): () => void {
  const layer = document.createElement("div");
  layer.className = "sm-bg-layer";
  layer.setAttribute("aria-hidden", "true");
  const fill = document.createElement("div");
  fill.className = "sm-bg-fill";
  const particles = document.createElement("div");
  particles.className = "sm-bg-particles";
  const dim = document.createElement("div");
  dim.className = "sm-bg-dim";
  layer.append(fill, particles, dim);
  host.prepend(layer);
  host.classList.add("has-bg-host");

  let px = 0;
  let py = 0;
  let raf = 0;
  const onMove = (e: PointerEvent) => {
    const r = host.getBoundingClientRect();
    px = (e.clientX - r.left) / Math.max(1, r.width) - 0.5;
    py = (e.clientY - r.top) / Math.max(1, r.height) - 0.5;
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      fill.style.translate = `${(-px * 24).toFixed(1)}px ${(-py * 16).toFixed(1)}px`;
      particles.style.translate = `${(-px * 48).toFixed(1)}px ${(-py * 32).toFixed(1)}px`;
    });
  };
  let parallaxOn = false;
  let token = 0;

  const render = () => {
    const look = getLook();
    const layerInfo = layerFor(look, scope);
    const bg = layerInfo.bg;
    const own = scope !== "global" && layerInfo.overridden && look.screens[scope as Exclude<Scope, "global">]?.bg?.kind !== undefined;
    const show = bg.kind !== "theme" && (!onlyWhenOverridden || own);
    layer.hidden = !show;
    host.classList.toggle("has-custom-bg", show);
    if (!show) return;
    layer.dataset["kind"] = bg.kind;
    layer.dataset["anim"] = bg.animated;
    layer.classList.toggle("is-reactive", bg.reactive);
    fill.style.background = fillCss(bg);
    fill.style.filter = bg.blur ? `blur(${bg.blur}px)` : "";
    fill.style.inset = bg.blur || bg.parallax ? `-${Math.max(bg.blur * 2, 30)}px` : "0";
    dim.style.background = `rgba(6, 4, 14, ${bg.dim})`;
    particles.hidden = !bg.particles;
    if (bg.kind === "image" && bg.imageId) {
      const t = ++token;
      void imageUrl(bg.imageId).then((url) => {
        if (t !== token) return;
        fill.style.background = url ? `url("${url}") center / cover no-repeat, ${bg.color}` : bg.color;
      });
    }
    const wantParallax = bg.parallax && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (wantParallax !== parallaxOn) {
      parallaxOn = wantParallax;
      if (wantParallax) host.addEventListener("pointermove", onMove, { passive: true });
      else {
        host.removeEventListener("pointermove", onMove);
        fill.style.translate = particles.style.translate = "";
      }
    }
  };

  render();
  const unsub = subscribeLook(render);
  return () => {
    unsub();
    host.removeEventListener("pointermove", onMove);
    if (raf) cancelAnimationFrame(raf);
    layer.remove();
    host.classList.remove("has-bg-host", "has-custom-bg");
  };
}

/** Stores any blob under an id (skin images and sounds share this device-only store). */
export async function putAsset(id: string, blob: Blob): Promise<void> {
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Couldn't save the file."));
  });
  urls.delete(id);
}

/** The stored blob, or null if it's gone (or storage isn't available). */
export async function getAsset(id: string): Promise<Blob | null> {
  try {
    const d = await db();
    return await new Promise<Blob | null>((resolve) => {
      const req = d.transaction(STORE).objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
