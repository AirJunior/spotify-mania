# Models

Optional neural models used when generating charts from a **local audio file**.
They are never used on Spotify's audio (which the app cannot and does not read).

| File | Model | Source | Licence | SHA-256 |
|---|---|---|---|---|
| `beat_this_small.onnx` | Beat This! `small0` beat and downbeat tracker (Foscarin, Schlüter & Widmer, ISMIR 2024) | [CPJKU/beat_this](https://github.com/CPJKU/beat_this) at `b95c8ab`, checkpoint `small0`, converted to ONNX (opset 17) with [`scripts/models/export_beat_this.py`](../scripts/models/export_beat_this.py) | MIT (code and weights), see `licenses/beat_this-MIT.txt` | `79561c98…0923` |
| `basic_pitch_nmp.onnx` | Basic Pitch note transcription (Bittner et al., ICASSP 2022) | Official ONNX export, [spotify/basic-pitch](https://github.com/spotify/basic-pitch) `basic_pitch/saved_models/icassp_2022/nmp.onnx` at `fa5997a`, unmodified | Apache-2.0, see `licenses/basic-pitch-Apache-2.0.txt` and `licenses/basic-pitch-NOTICE.txt` | `2c3c1d14…a0ec` |

Runtime: [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web) 1.31.1 (MIT, `licenses/onnxruntime-MIT.txt`), WebAssembly, single-threaded CPU.

## Checks done

- The converted Beat This! model, run with onnxruntime-web, matches the PyTorch model's logits to within 3·10⁻⁵ on a 20 s reference piece.
- The TypeScript spectrogram matches the reference `LogMelSpect` to within 10⁻⁴, and the full TypeScript pipeline gives the same beats and downbeats as the reference `Audio2Beats` (41/41 and 11/11, within 20 ms).
- Basic Pitch: a synthetic 12-note melody is transcribed with every pitch correct and every start within 20 ms (see `test/ml.test.ts`).

Note that some of Beat This!'s training data is under restrictive licences; the authors release the weights under MIT and leave that assessment to users.

## Rebuilding `beat_this_small.onnx`

Python with `torch` (CPU), `torchaudio`, `onnx`, `onnxscript`, `einops`, `rotary-embedding-torch`, `soxr`, `numpy`; clone `CPJKU/beat_this` next to the script, then run `python scripts/models/export_beat_this.py`. It downloads the `small0` checkpoint, writes the ONNX file and reference outputs.
