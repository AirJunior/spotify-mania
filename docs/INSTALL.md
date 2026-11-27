# Installing spotify!mania on Windows

This guide assumes no prior experience with Spicetify or Node.js. It takes about
15 minutes. Every command below is typed into **PowerShell** (Start menu →
type "PowerShell" → open it). Type one command per line and press Enter after
each.

Verified on: Windows 11, Spotify 1.2.92 (installed from spotify.com),
Spicetify 2.46.7, Node.js 24, alongside the SpotX ad blocker. Other versions
should work but have not been tested. Spicetify commands were checked against
the official docs at spicetify.app in November 2026.

---

## 1. Prerequisites

| You need | Why | Get it |
| --- | --- | --- |
| Spotify desktop app, installed from **spotify.com** | Spicetify modifies the desktop app | spotify.com/download |
| A Spotify account, logged in | Playback, library, search | |
| **Node.js 22.18 or newer** | Builds spotify!mania from its source | nodejs.org (the "LTS" installer) |
| Spicetify | Loads custom apps and themes into Spotify | Step 2 |

Spotify Free and Premium both work for browsing and listening. Spotify's own
limits apply (for example, Free accounts can't always pick an exact song).

The **Microsoft Store** version of Spotify has not been tested. If you have it,
uninstall it and install the version from spotify.com.

Check Node.js after installing it:

```powershell
node -v
```

It should print `v22.18.0` or higher.

## 2. Install Spicetify

1. Open Spotify, log in, and leave it open for **at least 60 seconds** (Spicetify
   needs Spotify to finish its first start). Then close Spotify.
2. In PowerShell:

   ```powershell
   iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex
   ```

   Alternatives: `winget install Spicetify.Spicetify`, `scoop install spicetify-cli`
   or `choco install spicetify-cli`.
3. Close and reopen PowerShell, then check it works:

   ```powershell
   spicetify -v
   ```

4. Patch Spotify once (this backs up the original and applies Spicetify; it
   restarts Spotify):

   ```powershell
   spicetify backup apply
   ```

## 3. Spotify compatibility

Spicetify must support your Spotify version. After **any Spotify update**,
Spicetify's changes are removed and spotify!mania disappears until you run:

```powershell
spicetify backup apply
```

If that fails, update Spicetify and try again:

```powershell
spicetify update
spicetify restore backup apply
```

If there is no Spicetify update yet, Spicetify's developers are usually still
adding support for the new Spotify version. Wait a few days, or stay on your
current Spotify version.

## Install from a release zip

If the [Releases page](https://github.com/AirJunior/spotify-mania/releases) has a `spotify-mania-<version>.zip`, you don't need Node.js or a build. Install Spicetify first (section 2), then:

1. Unzip it. It contains `CustomApps/spotify-mania`, `Themes/SpotifyMania` and `INSTALL.txt`.
2. Find Spicetify's folder with `spicetify path userdata` (usually `%APPDATA%\spicetify`).
3. Copy `CustomApps\spotify-mania` into its `CustomApps` folder and `Themes\SpotifyMania` into its `Themes` folder.
4. Continue with sections 5 and 6 below (configure once, then `spicetify apply`).

To update, replace both folders with the new zip's and run `spicetify apply`.

Maintainers: `npm run package` builds and writes `release/spotify-mania-<version>.zip` (the version comes from `package.json`).

## 4. Build and install the app

1. Put the spotify!mania folder somewhere permanent, for example `D:\spotify!mania`.
2. Go into it (keep the quotes; the `!` in the name needs them in some shells):

   ```powershell
   cd "D:\spotify!mania"
   ```

3. Install the build tools (once) and build:

   ```powershell
   npm install
   npm run build
   ```

4. Copy the app and its theme into Spicetify's folders:

   ```powershell
   npm run install-app
   ```

   This copies two folders:
   - `dist\spotify-mania` → `%APPDATA%\spicetify\CustomApps\spotify-mania`
     (`index.js`, `manifest.json`, `style.css`)
   - `dist\theme\SpotifyMania` → `%APPDATA%\spicetify\Themes\SpotifyMania`
     (`user.css`, `color.ini`, `theme.js`, and `assets\smania-ml\`: about 26 MB of
     optional model files used only by *Generate from audio file*; `spicetify apply`
     copies a theme's `assets` folder into Spotify. If they don't load, audio-file
     generation falls back to the built-in analysis and says so)

## 5. Configure Spicetify (first time only)

Run these **one at a time**:

```powershell
spicetify config custom_apps spotify-mania
spicetify config current_theme SpotifyMania color_scheme SpotifyMania
spicetify config inject_theme_js 1 inject_css 1 replace_colors 1
```

What they do:

- `custom_apps spotify-mania` registers the app. It adds to your existing list
  of custom apps; it doesn't replace it.
- `current_theme SpotifyMania` installs the theme that turns Spotify's whole
  window into spotify!mania. It replaces any theme you had (note its name first
  if you want to go back: run `spicetify config` and look at `current_theme`).
- `inject_theme_js 1` is required. The theme's `theme.js` is what opens
  spotify!mania at startup and provides the switch back to regular Spotify.

> Never run `spicetify config <name>` with a name but **no value**. It changes
> that setting instead of showing it. To see your settings, run `spicetify config`
> on its own.

## 6. Apply the changes

```powershell
spicetify apply
```

Spotify restarts. Run `spicetify apply` again whenever you change Spicetify settings.

## 7. Launch and play

- Open Spotify. It starts in **spotify!mania**.
- **Regular Spotify:** click the mode button in Spotify's top bar, or
  **Classic Spotify** at the bottom of spotify!mania's menu. The same top-bar
  button switches back. While you're on one of Spotify's own pages in
  spotify!mania mode (for example Spotify settings), a **← Spotify Mania**
  button appears in the bottom-left corner.
- **Play:** pick a song (Search, Library, a playlist), then **Play** or
  **Generate charts** in the panel on the right. Default keys: **D F J K**.
  **Esc** pauses.

The README covers controls, settings and how charts work.

## Updating spotify!mania

After getting a new version of the source:

```powershell
cd "D:\spotify!mania"
npm install
npm run build
npm run install-app
```

Then apply, every time:

```powershell
spicetify apply
```

Spicetify copies the app and theme into Spotify when you apply. Until you do,
Spotify keeps running the previous version, even after a restart.

## Uninstalling

Remove spotify!mania but keep Spicetify:

```powershell
spicetify config custom_apps spotify-mania-
spicetify config current_theme ""
spicetify apply
```

(The `-` after the name removes it. `current_theme ""` returns to Spotify's own
look; put your previous theme's name there instead if you had one.)

Then delete these two folders in File Explorer (paste the path into the address bar):

- `%APPDATA%\spicetify\CustomApps\spotify-mania`
- `%APPDATA%\spicetify\Themes\SpotifyMania`

Your spotify!mania settings, charts and best scores are kept in Spotify's local
web storage and stay there unused. They're small and harmless.

To remove Spicetify entirely (from the official uninstall guide):

```powershell
spicetify restore
rmdir -r -fo $env:APPDATA\spicetify
rmdir -r -fo $env:LOCALAPPDATA\spicetify
```

Then uninstall the `spicetify` program with whatever you installed it with
(`winget uninstall Spicetify.Spicetify`, `scoop uninstall spicetify-cli`,
`choco uninstall spicetify-cli`, or delete the file shown by `where.exe spicetify`).

Problems? See [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
