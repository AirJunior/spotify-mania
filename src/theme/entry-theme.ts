// Spotify Mania theme script (built to dist/theme/SpotifyMania/theme.js).
// Feeds the current album art to the theme CSS and adds hover previews to
// Spotify's own track lists. It does not rebuild Spotify's pages.

import { spotifyImageToUrl } from "../integration/spicetify/probe-analysis.ts";
import { spotifyPreviewEnv, wireSpotifyPreviewStops } from "../integration/spicetify/preview-source.ts";
import { getPreviewPlayer } from "../preview/preview-player.ts";
import { installErrorCollector } from "../app/diagnostics.ts";
import { startBootScreen } from "./boot-screen.ts";
import { startDurableStorage } from "../platform/durable.ts";

import { APP_PATH as SHELL_PATH, PENDING_KEY, nativeToRoute } from "../shell/router.ts";

const ROW = ".main-trackList-trackListRow";
const MODE_KEY = "spotify-mania:ui-mode";
const APP_PATH = SHELL_PATH;
type UiMode = "mania" | "regular";

/** Spotify Mania mode is the default; "regular" is an explicit opt-out. */
function readMode(): UiMode {
  try {
    return localStorage.getItem(MODE_KEY) === "regular" ? "regular" : "mania";
  } catch {
    return "mania";
  }
}

function applyModeClass(mode: UiMode): void {
  const root = document.documentElement;
  root.classList.toggle("smania-theme", mode === "mania");
  root.classList.toggle("smania-regular", mode === "regular");
}

// Set the class before anything renders so the regular UI never flashes.
applyModeClass(readMode());

// Startup screen (spotify!mania mode only; once per launch/reload).
if (readMode() === "mania") {
  try {
    startBootScreen();
  } catch {
    document.documentElement.classList.remove("smania-booting"); // never leave Spotify hidden
  }
}

/** A native row's track URI, when the row links to its track page. */
function trackUriFromRow(row: Element): string | null {
  const href = row.querySelector('a[href*="/track/"]')?.getAttribute("href") ?? "";
  const id = /\/track\/([0-9A-Za-z]{22})/.exec(href)?.[1];
  return id ? `spotify:track:${id}` : null;
}

function boot(): void {
  const S = (window as { Spicetify?: typeof Spicetify }).Spicetify;
  if (!S?.Player || typeof S.Player.addEventListener !== "function" || !S.Platform?.History) {
    setTimeout(boot, 300);
    return;
  }
  installErrorCollector();
  const root = document.documentElement;
  type HistoryLike = { push?: (p: string) => void; listen?: (fn: () => void) => unknown; location?: { pathname?: string } };
  // Look History up on every use: Spicetify.Platform can exist before its History is ready.
  const hist = (): HistoryLike | undefined => (window as { Spicetify?: { Platform?: { History?: HistoryLike } } }).Spicetify?.Platform?.History;
  let mode = readMode();
  let btn: { label: string; element?: HTMLElement } | null = null;

  // Spotify Mania mode: every native page is routed into the Spotify Mania
  // shell (albums, artists, playlists, search…). Only Spotify's own settings
  // stay native, with a way back.
  const back = document.createElement("button");
  back.className = "smania-native-back";
  back.textContent = "← Spotify Mania";
  back.hidden = true;
  back.addEventListener("click", () => openShell());
  document.body.append(back);

  // The shell is "open" when its DOM is present: reliable whatever the URL reads.
  const shellOpen = () => !!document.querySelector(".sm-shell");
  const currentPath = () => hist()?.location?.pathname || window.location.pathname || "/";
  const openShell = () => {
    try {
      hist()?.push?.(APP_PATH);
    } catch {
      /* retried by the periodic check */
    }
  };
  let lastAttempt = 0;
  let lastPath = "";
  const check = () => {
    const saved = readMode();
    if (saved !== mode) setMode(saved, false);
    if (mode !== "mania") {
      back.hidden = true;
      return;
    }
    const open = shellOpen();
    const path = currentPath();
    const allowedNative = nativeToRoute(path) === null; // Spotify's own settings
    back.hidden = open || !allowedNative;
    if (open || allowedNative) {
      lastPath = path;
      return;
    }
    // A native page was opened: remember where it pointed so the shell shows it.
    if (path !== lastPath) {
      lastPath = path;
      const r = nativeToRoute(path);
      if (r && r.v !== "home") {
        try {
          sessionStorage.setItem(PENDING_KEY, JSON.stringify(r));
        } catch {
          /* ignore */
        }
      }
    }
    if (Date.now() - lastAttempt > 1200) {
      lastAttempt = Date.now();
      openShell();
    }
  };
  if (typeof hist()?.listen === "function") hist()!.listen!(() => setTimeout(check, 0));
  S.Player.addEventListener("appchange", () => setTimeout(check, 0));
  setInterval(check, 400);
  check();

  // One top-bar toggle switches between Spotify Mania and the regular Spotify UI.
  const labelFor = (m: UiMode) => (m === "mania" ? "Switch to regular Spotify UI" : "Switch to Spotify Mania");
  const icon =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><rect x="1" y="1" width="2" height="14" opacity=".45"/><rect x="5" y="1" width="2" height="14" opacity=".45"/><rect x="9" y="1" width="2" height="14" opacity=".45"/><rect x="13" y="1" width="2" height="14" opacity=".45"/><rect x="0" y="11" width="16" height="2"/></svg>';
  /** The single mode switch (top-bar button, the shell's Classic Spotify button, saved changes). */
  function setMode(next: UiMode, navigate: boolean): void {
    mode = next;
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* not persisted */
    }
    applyModeClass(next);
    back.hidden = true;
    if (btn) {
      btn.label = labelFor(next);
      btn.element?.classList.toggle("smania-mode-regular", next === "regular");
    }
    if (navigate) hist()?.push?.(next === "mania" ? APP_PATH : "/");
  }
  window.addEventListener("smania:set-mode", (e) => {
    const next = (e as CustomEvent<UiMode>).detail;
    if (next === "mania" || next === "regular") setMode(next, true);
  });
  if (typeof S.Topbar?.Button === "function") {
    btn = new S.Topbar.Button(labelFor(mode), icon, () => setMode(mode === "mania" ? "regular" : "mania", true));
    btn.element?.classList.toggle("smania-mode-regular", mode === "regular");
  }

  const setArt = () => {
    const meta = (S.Player.data?.item?.metadata ?? {}) as Partial<Record<string, string>>;
    const url = spotifyImageToUrl(meta["image_xlarge_url"]) ?? spotifyImageToUrl(meta["image_large_url"]) ?? spotifyImageToUrl(meta["image_url"]);
    root.style.setProperty("--sm-art", url ? `url("${url}")` : "none");
  };
  S.Player.addEventListener("songchange", setArt);
  setArt();

  const player = getPreviewPlayer(spotifyPreviewEnv);
  wireSpotifyPreviewStops(player);
  let hovered: Element | null = null;
  document.addEventListener(
    "pointerover",
    (e) => {
      const row = (e.target as Element | null)?.closest?.(ROW) ?? null;
      if (row === hovered) return;
      if (hovered) player.leave();
      hovered = row;
      const uri = row ? trackUriFromRow(row) : null;
      if (row && uri) player.hover(uri, row);
    },
    { passive: true },
  );
  // Clicking or double-clicking a row hands over to normal playback.
  document.addEventListener("pointerdown", (e) => {
    if ((e.target as Element | null)?.closest?.(ROW)) player.stop();
  }, true);
}

// Put settings back first if Spotify wiped localStorage (platform/durable.ts).
void startDurableStorage().then(boot, boot);
