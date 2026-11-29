// Standalone entry: runs the game in a plain browser page, no Spotify needed.
import { mountGameApp } from "../ui/game-app.ts";
import { bindPreciseRanges } from "../ui/precise-range.ts";

const root = document.getElementById("app");
if (root) {
  root.classList.add("smania-root");
  bindPreciseRanges(document);
  mountGameApp(root);
}
