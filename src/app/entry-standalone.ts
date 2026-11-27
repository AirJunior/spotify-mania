// Standalone entry: runs the game in a plain browser page, no Spotify needed.
import { mountGameApp } from "../ui/game-app.ts";

const root = document.getElementById("app");
if (root) {
  root.classList.add("smania-root");
  mountGameApp(root);
}
