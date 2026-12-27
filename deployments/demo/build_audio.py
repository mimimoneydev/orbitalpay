#!/usr/bin/env python3
"""Generate the narrated voiceover (en-US-AndrewNeural) and the video timeline.

Outputs (next to this file):
  audio/s0_intro.mp3 ... s7_outro.mp3   per-scene narration
  audio/words.json                       word-boundary timings
  timeline.json                          absolute scene + caption timings
"""
import asyncio
import json
import subprocess
from pathlib import Path

import edge_tts

HERE = Path(__file__).resolve().parent
AUDIO = HERE / "audio"
AUDIO.mkdir(parents=True, exist_ok=True)

FFMPEG = "/private/tmp/vidtools/node_modules/ffmpeg-static/ffmpeg"
VOICE = "en-US-AndrewNeural"
RATE = "+4%"

LEAD = 0.45   # silence before narration starts in a scene
TAIL = 0.75   # breathing room after narration ends

SCENES = [
    {
        "id": "s0_intro",
        "chapter": "",
        "min": 11.0,
        "text": "Every day, AI agents buy APIs, GPU time, and cloud services on their own. But who sets the limits? Meet OrbitalPay: on-chain spend limits for AI agents, built on Stellar.",
    },
    {
        "id": "s1_problem",
        "chapter": "01 · The problem",
        "min": 13.0,
        "text": "Give an agent a wallet, and it can drain it. There are no spend caps, no merchant allowlist, and no proof of the price it actually paid. OrbitalPay moves every one of those guardrails on-chain, where code enforces them, not policy.",
    },
    {
        "id": "s2_arch",
        "chapter": "02 · How it works",
        "min": 20.0,
        "text": "At the center is a passkey-controlled Soroban smart account. The passkey, not a server key, authorizes every payment and withdrawal. Every payment then passes two on-chain guardrails: PriceGuard verifies a dual-source oracle median for freshness and deviation, and PolicySigner enforces per-transaction caps, a daily limit, and an allowlisted merchant set.",
    },
    {
        "id": "s3_tour",
        "chapter": "03 · Live on Stellar Testnet",
        "min": 26.0,
        "text": "This is the live app, running on Stellar Testnet. The treasury holds real U S D C and E U R C, with live oracle feeds from Reflector and independent FX references. Now run the happy path. The agent fetches an H T T P four-oh-two invoice, PriceGuard verifies the exchange rate, PolicySigner approves the spend, the passkey signs, and the smart account settles on Soroban. The escrow receipt is recorded, and the merchant is paid out in Ugandan shillings.",
    },
    {
        "id": "s4_guards",
        "chapter": "04 · Guardrails in action",
        "min": 17.0,
        "text": "Now try to break it. A hundred-and-twenty-dollar checkout hits the fifty-dollar cap, and it is blocked on-chain with error ten-oh-five. No funds move. Next, age the E U R C against U G X feed: PriceGuard rejects it before PolicySigner even runs. Stale oracle, error twenty-oh-three.",
    },
    {
        "id": "s5_x402",
        "chapter": "05 · x402 & merchants",
        "min": 22.0,
        "text": "On the merchant side, every invoice becomes a standard X four-oh-two payment request. Any X four-oh-two client can pay it: four-oh-two Payment Required, a signed payment, two hundred O K, settled by our facilitator. And the smart account can pay X four-oh-two invoices directly, because it implements Soroban's custom account hook. The passkey signs, and both guardrails run on-chain inside check-auth.",
    },
    {
        "id": "s6_tech",
        "chapter": "06 · Built for Stellar Hacks: Full Orbit",
        "min": 22.0,
        "text": "Under the hood: four Rust contracts on Soroban, WebAuthn passkeys, the X four-oh-two exact scheme, Reflector oracles, S E P twenty-four and S E P thirty-one payout flows, and U S D C and E U R C Stellar Asset Contracts. Twenty-five contract tests and twenty-eight end-to-end checks pass against live Testnet. Everything is open source, with a live demo and every transaction hash in the readme.",
    },
    {
        "id": "s7_outro",
        "chapter": "",
        "min": 7.5,
        "text": "OrbitalPay. Agent payments, within limits.",
    },
]


async def synth(scene: dict) -> None:
    mp3 = AUDIO / f"{scene['id']}.mp3"
    wj = AUDIO / f"{scene['id']}.words.json"
    if mp3.exists() and wj.exists() and mp3.stat().st_size > 2000 and json.loads(wj.read_text()):
        print(f"  {scene['id']}: cached")
        return
    last_err = None
    for attempt in range(5):
        try:
            words = []
            comm = edge_tts.Communicate(scene["text"], VOICE, rate=RATE, boundary="WordBoundary")
            buf = bytearray()
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    buf.extend(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    words.append(
                        {
                            "offset": chunk["offset"] / 1e7,
                            "duration": chunk["duration"] / 1e7,
                            "text": chunk["text"],
                        }
                    )
            if len(buf) < 2000 or not words:
                raise RuntimeError("empty synthesis")
            mp3.write_bytes(bytes(buf))
            wj.write_text(json.dumps(words, indent=1))
            print(f"  {scene['id']}: {len(words)} words")
            return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            print(f"  {scene['id']}: attempt {attempt + 1} failed ({type(exc).__name__}); retrying")
            await asyncio.sleep(2.5 * (attempt + 1))
    raise RuntimeError(f"synthesis failed for {scene['id']}: {last_err}")


def probe_duration(path: Path) -> float:
    proc = subprocess.run(
        [FFMPEG, "-hide_banner", "-i", str(path)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    out = proc.stdout
    for line in out.splitlines():
        if "Duration:" in line:
            t = line.split("Duration:")[1].split(",")[0].strip()
            h, m, s = t.split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return 0.0


def attach_punctuation(text: str, words: list) -> list:
    """Restore punctuation/case from the original script onto TTS word tokens."""
    import re

    tokens = text.split()
    out = []
    j = 0
    for w in words:
        core = re.sub(r"[^A-Za-z0-9]", "", w["text"]).lower()
        disp = w["text"]
        for k in range(j, min(j + 4, len(tokens))):
            tok = tokens[k]
            tcore = re.sub(r"[^A-Za-z0-9]", "", tok).lower()
            if tcore == core and tcore:
                disp = tok
                j = k + 1
                break
        out.append({"t0": w["t0"], "t1": w["t1"], "text": disp})
    return out


def merge_spelled_words(words: list) -> list:
    """Merge runs of single capital letters (U S D C) into acronyms (USDC)."""
    out = []
    run = []
    import re

    def letter(w):
        t = w["text"]
        return len(t) == 1 and t.isalpha() and t.isupper()

    for w in words:
        if letter(w):
            run.append(w)
            continue
        if run:
            if len(run) >= 2:
                tail = ""
                m = re.search(r"[^A-Za-z]+$", run[-1]["text"])
                if m:
                    tail = m.group(0)
                out.append({"t0": run[0]["t0"], "t1": run[-1]["t1"], "text": "".join(x["text"][0] for x in run) + tail})
            else:
                out.extend(run)
            run = []
        out.append(w)
    if run:
        if len(run) >= 2:
            out.append({"t0": run[0]["t0"], "t1": run[-1]["t1"], "text": "".join(x["text"][0] for x in run)})
        else:
            out.extend(run)
    return out


def build_captions(scenes: list) -> list:
    """Group absolute-time words into short caption lines."""
    lines = []
    for sc in scenes:
        cur = []
        for w in merge_spelled_words(sc["words_abs"]):
            cur.append(w)
            text = " ".join(x["text"] for x in cur)
            dur = cur[-1]["t1"] - cur[0]["t0"]
            ends_sentence = w["text"][-1] in ".!?:,"
            if len(cur) >= 8 or dur > 3.4 or (ends_sentence and len(cur) >= 4) or len(text) > 52:
                lines.append({"t0": round(cur[0]["t0"], 3), "t1": round(cur[-1]["t1"] + 0.25, 3), "text": text})
                cur = []
        if cur:
            lines.append(
                {
                    "t0": round(cur[0]["t0"], 3),
                    "t1": round(cur[-1]["t1"] + 0.25, 3),
                    "text": " ".join(x["text"] for x in cur),
                }
            )
    return lines


async def main() -> None:
    print("Synthesizing narration with", VOICE)
    for scene in SCENES:
        await synth(scene)

    timeline_scenes = []
    cursor = 0.0
    for scene in SCENES:
        mp3 = AUDIO / f"{scene['id']}.mp3"
        dur = probe_duration(mp3)
        words = json.loads((AUDIO / f"{scene['id']}.words.json").read_text())
        scene_len = max(scene["min"], LEAD + dur + TAIL)
        audio_start = cursor + LEAD
        words_abs = attach_punctuation(
            scene["text"],
            [
                {"t0": audio_start + w["offset"], "t1": audio_start + w["offset"] + w["duration"], "text": w["text"]}
                for w in words
            ],
        )
        timeline_scenes.append(
            {
                "id": scene["id"],
                "chapter": scene["chapter"],
                "start": round(cursor, 3),
                "end": round(cursor + scene_len, 3),
                "duration": round(scene_len, 3),
                "audioStart": round(audio_start, 3),
                "audioDur": round(dur, 3),
                "words_abs": words_abs,
            }
        )
        print(f"  {scene['id']:12s} audio {dur:5.2f}s  scene {scene_len:5.2f}s  start {cursor:6.2f}s")
        cursor += scene_len

    captions = build_captions(timeline_scenes)
    for i in range(len(captions) - 1):
        captions[i]["t1"] = min(captions[i]["t1"], round(captions[i + 1]["t0"] - 0.06, 3))
    timeline = {
        "fps": 30,
        "total": round(cursor, 3),
        "voice": VOICE,
        "scenes": timeline_scenes,
        "captions": captions,
    }
    (HERE / "timeline.json").write_text(json.dumps(timeline, indent=1))
    print(f"TOTAL {cursor:.2f}s  ({int(cursor // 60)}:{cursor % 60:05.2f})  captions {len(captions)}")


if __name__ == "__main__":
    asyncio.run(main())
