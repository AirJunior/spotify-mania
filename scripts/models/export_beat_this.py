# Converts Beat This! small0 (MIT, CPJKU) to ONNX and writes reference data
# (spectrogram, logits, beats) from the original PyTorch pipeline for checking
# the TypeScript port. Run from the ml/ folder with the venv's python.
import json, sys, struct
import numpy as np
import torch

sys.path.insert(0, "beat_this")
from beat_this.inference import load_model, Audio2Beats, split_predict_aggregate
from beat_this.preprocessing import LogMelSpect

torch.manual_seed(0)
model = load_model("small0", "cpu")


class Wrap(torch.nn.Module):
    def __init__(self, m):
        super().__init__()
        self.m = m

    def forward(self, spect):  # (1, T, 128) -> (1, T, 2) logits [beat, downbeat]
        out = self.m(spect)
        return torch.stack([out["beat"], out["downbeat"]], dim=-1)


w = Wrap(model).eval()
dummy = torch.randn(1, 1500, 128)
torch.onnx.export(
    w, (dummy,), "beat_this_small.onnx", input_names=["spect"], output_names=["logits"],
    dynamic_axes={"spect": {1: "time"}, "logits": {1: "time"}}, opset_version=17, dynamo=False,
)
print("exported")

# Reference: a synthetic 20 s piece (kick/snare/hat at 120 BPM + a bass line) at 44.1 kHz.
sr = 44100
n = sr * 20
t = np.arange(n) / sr
y = np.zeros(n)
rng = np.random.default_rng(1)
for k in range(40):
    b = int(k * 0.5 * sr)
    env = np.exp(-np.arange(int(0.25 * sr)) / (0.04 * sr))
    seg = slice(b, min(n, b + len(env)))
    m = seg.stop - seg.start
    if k % 2 == 0:
        y[seg] += 0.8 * np.sin(2 * np.pi * 55 * np.arange(m) / sr) * env[:m]
    else:
        y[seg] += 0.4 * rng.standard_normal(m) * env[:m]
    hb = int((k * 0.5 + 0.25) * sr)
    hs = slice(hb, min(n, hb + 2000))
    y[hs] += 0.15 * rng.standard_normal(hs.stop - hs.start) * np.exp(-np.arange(hs.stop - hs.start) / 300)
y += 0.1 * np.sin(2 * np.pi * 110 * t) * (np.sin(2 * np.pi * 0.5 * t) > 0)
y = (y / np.max(np.abs(y)) * 0.9).astype(np.float32)
y.tofile("ref_audio_44100.f32")

a2b = Audio2Beats("small0", "cpu", dbn=False)
spect = a2b.signal2spect(y.astype(np.float64), sr)
beat_logits, down_logits = a2b.spect2frames(spect)
beats, downs = a2b.frames2beats(beat_logits, down_logits)
spect.numpy().astype(np.float32).tofile("ref_spect.f32")
np.stack([beat_logits.numpy(), down_logits.numpy()], -1).astype(np.float32).tofile("ref_logits.f32")
# Also the spectrogram from our own 22050 Hz resample input, to separate resampler error from STFT error.
import soxr
y22 = soxr.resample(y.astype(np.float64), in_rate=sr, out_rate=22050).astype(np.float32)
y22.tofile("ref_audio_22050.f32")
json.dump({"frames": int(spect.shape[0]), "beats": [float(x) for x in beats], "downbeats": [float(x) for x in downs]}, open("ref.json", "w"))
print("frames", spect.shape, "beats", len(beats), beats[:6], "downs", downs[:4])
