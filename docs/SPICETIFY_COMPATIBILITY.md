# Spicetify compatibility findings

## Installation check (Phase 10, 2026-11-27)

Checked against the official docs (spicetify.app: getting-started,
customization/custom-apps, development/custom-apps, advanced-usage/themes,
development/themes, uninstallation) and the installed Spicetify 2.46.7:

| Item | Finding | How verified |
| --- | --- | --- |
| Custom app folder | `%APPDATA%\spicetify\CustomApps\<name>\` with `index.js` (global `render()`) and `manifest.json`; `style.css` optional | Docs + installed files |
| Registration | `spicetify config custom_apps spotify-mania` (adds to the list), then `spicetify apply`; remove with a trailing `-` | Docs; `config-xpui.ini` shows `custom_apps = spotify-mania` |
| Theme folder | `%APPDATA%\spicetify\Themes\<name>\` with `color.ini` and `user.css` (required) and `theme.js` (optional) | Docs + installed files |
| Theme selection | `spicetify config current_theme SpotifyMania color_scheme SpotifyMania`; reset with `current_theme ""` | Docs |
| `theme.js` loading | Needs `inject_theme_js = 1`. **Not documented on the website**, but present in the 2.46.7 config file, along with `inject_css` and `replace_colors` (all `1` here) | `config-xpui.ini` |
| After Spotify updates | `spicetify backup apply`; if that fails, `spicetify update`, then `spicetify restore backup apply` | Docs |
| Windows install | `iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 \| iex`, or winget/scoop/choco | Docs |
| Uninstall | `spicetify restore`, then remove `%APPDATA%\spicetify` and `%LOCALAPPDATA%\spicetify` | Docs |
| CLI commands used in our guides | `backup`, `apply`, `restore`, `update`, `config`, `-c`, `enable-devtools` | `spicetify --help` (2.46.7) |
| Updates need `apply` | `apply` copies the app (`xpui/spicetify-routes-spotify-mania.js`) and theme (`xpui/user.css`, `xpui/extensions/theme.js`) into Spotify, so new files in the Spicetify folder do nothing until the next `spicetify apply` | Compared file dates in `%APPDATA%\Spotify\Apps\xpui` (2026-11-27) |
| Caution | `spicetify config <key>` with a key but no value **sets** that key; use `spicetify config` alone to list settings | Observed during development |
| Microsoft Store Spotify | Not mentioned in the docs pages read; not tested | n/a |

---

The sections below are the original Phase 1 research (2026-11-26). Some
values in them (for example the `custom_apps` list) describe the machine at
that time.

Phase 1 research, done on 2026-11-26 against the development machine. Every
item is labelled with how it was verified:

- **Static**: read from the installed Spicetify source (`spicetifyWrapper.js`),
  its type definitions (`globals.d.ts`), or installed custom apps.
- **Runtime (pending)**: needs the in-client probe (Spicetify Mania's Phase 1
  screen) to confirm inside a running, patched Spotify.

## Environment

| Item | Value | Source |
| --- | --- | --- |
| OS | Windows 11 Home 10.0.26200 | Static |
| Spotify | 1.2.92.148.g882cc571 (`%APPDATA%\Spotify`, not the Microsoft Store build) | Static (`prefs`, Spicetify backup) |
| Spicetify CLI | 2.46.7 (`%LOCALAPPDATA%\spicetify`) | Static (`spicetify -v`) |
| Spicetify user folder | `%APPDATA%\spicetify` (`CustomApps\`, `Extensions\`, `Themes\`) | Static |
| Config | `expose_apis = 1`, `inject_css = 1`, `custom_apps = cd-shelf\|marketplace` | Static (`config-xpui.ini`) |
| Also present | SpotX (`spotx-helper` in the extracted client) | Static |
| Node / npm | 24.22.1 / 11.19.1 | Static |

**Warning: the Spicetify patch was removed during the session.** At 17:22,
`%APPDATA%\Spotify\Apps\` changed from patched `xpui/` + `login/` folders to
stock `xpui.spa` + `login.spa`, and Spotify restarted. The Spotify version is
unchanged, so this was a restore or repair, not an update. Nothing in this
project modifies those files. Until it is re-applied (`spicetify backup apply`
or `spicetify apply`), no custom app, including this one, will load.

## Custom App contract (Static)

Derived from installed apps (`cd-shelf`, `marketplace`) and the route template
inside `spicetify.exe`:

- The app lives in `CustomApps/<app-id>/`. The folder name is the app ID and
  route (`spotify:app:spotify-mania`, path `/spotify-mania`).
- `manifest.json`: `name` (string or locale map), `icon` and `active-icon`
  (inline SVG strings), `subfiles`, `subfiles_extension` (optional extension
  scripts loaded at startup, not used by this project).
- `index.js`: a classic script (not an ES module) that declares a global
  `render` function. Spicetify lazy-loads the route after `webpackLoaded`, then
  renders `render` as a React component. Installed apps end with
  `const render=()=>appGlobal.default();`.
- `style.css` (optional) is injected when the route loads.
- React is not bundled. Apps use `Spicetify.React` and `Spicetify.ReactDOM`.
  The client exposes React 18.3.1 (confirmed by the runtime probe; the
  marketplace bundle ships its own React 19 internally).
- Registration: `spicetify config custom_apps spotify-mania`, then
  `spicetify apply`, which restarts Spotify.

## Player and timing APIs (Static)

| API | Behaviour (from `spicetifyWrapper.js`) | Use in the game |
| --- | --- | --- |
| `Player.addEventListener` / `removeEventListener` | Plain array of callbacks; removal matches by reference | All subscriptions must keep the exact function reference for cleanup |
| `songchange`, `onplaypause` events | Dispatched by the wrapper when its state cache changes | Track change → abort or finish run; pause → game pause |
| `onprogress` event | `setInterval` every **100 ms** while not paused; `data = getProgress()` | Too coarse as a frame clock; used only as a drift signal |
| `Player.getProgress()` | `(isPaused ? 0 : Date.now() - state.timestamp) + state.positionAsOfTimestamp` | Ignores `speed`; ms resolution; wall-clock domain |
| `Player.origin._state` | Internal `PlayerState` with `timestamp`, `positionAsOfTimestamp`, `duration`, `isPaused`, `isBuffering`, `speed`, `item` | Primary sync anchor. Undocumented internals, so guarded with a fallback to `getProgress()` |
| `Player.data` | Same `PlayerState` shape (track, artists, album, images, `isLocal`, `mediaType`) | Metadata |
| `Player.play/pause/seek` | `origin.resume/pause/seekTo` | Game pause/resume/restart controls Spotify |
| `Spicetify.Events.webpackLoaded/platformLoaded` | One-shot readiness events | Wait before first API use |

Album art comes from `item.metadata.image_xlarge_url` / `image_large_url` /
`image_url` (`spotify:image:<hex>` → `https://i.scdn.co/image/<hex>`), with
`item.images` as a fallback.

## Audio analysis (Static, availability is Runtime-pending)

`Spicetify.getAudioData(uri?)` is implemented as:

```
CosmosAsync.get(`https://spclient.wg.spotify.com/audio-attributes/v1/audio-analysis/<id>?format=json`)
```

- It is Spotify's **internal** client endpoint, not the public Web API
  `/v1/audio-analysis` that Spotify restricted for new apps in November 2024.
  It is undocumented and could be removed at any time.
- It returns analysis **metadata** (sections, bars, beats, tatums, segments
  with loudness/pitch/timbre). It never returns audio, so using it does not
  touch DRM or protected streams.
- Only `spotify:track:` URIs. Local files, episodes and ads have no analysis.
- The reference project (Rhythia) also builds levels from Spotify's beat and
  loudness analysis, which suggests it works for at least some tracks. That is
  not proof for this account.
- **Decision:** treat it as an optional chart source behind feature detection.
  The game must be fully playable without it (editor, import, synthetic, and
  user-file charts).

## Not available, and the alternatives

| Wanted | Status | Alternative |
| --- | --- | --- |
| Raw audio waveform / PCM of Spotify playback | Not exposed. Capturing it would mean extracting protected audio. **Will not be done.** | Audio-analysis metadata (above); user-provided audio files decoded with Web Audio |
| Spotify's audio output latency | Not exposed | User offset calibration (Phase 6) |
| Sample-accurate playback position | Not exposed; anchors are ms-resolution wall-clock values that pass through IPC | Extrapolated clock with drift correction, plus calibration |
| Exact frame of a seek | Only a new anchor arrives | Detect discontinuities in the anchor |

## Other APIs (Static)

- `Spicetify.LocalStorage`: thin wrapper over `window.localStorage`, which is
  shared with Spotify and limited to about 5 MB. Fine for settings; charts go
  to IndexedDB (Runtime-pending).
- `Spicetify.colorExtractor(uri)`: internal colour-extractor endpoint, usable
  for album-art accent colours.
- `Spicetify.Keyboard` / `Mousetrap`: Spotify's shortcut layer. The game
  handles keys directly on `window` in the capture phase, so it sees keys
  before Spotify's handlers.
- `Spicetify.showNotification`, `PopupModal`, `Platform.History`: UI helpers.
- `Spicetify.Platform` is typed `any`. Anything used from it (`ConnectAPI`,
  `PlaybackAPI`, `PlatformData`) is feature-detected.

## Runtime-pending checks (what the probe measures)

1. Presence of every API above in the live client.
2. `onprogress` cadence and jitter; `requestAnimationFrame` cadence (refresh rate).
3. Difference between `getProgress()` and our own extrapolation from
   `origin._state`, plus the anchor's age.
4. Whether `getAudioData()` returns data for the current track, and how fast.
5. Whether D, F, J and K reach a capture-phase `window` listener, and the
   delay from `KeyboardEvent.timeStamp` to the handler.
6. IndexedDB, Web Audio, Workers and OffscreenCanvas availability.

The probe's **Copy diagnostics report** button produces a JSON report that
informs Phase 2 and Phase 6 decisions.
