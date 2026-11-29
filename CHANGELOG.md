# Changelog

Changes are tested by the automated suite (`npm run check`) and by driving the real app in the project's test page (headless Edge, placeholder songs, a fake Spotify). Items marked *(not yet confirmed in Spotify)* have not been run in a real Spotify session yet.

## 0.4.1 · 2026-11-29

- Lyrics show in game again. The box beside the playfield had shrunk to zero width and hid every line. It now has its own width; lines are right-aligned and wrap.
- The current lyric line is no longer cut off at the edge, in game or in the mini lyrics above the player.
- The lyrics page toolbar no longer sits under Spotify's window buttons (minimise, maximise, close).

## 0.4.0 · 2026-11-29

### Performance and memory
Measured in the project's test page, before and after:
- **Background work.** Leaving the Studio, Settings or Charts for another page now unmounts them. Before, they stayed mounted while hidden and the Studio's gameplay preview kept animating behind every page. Song select and results are still kept, so Play returns where you were.
- **Lyrics loops.** The mini lyrics loop sleeps while it can't be seen (it used to run about 60 times a second on every page). Paused lyrics drop to a few frames a second once nothing moves.
  - Frame-loop calls: lyrics page 313/s → 190/s; Studio 188/s → 127/s; Home after leaving the Studio 188/s → 125/s; in game 125/s → 65/s (only the game's own loop).
  - Page elements after 40 page changes: 877 → 625.
- **Chart library memory.** The difficulties of a song now share one copy of their identical beat/section events and tempo points. That's about 40% less memory per song in the loaded library (49 KB → 29 KB for a generated set).
- **Song select speed.** Finding each song's charts uses an index instead of scanning every chart for every song: 10,000 tracks against 1,000 charts went from 55 ms to 2 ms.
- **Caps on growing data.** Song select keeps the last 6 song lists (a playlist can hold 10,000 songs). The in-memory lyrics and album-colour caches are capped, the mod transform cache no longer rebuilds a string of every note on each lookup, and the lyrics renderer reuses its layout buffer instead of allocating one every frame.
- Checked, no change needed:
  - The heap stays flat across repeated page changes and songs.
  - No window or document listeners are left behind after games.
  - The chart-generation models already load only when a chart is generated.

### Fixes and Spotify-like details
- **Settings no longer reset.** Spotify's own code can clear the shared storage, which wiped settings, skins, presets and best scores. Everything (except caches) is now also kept in a second store (IndexedDB) and put back on start when it's missing. If that store doesn't answer within 1.5 s, the app starts anyway.
- Playlist pages show what Spotify shows: public or private, the description, the owner with their picture, saves, song count and total length.
- Artist names in the player bar open the artist's page.
- Colour pickers follow their swatch while you scroll, close when it scrolls out of view, and opening one closes any other.
- Lyrics: finished words no longer blink while switching from the fill to the solid colour; the mini panel shows both lines in full.
- Song select: **Enter code** (share codes) is in the list toolbar, since the top bar is hidden inside the Spotify client.
- Update notice: the menu shows the version change and where to run the command; *Copy update command* includes your folder, so it works from any terminal.
- README: shorter feature table in two rows; new screenshots.

### Lyrics remaster
- One new lyrics engine drives four places: the lyrics page, a new mini lyrics panel above the player (the ♪ button), the in-game lyrics and the Studio preview.
  - Lines glide into place on springs, and neighbouring lines follow with a slight ripple.
  - Lines fade, blur and shrink with distance from the current one.
  - Only the line being sung updates each frame.
- Word-timed lyrics fill word by word, using each word's real start and end. Long held notes swell and light up letter by letter.
- Line-timed lyrics sweep across the whole line; no word timing is invented. Untimed lyrics scroll normally.
- AMLL TTML lyrics now keep the extra parts that were dropped before:
  - Background vocals appear smaller, under the line, with their own timing.
  - Duets: the second singer's lines sit on the other side, and lines sung together are centred.
  - Translations, with a choice of language, and romanisation are read from either place they can appear in the TTML file.
- Instrumental breaks show three dots that fill as the break passes.
- 8 styles that differ in typography, arrangement and motion: Cinematic, Karaoke, Minimal, Neon, Typewriter, Floating, Wave and Retro.
- Custom style, with control over:
  - Text: font, weight, size, alignment, capitals, letter, word and line spacing.
  - Layout: width, visible lines, arrangement.
  - Motion: word animation, line entrance, current-line size, blur, fade, motion speed.
  - Look: glow, outline, shadow, texture and five colours.
  - You can save, rename, duplicate and delete your own styles.
- Layouts:
  - Full: the song panel beside the lyrics.
  - Focus: the current line centred.
  - Immersive: no interface. It comes back when you move the mouse; Esc leaves, and fullscreen is optional.
  - Visualiser: beat and loudness bars from Spotify's analysis. No audio is read.
- Backdrop: blurred artwork that crossfades between songs, three slow lights in colours taken from the cover, grain and particles. Effects can be Full, Reduced or Off, and reduced motion is respected.
- Interaction:
  - Click a line or a word to seek there.
  - Scroll or use the arrow keys to look around. Following pauses until you press "Back to the current line" or the set time passes.
  - The sync offset is adjustable with − and + on the page.
  - Translation, romanisation and backing-vocal toggles appear only when the song has them.
- Matching: LRCLIB results must be the same version as the song playing (live, remix, acoustic, instrumental, demo, sped up or slowed, cover).
- The lyrics cache was renewed, so stored lyrics pick up the new structure.
- Settings: the old lyrics modes move to the matching style and layout.

### Skin Studio
- New **Studio → Skin** area. Skins are now data, drawn by the same code in the game and in the preview:
  - Notes: 11 shapes (bar, pill, arrow, chevron, circle, ring, diamond, hexagon, square, pixel, star), five fills (solid, gradient, glass, hollow, two-tone), height, width, outline and its colour, opacity, glow, shadow, highlight, and your own image per lane (optionally tinted).
  - Receptors: their own shape (or the notes'), style (outline, ghost, filled, solid), size, pressed size, outline, opacity, pressed glow, images per lane.
  - Holds: body width, rounded, rails, end cap.
  - Hit effects: burst (ring, flash, shape, star, none), particles, size, duration, lane flash, miss flash, miss effect.
  - Colours: lane colours from your theme or the skin's own; optional judgement colours.
  - **Hit sounds** (new): hit, per-lane hits, hold release, miss and combo milestones, with 10 built-in sounds or your own files (up to 1 MB / 5 s), skin and per-event volume, pitch and random variation. Played through the app's own audio with a voice limit, never through Spotify's player.
- 12 presets: Classic Arrows, Circles, Minimal, Neon, Glass, Retro, Pixel, Mono, Arcade, Gradient, Futuristic, Custom. Editing a preset makes your own copy, so presets never change. The six original skins stay available.
- Your skins: new, duplicate, rename, favourite, delete (two clicks), export to a file and import (images and sounds included; files that can't be read fall back to shapes or silence). Edits save automatically; Undo / Redo cover every skin change, including deletes.
- Preview: play / pause, restart, speed (0.25–2×), note density, HUD on/off, and **You play** mode to try the skin with your own lane keys; a lane-by-lane strip shows each note, idle and pressed receptor. Reset one part or the whole skin to its preset.
- Studio → Interface → **Artwork opacity**: see-through covers and playlist images.
- Settings → General: **Check now** and **Preview notice** for the update notice.
- Not done in this pass: a draggable HUD editor and saving single parts as reusable presets.

## 0.3.0 · 2026-11-29

### Interface enhancements
- Song lists: Ctrl/Shift-click to select several songs; right-click the selection to play them next, add them to the queue or a playlist, or copy titles, links or URIs.
- Song menus gain **Play next**, **Add to queue**, **Add to playlist ▸** (only playlists you can edit) and **Copy Spotify URI**. Playlist menus gain **Rename…** and **Duplicate…** (your own playlists), album/artist menus gain queue and playlist actions.
- Drag to reorder songs you queued (or right-click → Move ▸) and songs in your own playlists. A snapshot is saved first, so Arrange… can restore the earlier order\*.
- Song rows: hover ♡ (quick like) and ⋯ (menu) buttons, chart star range and your best grade, an optional compact layout; Enter or double-click plays in Mania, listens in Spotify or does nothing (your choice).
- Settings → **Interface**: turn each of these on or off (menus, hover actions, chart info, compact rows, multi-select, drag and drop, tooltips, double-click action, which menu sections appear). Turning menus off gives you the normal right-click menu everywhere.
- Every slider: scroll it (once focused) for one step, Shift + scroll for ten, Shift-drag for fine control, double-click to type an exact value. Volume, size and Studio sliders now move in 1 % steps.
- Fix: the Progress page title no longer sits under Spotify's top bar (same for Marathon and the Mods panel).
- \* Not yet confirmed in Spotify: queue moves, playlist drag, rename and duplicate use Spotify's PlayerAPI / PlaylistAPI / RootlistAPI functions found in the installed client and are tested against a fake of those APIs only. There is no API to delete a playlist, so there is no Delete item.

### Mod framework
- One registry of mods with settings, a category (chart, runtime, scoring, cosmetic), conflicts with reasons, a records class (normal, own, cosmetic) and a difficulty factor.
- 15 mods:
  - Chart: Double Trouble, Hold Hunter, Mirror, Shuffle (random, hands, rotate).
  - Runtime: Switcheroo, Hyper, Fade, Stealth, Sudden, Chaos.
  - Scoring: Precision, Sudden Death, Perfect, No Fail.
  - Cosmetic: Flash.
  - The old Random and Hidden carry over as Shuffle and Fade.
- Chart pipeline: structure first, then lanes; never mutates the stored chart; validates the result (a clear error names the mod instead of falling back); deterministic; cached by chart content, mod settings, seed and transform version. A note map keeps records and ghosts aligned.
- Runtime: per-frame renderer state for scroll speed, adjustable fade and sudden zones (Stealth grows with song progress), beat flashes (soft by default and under reduced motion), and on-playfield announcements for Switcheroo switches and the next Chaos change.
- Records: mods that change the chart or the rules get their own personal bests, ghosts and history (keyed by settings, seed and transform version); others share normal records with the mods noted on the run. No Fail shows where you would have failed. Ghosts store the full mod setup, and replaying a modded ghost rebuilds the same chart (tested).
- Mods screen (song select → Mods, F1):
  - Tiles by category with search, and separate selections for play and practice.
  - Each mod's settings, live judgement windows for Precision, conflicts with "use this instead".
  - Combination badges, difficulty, which records it uses, warnings, seed with dice.
  - Before/after lane preview of the selected chart.
  - Presets: 6 built-in; save, rename, duplicate, delete, export and import your own.
- Charts: *Inspect with my mods* (read-only).
- Fix: menus, dialogs and the colour picker now open inside the themed app, so they use your theme's colours and fonts.
- Not present in this project, so not integrated: a Practice Lab, a Chart Editor, Song DNA and chart personalities (practice mode, the chart inspector and ghosts were used instead).

### Playlist Architect
- New page (sidebar → **Architect**, *Arrange…* on a playlist page, or right-click a playlist). It shows the proposed order with movement badges, a flow timeline (energy per song, as wide as its running time, against the target and the original order), before/after metrics (curve fit, smooth tempo, key-compatible neighbours, artist repeats, biggest drop) and a plain explanation of the arrangement and its data.
- Modes: Energy curve (draw it: drag points, add or remove them, presets: gradual build, waves, constant high, relaxed, cooldown; smoothness), Flow, Discovery, Party, Chill, Coherent shuffle, Custom (your weights). Seeded and reproducible; *Regenerate* tries another seed; *Undo* steps back through proposals.
- Rules: keep in place (or exclude), lock first or last, keep together, keep album runs together, no artist back to back, keep artists apart, place in the start, middle or end. They are checked on the result, and contradictions are listed.
- Apply:
  - Preview: plays the first song and queues the next 49 in this order.
  - Save as new playlist.
  - Reorder this playlist: confirmation, a snapshot first, the fewest moves, then read back to verify.
  - Restore a previous order.
- Tools: exact duplicates (removable, after a snapshot) and likely other versions (listed only); compare with another playlist (in both, only here, missing here) and create a playlist from any of those lists; saved arrangement presets.
- Data: Spotify's analysis summary per song (tempo, loudness, key and mode with confidence, attack density) from the same request the chart generator uses, cached on this computer. Energy is an estimate, not an audio measurement; no genre data. Playlist editing uses Spotify's own PlaylistAPI and RootlistAPI, checked at runtime. *(Not yet confirmed in Spotify: writes were tested against a stand-in of those APIs.)*

## 0.2.1 · 2026-11-29

- Fix: colour pickers in the Studio stopped opening. They used the browser's built-in colour dialog, which depends on Spotify's embedded browser and can stop working after a Spotify update. They are now the app's own picker: a saturation/brightness square, a hue bar and a hex field, with arrow keys on the square, Esc to close, and the same behaviour everywhere (colour tokens, background colours, custom lyrics colour).
- README: download links, live release badges and a "New in 0.2.0" overview.

## 0.2.0 · 2026-11-28

### Updates
- `npm run update` gets and installs the latest version in one go (git pull, npm install, build, install into Spicetify, spicetify apply). No reinstall needed, and your data is kept.
- Update notice: once a day the app reads the latest version number from GitHub and shows **Update available** in the sidebar when there is a newer one (what's new, copy the update command, remind me later, skip this version). Settings → General → Check for updates. The first notice can only appear from the version after this one.


### Mouse interactions and context menus
- One context menu for the whole app: right-click, the Menu key, Shift+F10 or a long press (touch). It opens at the pointer and stays inside the window (and above everything). It has submenus, disabled items with a reason, and destructive actions that ask twice. Keyboard: arrows, Enter, Esc; focus returns to the item. One menu at a time, and it closes on outside clicks, scrolling, resizing or route changes. Text fields keep the browser's own menu.
- **Songs** (search, albums, artists, playlists, Liked Songs, queue, home lists; the same menu everywhere): Play in Mania, Play difficulty ▸, Listen in Spotify, Add to queue, Remove from queue (Queue page), Save to/Remove from Liked Songs (only when Spotify's library API is there), Open album, Open artist (▸ when several), Open lyrics (song playing now), Charts and personal bests, Copy ▸ (title and artist, Spotify link, share codes).
- **Albums, artists, playlists, Liked Songs** (tiles, Library, sidebar): Open, Play a random song in Mania, Listen in Spotify, Copy.
- **Song select**: Play / Practice the chosen chart, Choose difficulty ▸, Listen in Spotify, Add to queue, Stats for this chart, Copy ▸, Delete chart (asks twice; not built-in charts). Library rail: Open, Play a random song, Listen in Spotify, Copy name.
- **Home cards** (recent plays, fresh charts): Open in song select, Play difficulty ▸, Listen, Add to queue, Copy.
- **Studio presets**: the card's own actions (Apply, Try, Duplicate, Export, Rename, Overwrite, Delete) with their locks and confirmations, plus favourite. Clicking a card previews it.
- Song lists: click selects (clear highlight), double-click or Enter plays, ↑ ↓ move; buttons and links inside rows never trigger the row. *(Spotify-specific actions not yet confirmed in Spotify.)*

### Fixes: end of Spotify songs
- A run could restart from the beginning instead of showing results: when a track finished, Spotify reported "paused at 0:00", the game followed it back to the start and lost track of how far it had got. The game now keeps the furthest point reached, and stopping back at the start after the end of a song counts as the end.
- Runs no longer lose their last notes, or get discarded as "Track changed", when Spotify moves on a few seconds early (crossfade), or when a positive audio offset puts the final notes just after the music ends. Within the last ~13 s the game finishes the remaining notes on its own clock and then shows results. *(Not yet confirmed in Spotify.)*

### Resume countdown and live scoreboard
- After un-pausing, a countdown (Settings → Resume countdown, 0–3 s, default 2 s). The song rewinds by the countdown, and for Spotify-synced runs the music does too, so the notes scroll back in while it counts. When it ends you are exactly where you paused, with time to read the next notes. Notes before the pause point stay played, and pausing again mid-countdown returns to the real pause point. *(Spotify path not yet confirmed in Spotify.)*
- A live scoreboard in the score panel, above your score, like osu!mania or Quaver: your score and accuracy ranked against your personal best (and the ghost you race, live). Rows slide when you overtake. Studio → Effects & HUD → Scoreboard.

### Performance analytics
- Results: *Analysis* with this run's timing histogram (Perfect window shaded, mean marked), accuracy per section with the weakest part, and accuracy over your attempts on the chart.
- Song select: *Stats for this chart*: attempts, average accuracy, best combo, play time, an attempts graph, the change since the last attempt and since the oldest kept run, the latest judgement breakdown, timing from recorded runs and the sections of the previous attempt.
- Sidebar *Achievements* is now **Progress**: totals, play time, recent accuracy against the 10 runs before, best grades, a timing-drift graph (marking audio-offset changes) and the most improved charts, above the achievements.
- Stored per run from now on: judgement counts, timing mean and spread, audio offset and play time (a few numbers in the existing personal-best history; nothing new to manage). Older runs show "—"; nothing is back-filled.
- "Early" or "late" (and the offset suggestion on results) only when the lean exceeds twice the standard error and 3 ms. *(Not yet confirmed in Spotify.)*

### Ghost rival
- Every real run is recorded as its judgements: the note in the original chart, the judgement and the timing. Per chart version, the best and the last 4 runs are kept.
- Race the best recorded run, the previous attempt or any kept run (song select). Ghost marks scroll with the notes, or a ring shows at the receptor. The live score gap and both combos appear under your score, with a short note when the lead changes.
- Results compare score, accuracy, combo and judgements, list lead changes, and show the biggest lead and gap.
- A replayed ghost reproduces the original run exactly (tested). Chart time keeps it independent of offsets, and lane mods line up. No ghosts exist for runs before this version, and labels never call a ghost the personal best unless it is that run. Studio → Effects & HUD: ghost source, marks, opacity, comparison. *(Not yet confirmed in Spotify.)*

### Achievements and cosmetic unlocks
- 23 local achievements (milestones, skill, charts, variety) with transparent progress, on a new **Achievements** page in the sidebar. They are computed from real runs, each counted once, and filled in from existing personal bests on first start.
- Rewards unlock existing cosmetics: the Diamonds and Neon skins, the Spectrum, Horizon and Aurora environments, and the Sunset Synth, Arcade Rainbow and Showtime presets. Cosmetics in use when progression starts stay unlocked. Locked items show their requirement in the Studio (presets can still be tried). *Unlock all cosmetics* skips progression.
- Unlock notices appear on the results screen and between marathon songs, never during gameplay. *(Not yet confirmed in Spotify.)*

### Music-reactive gameplay environment
- A canvas behind the playfield reacting to the music, in four styles: **Glow** (light swelling with the bass), **Spectrum** (bars across both sides, from the playfield to the screen edges), **Horizon** (a floor grid moving with the beat) and **Aurora** (slow bands following loudness). Also a soft sweep at phrase or section changes, motes on strong attacks, album-art colours and a fade-out at the end of the song.
- Real signals only, labelled by kind: live audio for audio-file charts (a spectrogram from your decoded file; playback untouched); Spotify's analysis for Spotify songs (no spectrum, the audio stream is never read); otherwise the chart's beat grid.
- Studio → **Environment**: style (live thumbnails of every style, drawn by the game renderer), intensity, background/bass/rhythm reaction, particles, show over lanes, performance preset, reduced motion. The Studio gameplay preview uses the same renderer (driven by the demo chart's beat grid).
- Notes stay readable: lanes are masked, the HUD is above it, 24–60 fps at 35–100 % resolution, and the resolution drops automatically if drawing is slow. *(Not yet confirmed in Spotify; the live-audio path is unit-tested but has not been run on a real audio file in the app.)*

### Mods, marathon, share codes, word-timed lyrics
- **Mods**: Mirror, Random, Hidden, Sudden, Sudden Death, Perfect (song select → Mods, or F1; remembered). Shown in the HUD and results. Lane and visual mods count toward personal bests; failed runs don't.
- **Playlist marathon**: a playlist, album or Local charts played as one run, at a chosen difficulty, 5/10/20 songs or the whole list, in order or shuffled. Missing charts are generated while the previous song plays; the combo carries over as a chain; an interlude between songs and a summary at the end. *(Not yet confirmed in Spotify.)*
- **Share codes** for charts generated from Spotify songs (`SM1-…`): copy from song select or results; *Enter code* rebuilds the chart and says whether it is identical to the shared one. Looking up the song's title for a code you haven't seen before uses Spotify's Web API through Spicetify *(not yet confirmed in Spotify)*.
- **Lyrics**: new first source, [AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db) (CC0): community word-timed lyrics, by exact Spotify track id, for every lyrics view (Lyrics page and in game). Settings that used the old default order switch to the new one. *(Requests from inside Spotify not yet confirmed.)*

### Chart generator v4
- **Difficulty potential**: every section is measured for playable material (attacks, sounded subdivisions, syncopation, accents, melody, percussion; not loudness). Density follows it, so low-potential songs stay easy and rich ones reach a higher ceiling; each difficulty uses a share of the song's actual attacks, so harder difficulties always have something more to add.
- **Patterns**: new split, anchor and jumpstream families; choice depends on the section's character, potential and style; syncopated bursts get real patterns instead of a plain walk; repeated motifs vary (mirrored in the second half of a phrase); chord shapes don't repeat back to back.
- **Styles**: Balanced, Rhythm, Melodic, Technical, Flow (next to *Generate* in song select; remembered).
- **Quality evaluation** stored in each chart (alignment, variety, repetition, balance, density, section contrast…); three seeded candidates per difficulty, best kept. **Variations**: *Regenerate* makes the next reproducible variation.
- Fixes: a gap filler that placed notes where nothing sounds; lane balancing could not fix inner/outer imbalance; Expert same-lane repeats raised from 150 to 180 ms.
- Measured on 16 synthetic songs (`node scripts/bench-generator.ts --baseline <old checkout>`), before → after: hardest Expert ★2.61 → ★3.12; Expert on high-potential songs ★2.26 → ★2.43, low-potential songs unchanged (★0.96 → ★0.95); lane imbalance on Expert 1.58 → 1.29; fast Expert jacks 54 → 25; alignment with the music unchanged (0.89). Not playtested by people yet.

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
