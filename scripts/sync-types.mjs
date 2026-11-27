// Copies Spicetify's type definitions (globals.d.ts) from the local Spicetify
// install into types/spicetify.d.ts. The file is not committed: it belongs to
// spicetify-cli and must match the installed version.
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir, platform } from "node:os";

const candidates = [];
if (process.env.SPICETIFY_TYPES) candidates.push(process.env.SPICETIFY_TYPES);
if (platform() === "win32") {
  const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
  candidates.push(join(local, "spicetify", "globals.d.ts"));
} else {
  candidates.push(join(homedir(), ".spicetify", "globals.d.ts"));
  candidates.push(join(homedir(), ".local", "share", "spicetify", "globals.d.ts"));
}

const source = candidates.find((p) => existsSync(p));
if (!source) {
  console.error(
    "Could not find Spicetify's globals.d.ts. Looked in:\n  " +
      candidates.join("\n  ") +
      "\nInstall Spicetify, or set SPICETIFY_TYPES to the file's path.",
  );
  process.exit(1);
}
copyFileSync(source, new URL("../types/spicetify.d.ts", import.meta.url));
console.log(`Spicetify types copied from ${source}`);
