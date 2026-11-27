// Builds the Spicetify Custom App into dist/spotify-mania/.
// Output layout (what Spicetify expects in a CustomApps/<id>/ folder):
//   index.js      IIFE bundle ending in a global `render()` returning a React element
//   style.css     injected by Spicetify when the app's route loads
//   manifest.json name + sidebar icons
import { build } from "esbuild";
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const APP_ID = "spotify-mania";
const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = `${root}dist/${APP_ID}`;
const watch = process.argv.includes("--watch");

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const common = { bundle: true, logLevel: "info", target: "chrome120", minify: !watch, sourcemap: watch ? "inline" : false };

await build({
  ...common,
  entryPoints: [`${root}src/app/entry-spicetify.ts`],
  outfile: `${outDir}/index.js`,
  format: "iife",
  globalName: "SpotifyMania",
  // Spicetify calls the global `render` to mount the app.
  footer: { js: "const render=()=>SpotifyMania.default();" },
});

await build({
  ...common,
  entryPoints: [`${root}src/styles/main.css`],
  outfile: `${outDir}/style.css`,
});

copyFileSync(`${root}src/manifest.json`, `${outDir}/manifest.json`);
console.log(`Built ${outDir}`);

// Standalone test mode (no Spotify): open dist/standalone/index.html in a browser.
const standaloneDir = `${root}dist/standalone`;
rmSync(standaloneDir, { recursive: true, force: true });
mkdirSync(standaloneDir, { recursive: true });
await build({ ...common, entryPoints: [`${root}src/app/entry-standalone.ts`], outfile: `${standaloneDir}/app.js`, format: "iife" });
copyFileSync(`${outDir}/style.css`, `${standaloneDir}/style.css`);
copyFileSync(`${root}dev/index.html`, `${standaloneDir}/index.html`);
console.log(`Built ${standaloneDir}`);

// Theme: static CSS/colours + theme.js built from src/theme/entry-theme.ts.
const themeDir = `${root}dist/theme/SpotifyMania`;
rmSync(themeDir, { recursive: true, force: true });
mkdirSync(themeDir, { recursive: true });
await build({ ...common, entryPoints: [`${root}src/theme/entry-theme.ts`], outfile: `${themeDir}/theme.js`, format: "iife" });
for (const f of ["user.css", "color.ini"]) copyFileSync(`${root}theme/SpotifyMania/${f}`, `${themeDir}/${f}`);
console.log(`Built ${themeDir}`);

// Optional neural models for audio-file charts (models/README.md), loaded on demand from
// "smania-ml/". Spicetify copies a theme's assets/ folder into Spotify's xpui root.
const mlDirs = [`${themeDir}/assets/smania-ml`, `${standaloneDir}/smania-ml`];
for (const dir of mlDirs) {
  mkdirSync(dir, { recursive: true });
  await build({ ...common, logLevel: "warning", entryPoints: [`${root}src/analysis/ml/ml-entry.ts`], outfile: `${dir}/ml.mjs`, format: "esm" });
  for (const f of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) copyFileSync(`${root}node_modules/onnxruntime-web/dist/${f}`, `${dir}/${f}`);
  for (const f of ["beat_this_small.onnx", "basic_pitch_nmp.onnx"]) copyFileSync(`${root}models/${f}`, `${dir}/${f}`);
  cpSync(`${root}models/licenses`, `${dir}/licenses`, { recursive: true });
}
console.log(`Built model bundle in ${mlDirs.join(", ")}`);
