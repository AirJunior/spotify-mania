// Copies dist/spotify-mania into Spicetify's user CustomApps folder.
// It does not modify Spicetify's config or restart Spotify; it prints the
// commands for that, because `spicetify apply` restarts the client.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, platform } from "node:os";
import { fileURLToPath } from "node:url";

const APP_ID = "spotify-mania";
const dist = fileURLToPath(new URL(`../dist/${APP_ID}`, import.meta.url));
if (!existsSync(join(dist, "index.js"))) {
  console.error("dist/ is missing. Run `npm run build` first.");
  process.exit(1);
}

const userDir =
  process.env.SPICETIFY_USER_DIR ??
  (platform() === "win32"
    ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "spicetify")
    : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "spicetify"));
if (!existsSync(userDir)) {
  console.error(`Spicetify user folder not found at ${userDir}. Set SPICETIFY_USER_DIR.`);
  process.exit(1);
}

const target = join(userDir, "CustomApps", APP_ID);
cpSync(dist, target, { recursive: true });
// Remember this folder in the installed copy, so the in-app update notice can
// offer a command that works from anywhere (npm run update --prefix "<folder>").
// Only when it's a git clone (npm run update needs git). The path stays on this computer.
const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
if (existsSync(join(root, ".git"))) {
  const index = join(target, "index.js");
  writeFileSync(index, `globalThis.__SMANIA_SOURCE=${JSON.stringify(root)};\n` + readFileSync(index, "utf8"));
}
console.log(`Installed to ${target}`);
const themeSrc = fileURLToPath(new URL("../dist/theme/SpotifyMania", import.meta.url));
const themeTarget = join(userDir, "Themes", "SpotifyMania");
cpSync(themeSrc, themeTarget, { recursive: true });
console.log(`Theme installed to ${themeTarget}`);
console.log(
  [
    "",
    "First install only (each spicetify command is separate; apply restarts Spotify):",
    `  spicetify config custom_apps ${APP_ID}`,
    "  spicetify config current_theme SpotifyMania color_scheme SpotifyMania",
    "  spicetify config inject_theme_js 1 inject_css 1 replace_colors 1",
    "  spicetify apply",
    "",
    "Every time (first install and updates): spicetify apply",
    "  Spicetify copies the app and theme into Spotify when applying; until then Spotify keeps running the old copy.",
    "Full guide: docs/INSTALL.md",
  ].join("\n"),
);
