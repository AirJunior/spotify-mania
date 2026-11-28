// npm run update — gets the latest version and installs it into Spotify:
// git pull, npm install, build, copy into Spicetify, spicetify apply.
// Your charts, personal bests and settings live in Spotify and are kept.

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (cmd, label) => {
  console.log(`\n▶ ${label}\n  ${cmd}`);
  execSync(cmd, { cwd: root, stdio: "inherit" });
};

if (!existsSync(`${root}.git`)) {
  console.error("This folder wasn't cloned with git, so it can't pull updates by itself.\nDownload the latest version from https://github.com/AirJunior/spotify-mania (Code → Download ZIP, or Releases), then run: npm install, npm run build, npm run install-app, spicetify apply.");
  process.exit(1);
}

try {
  run("git pull --ff-only", "Getting the latest version");
} catch {
  console.error("\ngit pull didn't complete. If you changed files in this folder, keep a copy and run `git stash` (or discard the changes), then try `npm run update` again.");
  process.exit(1);
}
run("npm install", "Installing dependencies");
run("npm run build", "Building");
run("node scripts/install.mjs", "Copying into Spicetify");

try {
  execSync("spicetify --version", { stdio: "ignore" });
} catch {
  console.log("\nAlmost done: run `spicetify apply` to load the new version into Spotify (the spicetify command wasn't found from here).");
  process.exit(0);
}
run("spicetify apply", "Loading it into Spotify");
console.log("\n✓ Up to date. Spotify restarts with the new version.");
