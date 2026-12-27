# OrbitalPay demo video

`OrbitalPay-Demo.mp4` — 2:37, 1920×1080 @ 30 fps, H.264 + AAC, narrated by **en-US-AndrewNeural** (Microsoft neural voice, rate +4%), with burned-in captions and a soft ambient music bed.

## Chapters

| Time | Chapter | What it shows |
|---|---|---|
| 0:00 | Intro | Brand reveal, tagline, Stellar Hacks: Full Orbit 2026 |
| 0:13 | 01 · The problem | No spend caps, no allowlist, no price proof → guardrails on-chain |
| 0:27 | 02 · How it works | Passkey SmartAccount, PriceGuard, PolicySigner, SAC payout diagram |
| 0:50 | 03 · Live on Stellar Testnet | Landing, treasury, guardrails + oracle panel, agent console happy path, receipt |
| 1:20 | 04 · Guardrails in action | Policy block (1005), stale oracle (2003), live ledger |
| 1:38 | 05 · x402 & merchants | Merchant portal, public checkout, x402 v2 flow, SmartAccount `__check_auth`, terminal proof |
| 2:03 | 06 · Built for Stellar Hacks | Tech stack chips + on-chain proof (contracts, tx hashes, tests) |
| 2:29 | Outro | Logo, live demo + source links |

## How it is built

Everything is reproducible from this folder:

| File | Purpose |
|---|---|
| `build_audio.py` | Synthesizes the narration per scene with `edge-tts` (`en-US-AndrewNeural`), captures word-boundary timings, builds `timeline.json` (scene starts, captions with punctuation restored). |
| `mix_audio.py` | Mixes narration + a synthesized ambient pad (numpy) → `mix.wav`. |
| `stage/index.html` | 1920×1080 motion-graphics stage; `window.renderAt(t)` renders any moment deterministically (scenes, Ken Burns screenshots, callouts, captions). |
| `shots/*.png` | Real 2× screenshots of the running app (landing, user, guardrails, agent console idle/running/done, receipt, policy block, stale oracle, ledger, merchant, checkout). |
| `stage/timeline.js` | `timeline.json` wrapped as `window.__TIMELINE__`. |

Rebuild (requires Playwright + Chromium and an ffmpeg binary):

```bash
python3 build_audio.py                 # narration + timeline.json (edge-tts, cached)
python3 -c "from pathlib import Path; Path('stage/timeline.js').write_text('window.__TIMELINE__ = '+Path('timeline.json').read_text()+';')"
# serve the repo root on :8811, then capture frames with Playwright (window.renderAt(t) → JPEG per frame at 30 fps)
python3 mix_audio.py                   # voice + music → mix.wav
ffmpeg -framerate 30 -i frames/f_%05d.jpg -i mix.wav -c:v libx264 -preset slow -crf 17 \
  -pix_fmt yuv420p -profile:v high -level 4.1 -r 30 -c:a aac -b:a 192k -ar 48000 \
  -movflags +faststart -shortest OrbitalPay-Demo.mp4
```

All footage is of the real app running on Stellar Testnet; the mobile-money payout and CCTP burn are labelled as simulators on screen, matching the README's "Real vs simulated" table.
