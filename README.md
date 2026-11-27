<p align="center">
  <img src="docs/assets/banners/hero.png" alt="spotify!mania: a four-lane rhythm game inside the Spotify desktop app" width="100%">
</p>

<p align="center">
  <b>A four-lane rhythm game that runs inside the Spotify desktop app.</b><br>
  Pick any song you can play in Spotify, generate a chart for it, and play along with <kbd>D</kbd> <kbd>F</kbd> <kbd>J</kbd> <kbd>K</kbd>.
</p>

<p align="center">
  <img alt="Spicetify custom app" src="https://img.shields.io/badge/Spicetify-custom%20app%20%2B%20theme-ff4fa3?style=flat-square&labelColor=17132b">
  <img alt="TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-ffb43d?style=flat-square&labelColor=17132b">
  <img alt="Node.js 22.18 or newer to build" src="https://img.shields.io/badge/build-Node.js%20%E2%89%A5%2022.18-9d7bff?style=flat-square&labelColor=17132b">
  <img alt="Developed on Windows 11" src="https://img.shields.io/badge/developed%20on-Windows%2011-7ec8ff?style=flat-square&labelColor=17132b">
  <img alt="Status: in development" src="https://img.shields.io/badge/status-in%20development-ff5c7a?style=flat-square&labelColor=17132b">
</p>

<p align="center">
  <a href="#-whats-inside">Features</a> ·
  <a href="#-screenshots">Screenshots</a> ·
  <a href="#-installation">Installation</a> ·
  <a href="#-how-to-play">How to play</a> ·
  <a href="#-troubleshooting">Troubleshooting</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="https://github.com/AirJunior/spotify-mania/issues">Report a bug</a>
</p>

> [!NOTE]
> spotify!mania is an independent fan project. It is **not affiliated with, endorsed by or connected to Spotify**. It never reads or records Spotify's audio and does not bypass DRM. It plays along with Spotify's own playback.

---

## Contents

- [What is it?](#-what-is-it)
- [What's inside](#-whats-inside)
- [Screenshots](#-screenshots)
- [Installation](#-installation)
- [How to play](#-how-to-play)
- [Controls](#-controls)
- [Customization](#-customization)
- [Charts](#-charts)
- [Lyrics](#-lyrics)
- [Troubleshooting](#-troubleshooting)
- [How it works](#-how-it-works)
- [Development](#-development)
- [Limitations](#-limitations)
- [What's verified](#-whats-verified)
- [What leaves your computer](#-what-leaves-your-computer)
- [Project status, licence and credits](#-project-status-licence-and-credits)

---

## ♪ What is it?

spotify!mania turns Spotify into a rhythm-game client. It installs into the Spotify desktop app through [Spicetify](https://spicetify.app) as two pieces:

- a **custom app**: the game plus a complete music client (home, search, library, playlists, lyrics, queue, player bar), and
- a **theme**: replaces Spotify's own interface with spotify!mania when Spotify starts, with a one-click switch back to regular Spotify.

You browse your music, open a song, and play it on a four-lane playfield while Spotify plays the track. Charts are generated from Spotify's beat analysis of the song or from an audio file you choose, or imported as JSON.

---

## ♪ What's inside

<table>
<tr><td width="33%" valign="top">

### Rhythm gameplay
- 4 lanes, taps and **hold notes**
- Judgements: Perfect / Great / Good / Miss<br>(±25 / 55 / 95 ms, adjustable)
- Score out of 1,000,000, combo, accuracy, grades **SS → D**
- Synced to Spotify's playback: pause either and both pause
- Pause menu with volume, note speed, visual offset, effects, lyrics, now-playing size, and a shortcut to the Studio
- Practice mode at 0.5×, 0.75×, 1× (no music)
- **Personal bests** per chart and difficulty: best score with its accuracy, combo and grade, best accuracy and combo, play count and recent history. Results show the previous best and the improvement (or the gap)\*

</td><td width="33%" valign="top">

### Spotify client
- Sidebar with your playlists and a Local charts shortcut (drag its edge to resize)
- **Random song**: the dice button (or F2) in song select; double-click a playlist, album or Liked Songs to start a random song from it
- **Home** with the song on air, shortcuts, recent plays and fresh charts; **search** (play any song without saving it); **library** with Local charts and Liked Songs up front, filters, sort, grid/list and a Play-in-Mania button on every playlist and album
- Liked Songs, playlists (loads every page, capped at 10,000 songs)\*, albums (up to 100 tracks), artists
- Queue page and a full player bar
- Song previews (Spotify's own 30 s clips): on hover in track lists, and for the **selected** song in song select
- Plays songs inside their playlist or album\*
- One-click **Classic Spotify** switch

</td><td width="33%" valign="top">

### Make it yours
- **Customization Studio**: themes, 31 colour tokens, fonts, interface shape, backgrounds, per-screen overrides, presets you can update in place, undo/redo, and a live gameplay preview drawn by the game renderer
- **Six note skins**: Bars, Classic Arrows, Circles, Diamonds, Minimal, Neon
- **Lyrics** page with five modes, including fullscreen Cinema
- Music-reactive accents and album-colour glow
- Animated **startup screen**\*

</td></tr>
</table>

<sub>\* Implemented and tested in the project's automated test page, but not yet confirmed in a real Spotify session. See [What's verified](#-whats-verified).</sub>

---

## ♪ Screenshots

> Screenshots are from the real app running in the project's test page, which uses **placeholder songs and artwork** instead of a Spotify account. Your library and covers appear in their place.

<p align="center">
  <img src="docs/assets/screenshots/gameplay.png" alt="Gameplay: four lanes, a pressed lane with its flash, a GOOD judgement and the score panel" width="49%">
  <img src="docs/assets/screenshots/local-charts.png" alt="Local charts browser: a song expanded into its five difficulties with star ratings, sort, filter and folder controls" width="49%">
</p>
<p align="center"><sub><b>Gameplay</b>, with lane flash, judgement and live score · <b>Local charts</b>: songs expand into difficulties with star ratings</sub></p>

<p align="center">
  <img src="docs/assets/screenshots/results.png" alt="Results: grade, score, accuracy, judgement breakdown and a suggested timing offset" width="49%">
  <img src="docs/assets/screenshots/lyrics-karaoke.png" alt="Lyrics in Karaoke mode with the active line sweeping in the accent colour" width="49%">
</p>
<p align="center"><sub><b>Results</b>, with a suggested timing fix · <b>Lyrics</b> in Karaoke mode</sub></p>

<p align="center">
  <img src="docs/assets/screenshots/studio-colours.png" alt="Customization Studio colours area with the live Song select preview and readability checks" width="49%">
  <img src="docs/assets/screenshots/note-skins.png" alt="The six note skins drawn by the game renderer" width="49%">
</p>
<p align="center"><sub><b>Customization Studio</b>, colour tokens with live preview · <b>Note skins</b>, as drawn by the game's renderer</sub></p>

<details>
<summary><b>More screenshots</b>: home, library, personal bests, song select, Studio preview, search, pause menu, cinema lyrics, presets, startup screen, effects</summary>
<br>

| | |
|:--:|:--:|
| <img src="docs/assets/screenshots/client-home.png" alt="Home page" width="100%"><br><sub>Home: on air, shortcuts, recent plays</sub> | <img src="docs/assets/screenshots/library.png" alt="Library page" width="100%"><br><sub>Library: Local charts and Liked Songs up front</sub> |
| <img src="docs/assets/screenshots/personal-best.png" alt="Results with a new personal best" width="100%"><br><sub>Results: new personal best, previous best and improvement</sub> | <img src="docs/assets/screenshots/personal-best-select.png" alt="Song select showing the personal best of the selected difficulty" width="100%"><br><sub>Song select: personal best and grade per difficulty</sub> |
| <img src="docs/assets/screenshots/song-select.png" alt="Song select on a playlist" width="100%"><br><sub>Song select on a playlist (opened with Play in Mania)</sub> | <img src="docs/assets/screenshots/studio-preview.png" alt="Studio gameplay preview" width="100%"><br><sub>Studio: live gameplay preview (real renderer)</sub> |
| <img src="docs/assets/screenshots/search.png" alt="Search results" width="100%"><br><sub>Search</sub> | |
| <img src="docs/assets/screenshots/pause-menu.png" alt="Pause menu with options" width="100%"><br><sub>Pause menu with options</sub> | <img src="docs/assets/screenshots/lyrics-cinema.png" alt="Cinema lyrics" width="100%"><br><sub>Lyrics: Cinema mode</sub> |
| <img src="docs/assets/screenshots/studio-presets.png" alt="Studio presets" width="100%"><br><sub>Studio: presets</sub> | <img src="docs/assets/screenshots/studio-lyrics.png" alt="Studio lyrics settings" width="100%"><br><sub>Studio: lyrics settings</sub> |
| <img src="docs/assets/screenshots/startup-screen.png" alt="Startup screen" width="100%"><br><sub>Startup screen (paused mid-animation)</sub> | <img src="docs/assets/screenshots/gameplay-feedback.png" alt="Gameplay feedback examples" width="100%"><br><sub>Hit, miss, combo and judgement effects (renderer)</sub> |

</details>

---

## ♪ Installation

Windows guide. spotify!mania has been developed and run on one **Windows 11** PC with **Spotify 1.2.92** (from spotify.com) and **Spicetify 2.46.7**. Other versions, other PCs, macOS and Linux haven't been tested. If the [Releases page](https://github.com/AirJunior/spotify-mania/releases) has a `spotify-mania-<version>.zip`, you can skip Node and building: see [docs/INSTALL.md → Install from a release zip](docs/INSTALL.md#install-from-a-release-zip). Otherwise you build it from source as below. A longer step-by-step version is in **[docs/INSTALL.md](docs/INSTALL.md)**.

### Requirements

| You need | Why |
|---|---|
| **Spotify desktop app** from [spotify.com](https://www.spotify.com/download/) | Spicetify modifies the desktop app (the Microsoft Store version is untested) |
| **[Spicetify](https://spicetify.app)** | Loads custom apps and themes into Spotify |
| **[Node.js](https://nodejs.org) 22.18 or newer** | Builds spotify!mania from source (`dist/` isn't committed) |
| **[Git](https://git-scm.com)** (optional) | To clone the repository; or use **Code → Download ZIP** on GitHub |

### 1 · Install Spicetify

Open Spotify, log in, wait about a minute, then close it. In **PowerShell**:

```powershell
iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex
```

Reopen PowerShell, check it, and patch Spotify once (this backs Spotify up and restarts it):

```powershell
spicetify -v
spicetify backup apply
```

### 2 · Get, build and install spotify!mania

```powershell
git clone https://github.com/AirJunior/spotify-mania.git
cd spotify-mania
npm install               # build tools: esbuild and TypeScript
npm run build             # creates dist/
npm run install-app       # copies the app and theme into %APPDATA%\spicetify
```

`npm run install-app` copies `dist\spotify-mania` to `%APPDATA%\spicetify\CustomApps\spotify-mania` and `dist\theme\SpotifyMania` to `%APPDATA%\spicetify\Themes\SpotifyMania`.

### 3 · Register and apply (first time)

Run these **one at a time**:

```powershell
spicetify config custom_apps spotify-mania
spicetify config current_theme SpotifyMania color_scheme SpotifyMania
spicetify config inject_theme_js 1 inject_css 1 replace_colors 1
spicetify apply
```

| Command | What it does |
|---|---|
| `custom_apps spotify-mania` | Registers the app (adds to your list; doesn't replace it) |
| `current_theme SpotifyMania …` | Uses the spotify!mania theme (replaces your current theme) |
| `inject_theme_js 1 …` | **Required.** Loads the theme's script, which opens spotify!mania at startup and provides the mode switch |
| `apply` | Copies everything into Spotify and restarts it |

> [!WARNING]
> Never run `spicetify config <name>` with a name but no value: that changes the setting. To *see* your settings, run `spicetify config` on its own.

### 4 · Check it worked

Spotify restarts, shows the **spotify!mania startup screen** and opens the spotify!mania client (the startup screen can be turned off in Studio → Interface). If you see regular Spotify instead, see [Troubleshooting](#-troubleshooting).

### Updating

```powershell
cd spotify-mania
git pull
npm install
npm run build
npm run install-app
spicetify apply           # needed every time: Spicetify copies the files into Spotify when applying
```

**After a Spotify update** Spicetify's changes are removed. Run `spicetify backup apply`; if that fails, `spicetify update` then `spicetify restore backup apply`.

### Uninstalling

```powershell
spicetify config custom_apps spotify-mania-
spicetify config current_theme ""
spicetify apply
```

Then delete `%APPDATA%\spicetify\CustomApps\spotify-mania` and `%APPDATA%\spicetify\Themes\SpotifyMania`. To remove Spicetify entirely, see [docs/INSTALL.md](docs/INSTALL.md#uninstalling).

---

## ♪ How to play

1. **Find a song.** Use **Search**, **Library**, a playlist, an album, or **Home**. Spotify opens straight into spotify!mania.
2. **Open it in the game.** Click **Play** on a song row (or double-click it), or **Play chart** in the player bar for what's playing now.
3. **Pick a chart.** On song select, choose a difficulty and press **Play**. No chart yet? Press **Generate charts** (uses Spotify's beat analysis, when Spotify provides it).
4. **Play.** Hit the notes as they reach the line: tap for short notes, hold for long ones. **Esc** pauses.
5. **Results.** See your grade, judgement breakdown and timing. If you were consistently early or late, one click applies a corrected audio offset. **Retry** or go back to song select.

Songs started from a playlist or album play **inside** it, so Spotify continues with the list afterwards.

To use regular Spotify, click the mode button in Spotify's top bar, or **Classic Spotify** at the bottom of the sidebar. The same top-bar button switches back.

---

## ♪ Controls

| Where | Keys |
|---|---|
| **Gameplay** | <kbd>D</kbd> <kbd>F</kbd> <kbd>J</kbd> <kbd>K</kbd> lanes (rebind in Settings → Controls) · <kbd>Esc</kbd> pause / resume |
| **Song select** | <kbd>↑</kbd> <kbd>↓</kbd> or mouse wheel to choose · <kbd>Enter</kbd> play · <kbd>P</kbd> practice · <kbd>/</kbd> filter · <kbd>S</kbd> settings |
| **Results** | <kbd>R</kbd> retry · <kbd>Esc</kbd> song select |
| **Client pages** | <kbd>/</kbd> search · mouse back / forward buttons navigate |
| **Lyrics, Queue** | pressing **Lyrics** or **Queue** again returns to the page you came from |
| **Customization Studio** | <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Ctrl</kbd>+<kbd>Y</kbd> redo · <kbd>Esc</kbd> back |

Switching to another window pauses the game and releases held keys. <kbd>Esc</kbd>, <kbd>Enter</kbd>, <kbd>Tab</kbd> and <kbd>Space</kbd> can't be lane keys.

---

## ♪ Customization

**Settings** (sidebar) covers how the game *feels*: note speed, countdown, judgement windows, practice speed, audio and visual offsets with tap **calibration**, key bindings, song previews and lyrics in game.

**Studio** (sidebar → Studio) covers how everything *looks*, with a live preview of the client, song select, gameplay, results and startup screen:

| Area | What you can change |
|---|---|
| **Presets** | Built-in themes (Arcade Marquee, Midnight, High Contrast, Sunset Synth, Graphite, Arcade Rainbow) and gameplay setups. Save your own as a theme, gameplay setup or both. Try before applying, duplicate, rename, favourite, delete, import/export as JSON |
| **Colours** | 31 tokens (backgrounds, accents, text, borders, states, status, the four lanes, hit line, judgement colours). Fixed (HEX / RGB / HSL, with opacity) or **linked** to another token with a lightness shift. Accent harmonies, palette import/export, readability (contrast) checks |
| **Typography** | Interface, title, judgement/combo and score fonts (Baloo 2 and Rubik, which the app loads from Google Fonts, or fonts installed with Windows; the Studio never downloads fonts), gameplay text weight, title spacing, interface size |
| **Interface** | Corner rounding, density, borders, shadows, navigation style and icons, artwork shape, panel opacity, artwork blur, motion (Full / Calm / None), startup screen (Full / Quick / Off), album colour glow |
| **Backgrounds** | Theme, colour, gradient, **your own image** (stays on your computer), album art, or animated (aurora, grid, stars), with blur, dim, particles, parallax and music reaction |
| **Playfield** | Note skin, lane width and spacing, playfield height and position, hit-line position, note size, lane opacity, hold style, lane tint |
| **Effects & HUD** | Effects level, hit effects, particles, glow, beat pulse, judgement / combo / timing text and positions (centred or beside the playfield), score panel side, height and size |
| **Lyrics** | Mode, size, typeface, alignment, spacing, highlight colour, backdrop blur / darkness / strength, scrolling, sources |

**Per-screen layers:** menus, song select, gameplay, results and the startup screen use the global look until you override individual properties for that screen. Every changed setting is marked and can be reset on its own, by area or by screen.

---

## ♪ Charts

| Source | How |
|---|---|
| **Built-in** | Test charts, always available |
| **Generated from Spotify** | Song select → **Generate charts**. Uses Spotify's beat-analysis *data* for the track (no audio). Five difficulties: Beginner, Easy, Normal, Hard, Expert |
| **Generated from a file** | Charts → **Generate from audio file**. Analysed on your computer; the file is never uploaded or stored. Beats and bars come from the [Beat This!](https://github.com/CPJKU/beat_this) neural beat tracker and melody notes from Spotify's [Basic Pitch](https://github.com/spotify/basic-pitch), both run locally (CPU, WebAssembly); if they can't load, the built-in analysis is used |
| **Imported** | Charts → **Import chart** (`.json`, [format](docs/CHART_FORMAT.md)) |

Charts can be exported, inspected (notes against detected beats) and deleted, one at a time, per song, by selection, or all generated charts at once. Every chart is validated when it's loaded or imported. Generated charts follow detected beats and onsets. For Spotify songs, lanes also follow the melody's rise and fall (from Spotify's per-segment pitch data), a repeated section such as a second chorus is charted the same as the first, and long notes split across analysis segments become holds. Charts made by an older generator version can be rebuilt from the Charts screen. They're still a starting point, not a transcription. There is **no chart editor**.

**Local charts browser.** In song select, *Local charts* lists every chart by song. The selected song opens into its difficulties (easiest first); ↑ ↓ move through them and on to the next song, ← → jump between songs, Enter plays. Search matches title, artist or difficulty name. Sort by title, artist, difficulty, recently added or recently played; filter by chart type (generated, authored, built-in) or star range; optionally group into folders by artist, source or difficulty band (collapsible, remembered).

**Star ratings.** Every chart gets a star rating computed from its notes alone, so generated, imported and built-in charts are rated the same way. It follows the classic osu!mania strain model: density in each lane and overall, jacks, chords and held notes, dominated by the hardest sections. Ratings compare charts within spotify!mania; they aren't osu! star ratings.

**Personal bests.** Finishing a chart at normal speed records your best score (with its accuracy, combo and grade), best accuracy, best combo, play count and recent runs. Practice, slowed-down runs and runs interrupted by switching songs don't count. If Spotify ends or moves on before the chart's last notes, the run still counts, with those notes as misses. Records belong to a chart *as it is*: regenerating or changing a chart starts a fresh record instead of carrying the old one over. Bests appear on the results screen (with the previous best and the difference), in song select, and on Home.

---

## ♪ Lyrics

The **Lyrics** page shows the song over its blurred artwork, with playback controls, seeking, up next and the queue.

- **Modes:** Classic, Karaoke (line sweep, or word by word when the source has word timing), **Cinema** (fullscreen, minimal interface), Minimal, and an experimental **Beat** mode that pulses with the music.
- **Sources:** tries Spotify's own lyrics for the exact track first (the request Spotify's client makes; not yet confirmed working in a real session), then [LRCLIB](https://lrclib.net), strictly matched by title, artist and duration so the wrong song's lyrics aren't shown. Includes fallback, retry and caching. The badge on the page says which source was used and whether it's line- or word-synced.
- **Scrolling:** scroll by hand at any time; **Back to current line** returns, or it resumes on its own after a delay you choose. Click a line to jump there.
- Lyrics can also appear beside the playfield during Spotify-synced runs.

---

## ♪ Troubleshooting

Start with the built-in **Diagnostics** page (sidebar). It checks what the app can reach, shows live timing statistics and recent errors, and **Copy report** puts it all on the clipboard. The full guide is in **[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)**.

| Problem | Fix |
|---|---|
| Spotify opens as normal Spotify | A Spotify update removed Spicetify: `spicetify backup apply`. Also check `spicetify config` shows `spotify-mania` in `custom_apps`, `current_theme` is `SpotifyMania` and `inject_theme_js` is `1` |
| An update doesn't show up | Run `spicetify apply` after `npm run install-app`. Spotify uses the copy made when applying |
| `npm run build` fails | Node.js too old: you need 22.18+ (`node -v`) |
| `dist/ is missing` | Run `npm run build` before `npm run install-app` |
| Blank screen | Restart Spotify; or enable devtools once (`spicetify enable-devtools`), press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> to reload, and check the Console |
| "Generate charts" says there's no analysis | Spotify has no beat analysis for that track; use **Generate from audio file** or the built-in charts |
| Hits feel early or late | Settings → Timing → **Audio offset** (positive = sound reaches you late, e.g. Bluetooth), or accept the suggestion on the results screen |
| Notes look out of step with the picture | **Visual offset** (TVs, slow monitors), also in the pause menu |
| Run stops with "Track changed" | Something else changed what Spotify plays mid-song (another device, autoplay, a shortcut) |
| Low frame rate | Effects level Reduced or Off, particles off, glow 0, or the Minimal skin |
| No lyrics | Neither source has them for that song; try **Try again**, or check sources in Studio → Lyrics |

---

## ♪ How it works

```
Spotify desktop app
 └─ Spicetify
     ├─ Theme "SpotifyMania"       user.css + color.ini + theme.js
     │    theme.js: startup screen, opens spotify!mania at launch, Classic ⇄ Mania switch
     └─ Custom app "spotify-mania" index.js + style.css
          ├─ shell/        the client: router, pages, player bar, lyrics, music-reactive accents
          ├─ ui/           the game app: song select, gameplay screen, results, charts, settings, diagnostics
          ├─ core/         engine (no browser APIs): chart format, judging, scoring, game state, clocks
          ├─ render/       canvas playfield + note skins
          ├─ analysis/     beat / onset analysis and the chart generator
          ├─ customize/    look model, generated stylesheet, presets, backgrounds, Customization Studio
          └─ integration/  Spotify (via Spicetify) and lyrics providers
```

- **Integration:** Spicetify loads the custom app as a page inside Spotify, and the theme's script runs at startup. The theme hides Spotify's own interface and opens spotify!mania. All Spotify access goes through Spicetify (`Spicetify.Player`, `Spicetify.Platform`, `CosmosAsync`); no audio is read.
- **Gameplay:** a platform-neutral engine. The clock follows Spotify's reported position (extrapolated between updates, small drift corrected smoothly, larger jumps snapped or treated as seeks), with audio and visual offsets. Input uses the key event's own timestamp, so frame rate doesn't affect judging. The playfield is drawn on a canvas from pre-rendered skin sprites, keeping per-frame work small.
- **Chart generation:** spectral analysis, onset detection, tempo estimation and dynamic-programming beat tracking, following algorithms from librosa. Then per-difficulty rhythm selection and pattern rules, deterministic for the same input. With Spotify's data, a melodic contour from the pitch profiles, repeated-section detection, and bar lengths from the real bars (not only 4/4). Input is Spotify's beat-analysis data or a local audio file decoded with Web Audio.
- **Customization:** one versioned, validated *look* (colour tokens with links, typography, interface, backgrounds, per-screen layers) is turned into a single generated stylesheet, so changes apply instantly with no per-frame cost. Gameplay colours and fonts are passed to the renderer.
- **Storage:** settings, the look, presets, best scores and the lyrics cache live in Spotify's local storage; charts and background images in IndexedDB.
- **Dependencies:** no npm packages at runtime; build-time only `esbuild` and `typescript`. At runtime the app loads its two fonts from Google Fonts and lyrics from LRCLIB (see [What leaves your computer](#-what-leaves-your-computer)).

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (the original plan, with notes on what changed) and [docs/SPICETIFY_COMPATIBILITY.md](docs/SPICETIFY_COMPATIBILITY.md) (verified Spicetify facts).

---

## ♪ Development

```powershell
npm install
npm run check        # type-check, build and run all tests
npm run build        # dist/spotify-mania (app), dist/theme/SpotifyMania (theme), dist/standalone
npm test             # unit tests (Node's built-in test runner; TypeScript runs directly)
npm run install-app  # copy dist into %APPDATA%\spicetify, then: spicetify apply
```

- **Without Spotify:** after `npm run build`, open `dist/standalone/index.html` in a browser to play the built-in charts on a simulated clock.
- `npm run typecheck` copies Spicetify's type definitions from your local install into `types/spicetify.d.ts` (not committed). Set `SPICETIFY_TYPES` if they're elsewhere.
- The test suite (168 tests) covers judging, scoring, holds, game state, timing and sync, chart validation and parsing, the generator, settings, the look model, presets, lyrics providers and more.

**Reporting a bug:** open an issue at **[github.com/AirJunior/spotify-mania/issues](https://github.com/AirJunior/spotify-mania/issues)** with what you did, what you expected, what happened, your Spotify and Spicetify versions (`spicetify -v`), and the **Diagnostics → Copy report** output. The report includes your settings, app and Spotify versions and the name of the list you had open; read it before posting publicly.

---

## ♪ Limitations

- **Unofficial interfaces.** Spicetify and spotify!mania use undocumented Spotify client interfaces. A Spotify update can break things until Spicetify (or this project) catches up.
- **Timing.** Spotify doesn't report its audio latency, so you may need the audio offset or calibration, especially on Bluetooth.
- **Spotify's beat analysis** isn't available for every track (local files, podcasts, some tracks). Audio-file generation is the fallback.
- **Generated charts are approximate**: notes can be misplaced, and slow songs are sometimes read at double tempo.
- **Lyrics:** word-by-word highlighting only when the source has word timing (rare); otherwise a line sweep, labelled as such.
- **Storage:** charts, settings and best scores are stored in Spotify's local data; clearing it removes them. Export charts you care about.
- **Limits:** albums load up to 100 tracks; playlists and Liked Songs up to 10,000.
- **Not tested:** the Microsoft Store version of Spotify, macOS and Linux.
- **Not built:** a chart editor, and a "next song" button on the results screen.
- **Lyrics sweep on wrapped lines:** when the active line wraps onto two rows, the sweep crosses both rows together.
- **Fullscreen in Cinema** depends on the Spotify client allowing it.

---

## ♪ What's verified

Honest summary of how each part has been checked.

| | Confirmed in real Spotify (developer's PC) | Automated tests / test page only |
|---|---|---|
| **Install** | Spicetify custom app + theme load; spotify!mania replaces Spotify's interface; top-bar mode switch | A fresh install on another PC |
| **Client** | Sidebar, library and playlists, song select with your music, player bar | Playlists over 500 songs (paging); Liked Songs as a play context; Queue/Lyrics toggles |
| **Gameplay** | Playing generated charts synced to Spotify | Results after a Spotify-synced song (failed once, fixed, fix not yet confirmed); playing inside a playlist or album; pause-menu options |
| **Charts** | Generation from Spotify's analysis (5 difficulties) | Local charts browser (folders, sort, filters, keyboard), star ratings, personal bests (tested with real auto-played runs in the test page); selection-based previews; generator v3 (melody lanes, repeated sections, merged holds) on real songs; updating old charts; generation from an audio file; the neural models (checked against the reference PyTorch model, and run end to end in Edge, but not yet inside Spotify) |
| **Lyrics** | The earlier lyrics page with LRCLIB lyrics | The redesigned page and its modes; Spotify's own lyrics; Cinema fullscreen; word-synced lyrics |
| **Look** | Theme, logo, Customization Studio | Redesigned Home, sidebar and Library; Studio gameplay preview and preset updating; note skins other than the default in a real game; backgrounds; presets; startup screen; music-reactive accents |

The test suite has **168 automated tests** (`npm test`). The test page runs the real app with a fake Spotify and placeholder songs; it's where the screenshots come from.

---

## ♪ What leaves your computer

| Destination | What is sent | When |
|---|---|---|
| **Spotify** (through your own logged-in client) | The same kind of requests Spotify makes: playback, library, search, track analysis, lyrics | Normal use |
| **[LRCLIB](https://lrclib.net)** | Song title, artist, album and duration | Opening lyrics, if LRCLIB is enabled (Studio → Lyrics → Sources) |
| **Google Fonts** | A request for the Baloo 2 and Rubik fonts | When Spotify loads spotify!mania |

Nothing else is sent anywhere. Audio files you use for chart generation and background images stay on your computer. No audio from Spotify is read or recorded.

---

## ♪ Project status, licence and credits

**Status:** in active development, by one person, on one PC. The core game, client, charts and customization work and are covered by automated tests, but several recent features have only run in the automated test page so far (see [What's verified](#-whats-verified)). Phase 6 of the original plan was skipped and the planned chart editor was never built. Expect rough edges; bug reports are welcome at [Issues](https://github.com/AirJunior/spotify-mania/issues). What changed recently: [CHANGELOG.md](CHANGELOG.md).

**Licence:** this repository has **no licence file yet**, so by default all rights are reserved by the author. Add a `LICENSE` before publishing if you want others to be able to use, modify or share the code.

**Contributing:** without a licence, others can't legally reuse the code yet, so for now issues are the best way to help. For changes: run `npm run check` first, keep the engine in `src/core` free of browser and Spotify APIs, and never add anything that reads Spotify's audio or works around its restrictions.

**Credits and acknowledgements**
- [Spicetify](https://spicetify.app): the platform that makes Spotify customizable.
- [librosa](https://librosa.org) (ISC): the chart generator's onset, tempo and beat-tracking methods follow its algorithms.
- [osu!](https://github.com/ppy/osu) (MIT): the star rating follows osu!mania's classic strain-based difficulty model (no code or assets copied).
- [Beat This!](https://github.com/CPJKU/beat_this) (MIT, code and weights; Foscarin, Schlüter & Widmer, ISMIR 2024): beat and downbeat tracking for audio files, small model converted to ONNX.
- [Basic Pitch](https://github.com/spotify/basic-pitch) (Apache-2.0, Spotify; Bittner et al., ICASSP 2022): note transcription for audio files, official ONNX model.
- [ONNX Runtime Web](https://www.npmjs.com/package/onnxruntime-web) (MIT, Microsoft): runs both models. Model provenance, checksums and licence texts are in [models/](models/README.md).
- [LRCLIB](https://lrclib.net): free, open lyrics database.
- Ideas, no code included: [Spicetify Mirage](https://github.com/Passimoritz/spicetify-mirage) (MIT) for music-reactive visuals from beat analysis; [Liquid Lyrics](https://github.com/NMWplays/Liquid-Lyrics), [Spicy Lyrics](https://spicylyrics.org/) and [Beautiful Lyrics Reborn](https://github.com/yeahnangua/beautiful-lyrics-reborn) (AGPL-3.0) for lyrics-page ideas.
- Cover-colour sampling fallback follows the approach of [Osutify](https://github.com/CrisKop/osutify)'s `colorExtract` (MIT).
- Fonts: [Baloo 2](https://fonts.google.com/specimen/Baloo+2) and [Rubik](https://fonts.google.com/specimen/Rubik) (SIL Open Font License), loaded from Google Fonts.

<p align="center"><sub>Spotify is a trademark of Spotify AB. spotify!mania is not affiliated with Spotify.</sub></p>
