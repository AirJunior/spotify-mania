// Builds a ready-to-install release zip (no Node needed by whoever installs it):
//   release/spotify-mania-<version>.zip
//     CustomApps/spotify-mania/   → %APPDATA%\spicetify\CustomApps\spotify-mania
//     Themes/SpotifyMania/        → %APPDATA%\spicetify\Themes\SpotifyMania
//     INSTALL.txt
// Run `npm run build` first (npm run package does both). The zip is written
// here with Node's own deflate (standard "/" paths, opens on every OS).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { deflateRawSync, crc32 } from "node:zlib";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const app = join(root, "dist", "spotify-mania");
const theme = join(root, "dist", "theme", "SpotifyMania");
if (!existsSync(join(app, "index.js")) || !existsSync(join(theme, "user.css"))) {
  console.error("dist/ is missing. Run `npm run build` first.");
  process.exit(1);
}

const INSTALL = [
  `spotify!mania ${version}`,
  "",
  "Needs Spotify (desktop) with Spicetify installed: https://spicetify.app",
  "",
  "1. Find your Spicetify folder: run  spicetify path userdata",
  "   (usually %APPDATA%\\spicetify on Windows, ~/.config/spicetify elsewhere).",
  "2. Copy  CustomApps/spotify-mania  into its CustomApps folder,",
  "   and  Themes/SpotifyMania  into its Themes folder.",
  "3. First time only, run these one at a time:",
  "     spicetify config custom_apps spotify-mania",
  "     spicetify config current_theme SpotifyMania color_scheme SpotifyMania",
  "     spicetify config inject_theme_js 1 inject_css 1 replace_colors 1",
  "4. Every time (install and updates):  spicetify apply   (restarts Spotify)",
  "",
  "Full guide and troubleshooting: https://github.com/AirJunior/spotify-mania/blob/main/docs/INSTALL.md",
  "",
].join("\r\n");

/** [path in zip, contents] for every file. */
const entries = [["INSTALL.txt", Buffer.from(INSTALL)]];
const addDir = (base, dir, prefix) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) addDir(base, full, prefix);
    else entries.push([`${prefix}/${relative(base, full).split(sep).join("/")}`, readFileSync(full)]);
  }
};
addDir(app, app, "CustomApps/spotify-mania");
addDir(theme, theme, "Themes/SpotifyMania");

// ZIP (PKWARE APPNOTE): local headers + data, then the central directory.
const parts = [];
const central = [];
let offset = 0;
const dosTime = 0x0000; // 00:00:00
const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed date: reproducible archives
for (const [name, data] of entries) {
  const nameBuf = Buffer.from(name, "utf8");
  const comp = deflateRawSync(data, { level: 9 });
  const crc = crc32(data) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(dosTime, 10);
  local.writeUInt16LE(dosDate, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  parts.push(local, nameBuf, comp);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4);
  cen.writeUInt16LE(20, 6);
  cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(8, 10);
  cen.writeUInt16LE(dosTime, 12);
  cen.writeUInt16LE(dosDate, 14);
  cen.writeUInt32LE(crc, 16);
  cen.writeUInt32LE(comp.length, 20);
  cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(nameBuf.length, 28);
  cen.writeUInt32LE(offset, 42);
  central.push(cen, nameBuf);
  offset += local.length + nameBuf.length + comp.length;
}
const cenSize = central.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(cenSize, 12);
end.writeUInt32LE(offset, 16);

mkdirSync(join(root, "release"), { recursive: true });
const zip = join(root, "release", `spotify-mania-${version}.zip`);
rmSync(zip, { force: true });
writeFileSync(zip, Buffer.concat([...parts, ...central, end]));
console.log(`Packaged ${zip} (${entries.length} files, ${(offset / 1e6).toFixed(1)} MB)`);
