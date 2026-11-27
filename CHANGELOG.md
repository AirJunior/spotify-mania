# Changelog

Changes are tested by the automated suite (`npm run check`) and by driving the real app in the project's test page (headless Edge, placeholder songs, a fake Spotify). Items marked *(not yet confirmed in Spotify)* have not been run in a real Spotify session yet.

## 2026-11-27

### Song selection and Local charts
- **Local charts song browser**: songs open into their difficulties (easiest first); ↑ ↓ move through them and on to the next song, ← → jump between songs, Enter plays. Search (title, artist, difficulty name), sort (title, artist, difficulty, recently added, recently played), filters (chart type, star range), optional collapsible folders (by artist, source or difficulty band). Preferences are remembered.
- **Star ratings** for every chart, computed from its notes with osu!mania's classic strain model; shown as coloured pills, dots and ranges. Replaces the old "Lv" display.
- **Random song**: dice button or F2 in song select. Double-click a playlist, album or Liked Songs (song-select panel, sidebar, Library page) to start a random song from it in Spotify, inside that list, with song select focused on it *(not yet confirmed in Spotify)*.
- **Previews follow the selection**: song select previews the selected song after a short delay instead of whatever row is under the pointer (rows slid under a still cursor while scrolling, so the wrong song played). Track lists elsewhere still preview on hover.
- Song-select tracks reuse cover art the app has already seen; Local charts show Spotify songs' covers.

### Personal bests
- Per chart and difficulty: best score (with its accuracy, combo, grade), best accuracy, best combo, play count and the last 10 runs. Records belong to the chart's exact notes, so a regenerated chart starts a fresh record.
- Results show *First clear* / *New personal best* with the previous best and the improvement, or the gap to your best. Song select shows the PB and grade per difficulty; Home shows recent plays.
- Fix: runs synced to Spotify were marked "ended early" when Spotify finished or moved on a moment before the chart's end, so no personal best was ever saved. A run now ends normally when every note was played; if notes were left they count as misses and the run still counts *(not yet confirmed in Spotify)*.
- The previous score-only best store (one number per chart id) is not carried over.

### Client
- **Home**: the song on air with its charts and your best on it, shortcut tiles with live counts, recent plays, *Jump back in*, and *Fresh charts* (one card per song).
- **Sidebar**: sliding active indicator, a *Your music* section (Local charts, Liked Songs, recent playlists), and a **resizable width** (drag the edge, arrow keys on it, double-click to reset; remembered).
- **Library**: Local charts and Liked Songs featured at the top, type labels, item count, and a *Play in Mania* button on playlists and albums.
- Fix: the Settings section tabs (e.g. *Controls*) scrolled the whole window out of place.

### Customization Studio
- **Gameplay preview** fixed (it was squashed into a thin strip) and made closer to the game: playfield width, position, side room for judgement text, score panel side/position/visibility, HUD size, and the gameplay background.
- **Presets**: the Studio tracks the preset in use and flags unsaved changes; *Update preset* (with confirmation; built-ins are protected), *Save as new*, *Revert*, and *Overwrite with current* on your own presets.

### Gameplay
- Pause menu restyled as a full-screen card; in-game lyrics get the lyrics-page effects; adjustable now-playing size (pause menu and Studio).

### Charts and generation
- Charts screen: songs collapsed by default, select and delete in bulk, delete all generated, sort, and *Update N songs to the new generator* *(not yet confirmed in Spotify)*.
- Generator v3 for Spotify songs: melody-following lanes from Spotify's pitch data, repeated sections charted the same, sustained notes merged into holds, real bar lengths.
- Audio files: beats and bars from **Beat This!** and melody notes from **Basic Pitch**, run locally with onnxruntime-web; falls back to the built-in analysis if the models can't load *(model loading inside Spotify not yet confirmed)*. Model provenance and licences: [models/README.md](models/README.md).

### Tests
- 168 automated tests (was 149), including star ratings, personal bests, selection previews, preset updating, the Spotify generator and the neural analysis with the real models.
