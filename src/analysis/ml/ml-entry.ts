// Separate ES module (smania-ml/ml.mjs), loaded only when a chart is generated
// from an audio file, so onnxruntime never weighs on the app's startup.
// onnxruntime-web (MIT, Microsoft) runs the models on the CPU via WebAssembly,
// single-threaded (Spotify's page is not cross-origin isolated).

import * as ort from "onnxruntime-web/wasm";
import { MODEL_FILES, modelsFromSessions } from "./ort-models.ts";
import type { Models } from "./enhance.ts";

export async function createModels(base: string): Promise<Models> {
  ort.env.wasm.wasmPaths = base;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const opts = { executionProviders: ["wasm"], graphOptimizationLevel: "all" as const };
  const [beats, pitch] = await Promise.all([ort.InferenceSession.create(base + MODEL_FILES.beats, opts), ort.InferenceSession.create(base + MODEL_FILES.pitch, opts)]);
  return modelsFromSessions(ort as never, beats as never, pitch as never);
}
