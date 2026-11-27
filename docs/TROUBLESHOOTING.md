# Troubleshooting spotify!mania

Start with the built-in **Diagnostics** page (in spotify!mania's menu). It shows
what the app can and can't reach in your Spotify, live timing statistics and
recent errors. **Copy report** puts all of it on the clipboard, which is the
most useful thing to include when asking for help.

To see JavaScript errors, enable Spotify's developer tools once:

```powershell
spicetify enable-devtools
```

Then press **Ctrl+Shift+I** in Spotify and open the **Console** tab.
**Ctrl+Shift+R** reloads Spotify's interface without restarting it.

---

## App not appearing

**Spotify opens as normal Spotify.**

1. Spotify was probably updated, which removes Spicetify. Run
   `spicetify backup apply`.
2. Check the app is registered: run `spicetify config` (on its own) and look
   for `spotify-mania` in `custom_apps`. If it's missing:
   `spicetify config custom_apps spotify-mania`, then `spicetify apply`.
3. Check the files exist: `%APPDATA%\spicetify\CustomApps\spotify-mania\` must
   contain `index.js` and `manifest.json`. If not, run `npm run build` then
   `npm run install-app` in the project folder.
4. Check the theme is active (it's what opens spotify!mania at startup):
   `current_theme` should be `SpotifyMania` and `inject_theme_js` should be `1`.
   Fix with the commands in [INSTALL.md](INSTALL.md) step 5, then `spicetify apply`.
5. You may have switched to regular Spotify. Click the mode button in Spotify's
   top bar to switch back. The choice is remembered across restarts.

**Without the theme**, the app still works but doesn't open by itself. Find
"Spotify Mania" in Spotify's sidebar instead. Without the theme, **Classic
Spotify** simply leaves the app.

## App failing to load

**Blank or purple screen, or nothing happens when clicking things.**

- Reload with **Ctrl+Shift+R** (needs devtools enabled, see above), or restart Spotify.
- Rebuild and reinstall: `npm run build`, `npm run install-app`, then `spicetify apply`.
- **Changes from an update don't show up:** run `spicetify apply`. Spicetify
  copies the app and theme into Spotify only when applying, so installing new
  files alone changes nothing.
- Check the Console for errors that mention `spotify-mania`.
- If you edited `manifest.json`, it must be valid JSON.
- If Spotify itself looks broken after an update: `spicetify restore backup apply`.

## Spotify integration failing

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| Library, playlists or search empty or erroring | A Spotify update changed an internal interface spotify!mania uses (they're undocumented) | Diagnostics → Environment shows which ones are missing. Check for a spotify!mania update; meanwhile Classic Spotify works normally |
| "Generate charts" says no analysis is available | Spotify's internal audio-analysis endpoint returned nothing for this track (common for local files, podcasts, some regions and tracks) | Use **Charts → Generate from audio file** with your own copy of the song, or play the built-in charts |
| Song previews silent | Not every track has a preview, or previews are set to "When paused" while music plays. In song select the preview starts about half a second after a song is selected (scrolling past songs plays nothing) | Settings → Music → Hover previews |
| Lyrics say "No lyrics found" | LRCLIB (a free community database) has no lyrics for this song, or none that are time-synced | Nothing to fix. Other songs will work |
| Playlist shows fewer songs than in Spotify | Items that aren't Spotify tracks (local files, podcast episodes) are skipped; very large lists stop at 10,000 songs. Unplayable tracks are shown greyed out | Expected |

## Playback synchronisation issues

- **Hits always feel early or late:** set **Settings → Timing → Audio offset**
  (positive = you hear the music late, common with Bluetooth). Use **Open timing
  calibration**, or after a Spotify-synced run accept the suggestion on the
  results screen.
- **Notes look out of step with what you see** (TVs, slow monitors): use **Visual offset**.
- **"Playback jumped" or "Track changed" mid-song:** something else (another
  device via Spotify Connect, a shortcut, an ad, autoplay) changed what Spotify
  is playing. Runs are stopped rather than scored against the wrong song.
- **Song starts but the chart doesn't match the music:** generated charts are
  estimates. Some songs get the tempo wrong (often half or double speed on slow
  songs). Try a different difficulty, regenerate, or use **Charts → Inspect** to
  see the detected beats.
- **Stuttering clock:** close other heavy apps. Diagnostics → Timing & input
  shows frame-interval and Spotify-update jitter.

## Input issues

- **Keys do nothing in game:** click inside the Spotify window first. Typing in
  a text box (search, filter) is ignored on purpose.
- **A key seems stuck:** switching windows releases all keys and pauses the game.
- **Want other keys:** Settings → Controls → click a key, press the new one.
  Esc, Enter, Tab and Space can't be lane keys.
- **Ctrl/Alt shortcuts don't play notes:** by design, so Spotify's shortcuts keep working.
- **Spotify's own shortcuts trigger while playing:** report it. Lane keys are
  captured before Spotify sees them, but other keys are not.

## Rendering issues

- **Low frame rate or heat:** Settings → Effects → Effects level **Reduced** or
  **Off**, turn off Particles, set Glow to 0, or choose the **Minimal** note skin.
- **Playfield too small or large:** Settings → Playfield (lane width, height, note size).
- **Things too big or small overall:** Settings → Appearance → UI scale.
- **Motion makes you uncomfortable:** turn on "Reduce motion" in Windows
  (Settings → Accessibility → Visual effects → Animation effects off).
  spotify!mania then drops its animations.

## Chart loading issues

- **Import rejected:** the file must be a spotify!mania chart (`.json`, format
  `spotify-mania-chart`, version 1 or 2). The error lists every problem (bad lane,
  overlapping or unsorted notes, holds that end before they start, notes past
  the song's end). See [CHART_FORMAT.md](CHART_FORMAT.md).
- **Imported chart has the wrong song:** charts link to a Spotify track by
  `meta.trackId` (`spotify:track:…`). Without one, the chart plays with a
  simulated clock and no music.
- **Charts disappeared:** charts are stored in Spotify's local web storage
  (IndexedDB). Clearing Spotify's cache or reinstalling Spotify can remove
  them. Diagnostics → Application shows "storage memory (not persisted)" when
  saving isn't possible. Export charts you care about (Charts → Export).
- **"Audio file" chart asks for the file again:** audio files are never stored.
  Choose the same file each session.

## Installation errors

| Error | Fix |
| --- | --- |
| `spicetify` is not recognized | Close and reopen PowerShell after installing Spicetify |
| `npm` or `node` is not recognized | Install Node.js from nodejs.org, then reopen PowerShell |
| `npm run build` fails with a syntax error | Node.js is too old. You need 22.18 or newer (`node -v`) |
| `dist/ is missing. Run npm run build first.` | Run `npm run build` before `npm run install-app` |
| `Spicetify user folder not found` | Install Spicetify first. If its folder is elsewhere, set `SPICETIFY_USER_DIR` to it |
| `spicetify apply` says Spotify isn't backed up or the version changed | `spicetify backup apply`, or `spicetify restore backup apply` |
| Can't `cd` into the folder | Put the path in quotes: `cd "D:\spotify!mania"` |
| Microsoft Store Spotify | Not tested. Install Spotify from spotify.com |
