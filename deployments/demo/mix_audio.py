#!/usr/bin/env python3
"""Mix the per-scene narration with a soft ambient music bed -> mix.wav (48 kHz stereo)."""
import json
import subprocess
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
FFMPEG = "/private/tmp/vidtools/node_modules/ffmpeg-static/ffmpeg"
SR = 48000

tl = json.loads((HERE / "timeline.json").read_text())
total = float(tl["total"])
n_total = int(round(total * SR))


def decode(path: Path) -> np.ndarray:
    raw = subprocess.check_output(
        [FFMPEG, "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    )
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


# ---------------------------------------------------------------- voice track
voice = np.zeros(n_total + SR, dtype=np.float64)
for sc in tl["scenes"]:
    pcm = decode(HERE / "audio" / f"{sc['id']}.mp3")
    start = int(round(sc["audioStart"] * SR))
    end = min(len(voice), start + len(pcm))
    voice[start:end] += pcm[: end - start]
voice = voice[:n_total]
# gentle high-pass to remove rumble below 70 Hz
voice = voice - np.concatenate([[0.0], voice[:-1]]) * 0.985  # simple pre-emphasis-ish; keeps speech crisp


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x)) + 1e-12))


voice_rms = rms(voice[voice != 0]) if np.any(voice != 0) else 0.1
voice_peak = float(np.max(np.abs(voice)))
voice = voice / max(voice_peak, 1e-6) * 0.86
voice_rms = rms(voice[voice != 0])

# ---------------------------------------------------------------- music bed
t = np.arange(n_total + SR, dtype=np.float64) / SR
rng = np.random.default_rng(7)

CHORDS = [
    (61.74, [123.47, 185.00, 220.00, 277.18, 293.66]),   # Bm(add9)
    (49.00, [98.00, 146.83, 185.00, 246.94, 293.66]),    # Gmaj7
    (73.42, [146.83, 220.00, 277.18, 329.63, 369.99]),   # Dmaj9
    (55.00, [110.00, 164.81, 185.00, 277.18, 329.63]),   # A6
]
SEG = 8.0
XF = 2.6

left = np.zeros(n_total + SR, dtype=np.float64)
right = np.zeros(n_total + SR, dtype=np.float64)
sub = np.zeros(n_total + SR, dtype=np.float64)


def window(n: int, sr: int, seg: float, xf: float) -> np.ndarray:
    total_n = int(seg * sr)
    w = np.zeros(total_n)
    a = int(xf * sr)
    w[:a] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, a))
    w[-a:] = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, a))
    return w[:n]


idx = 0
pos = -1.5
while pos < total:
    root, notes = CHORDS[idx % len(CHORDS)]
    dur = SEG + XF
    n = int(dur * SR)
    s0 = int(pos * SR)
    if s0 < 0:
        s0 = 0
    if s0 >= n_total:
        break
    n = min(n, n_total - s0)
    tt = np.arange(n) / SR
    w = window(n, SR, dur, XF)
    trem = 1.0 + 0.12 * np.sin(2 * np.pi * 0.11 * tt + idx * 1.3)
    chord_l = np.zeros(n)
    chord_r = np.zeros(n)
    for k, f in enumerate(notes):
        for det, target in ((-0.0016, chord_l), (0.0016, chord_r)):
            ph = 2 * np.pi * f * (1 + det) * tt + k * 0.7
            tone = np.sin(ph) + 0.32 * np.sin(2 * ph) + 0.10 * np.sin(3 * ph)
            target += tone * (0.030 + 0.004 * k)
    chord_l *= w * trem
    chord_r *= w * trem
    left[s0:s0 + n] += chord_l
    right[s0:s0 + n] += chord_r
    sub_wave = np.sin(2 * np.pi * root * tt) * w * 0.10
    sub[s0:s0 + n] += sub_wave
    pos += SEG
    idx += 1

# soften with a one-pole low-pass (y[n] = y[n-1] + a*(x[n]-y[n-1]))
def lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    a = 1 - np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += a * (x[i] - acc)
        y[i] = acc
    return y


# vectorised approximation of a gentle low-pass via FFT
def fft_lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    X = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1 / SR)
    H = 1.0 / (1.0 + (freqs / cutoff) ** 2)
    return np.fft.irfft(X * H, n=len(x))


left = fft_lowpass(left, 1400)[: n_total + SR]
right = fft_lowpass(right, 1400)[: n_total + SR]
sub = fft_lowpass(sub, 160)[: n_total + SR]

# airy noise bed
noise = rng.standard_normal(n_total + SR) * 0.0035
noise = fft_lowpass(noise, 5200)[: n_total + SR]
left = (left + sub + noise)[:n_total]
right = (right + sub + noise * 0.9)[:n_total]

# global music envelope: fade in 2.5s, fade out 3.5s, dip slightly at intro/outro
env = np.ones(n_total)
fi = int(2.5 * SR)
fo = int(3.5 * SR)
env[:fi] = np.linspace(0, 1, fi) ** 1.5
env[-fo:] = np.linspace(1, 0, fo) ** 1.5
left *= env
right *= env

music_rms = (rms(left) + rms(right)) / 2
target = voice_rms * 10 ** (-19.0 / 20.0)
g = target / max(music_rms, 1e-9)
left *= g
right *= g

mix_l = voice + left
mix_r = voice + right
peak = max(float(np.max(np.abs(mix_l))), float(np.max(np.abs(mix_r))))
scale = 0.92 / peak
mix_l *= scale
mix_r *= scale

out = np.empty(2 * n_total, dtype=np.float32)
out[0::2] = mix_l
out[1::2] = mix_r
pcm16 = np.clip(out * 32767.0, -32768, 32767).astype("<i2")

wav_path = HERE / "mix.wav"
with wave.open(str(wav_path), "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(pcm16.tobytes())
print(f"mix.wav {n_total / SR:.2f}s  voice_rms={voice_rms:.4f} music_gain={g:.3f} peak={peak:.3f}")
