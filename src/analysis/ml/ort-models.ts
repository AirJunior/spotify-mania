// Wraps two onnxruntime sessions as the generator's model functions. Shared by
// the browser bundle (ml-entry.ts) and the tests (onnxruntime-web in Node), so
// both run exactly the same tensor plumbing.

import type { Models } from "./enhance.ts";

/** The parts of onnxruntime's API used here (structural, to avoid a type dependency in the main bundle). */
export interface OrtLike {
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
}
export interface SessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>>;
}

export const MODEL_FILES = { beats: "beat_this_small.onnx", pitch: "basic_pitch_nmp.onnx" } as const;

export function modelsFromSessions(ort: OrtLike, beats: SessionLike, pitch: SessionLike): Models {
  return {
    beats: async (spect, frames) => (await beats.run({ spect: new ort.Tensor("float32", spect, [1, frames, 128]) }))["logits"]!.data as Float32Array,
    pitch: async (windows, n) => {
      const o = await pitch.run({ "serving_default_input_2:0": new ort.Tensor("float32", windows, [n, 43844, 1]) });
      // Output names as mapped in basic_pitch/inference.py: :1 note, :2 onset, :0 contour.
      return { note: o["StatefulPartitionedCall:1"]!.data as Float32Array, onset: o["StatefulPartitionedCall:2"]!.data as Float32Array };
    },
  };
}
