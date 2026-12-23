"""Generate natural neural-voice MP3 files for the speaking-850 handbook.

Outputs (relative to this directory):
  audio/<code>-p.mp3          entry pattern
  audio/<code>-e1..e3.mp3     entry examples
  audio/word-<code>.mp3       base headwords
  audio/guide-p.mp3           guide sample pattern
  audio/guide-v1..v3.mp3      guide variants
  audio/scene-<id>-q<n>.mp3   scenario questions
  audio/scene-<id>-a<n>-<k>.mp3 scenario answers
  audio/scene-<id>-ref.mp3    scenario reference opening

Existing non-empty files are skipped, so the script can be resumed.
"""
import asyncio
import json
import os
import re
import sys

import edge_tts

BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(BASE, "data", "handbook.json")
AUDIO = os.path.join(BASE, "audio")
VOICE = "en-GB-RyanNeural"
CONCURRENCY = 16

SYNTH = {
    "…": "...",
    "–": "-",
    "—": "-",
    "’": "'",
    "‘": "'",
    "“": '"',
    "”": '"',
}


def clean_tts(text):
    s = str(text or "")
    for a, b in SYNTH.items():
        s = s.replace(a, b)
    s = s.replace(" / ", ", ")
    s = s.replace("/", ", ")
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"\s+([.,;!?])", r"\1", s)
    return s.strip()


def build_jobs(data):
    jobs = []
    for e in data["entries"]:
        code = e["code"]
        if e.get("headword"):
            jobs.append((os.path.join(AUDIO, f"word-{code}.mp3"), e["headword"]))
        jobs.append((os.path.join(AUDIO, f"{code}-p.mp3"), e["pattern"]))
        for i, ex in enumerate(e["examples"], start=1):
            jobs.append((os.path.join(AUDIO, f"{code}-e{i}.mp3"), ex["en"]))
    g = data["guide"]
    jobs.append((os.path.join(AUDIO, "guide-p.mp3"), g["example"]["pattern"]))
    for i, v in enumerate(g["example"]["variants"], start=1):
        jobs.append((os.path.join(AUDIO, f"guide-v{i}.mp3"), v["en"]))
    for s in data["scenarios"]:
        sid = s["id"]
        jobs.append((os.path.join(AUDIO, f"scene-{sid}-ref.mp3"), s["reference"]))
        for q in s["questions"]:
            n = q["n"]
            jobs.append((os.path.join(AUDIO, f"scene-{sid}-q{n}.mp3"), q["q"]))
            for k, a in enumerate(q["answers"], start=1):
                jobs.append((os.path.join(AUDIO, f"scene-{sid}-a{n}-{k}.mp3"), a["en"]))
    return jobs


async def main():
    with open(DATA, encoding="utf-8") as f:
        data = json.load(f)
    os.makedirs(AUDIO, exist_ok=True)
    jobs = build_jobs(data)
    pending = [(p, clean_tts(t)) for p, t in jobs if t and not (os.path.exists(p) and os.path.getsize(p) > 0)]
    print(f"jobs={len(jobs)} pending={len(pending)} voice={VOICE}", flush=True)
    sem = asyncio.Semaphore(CONCURRENCY)
    done = 0
    failed = []
    total_pending = len(pending)

    async def run_one(path, text):
        nonlocal done
        async with sem:
            for attempt in range(1, 4):
                try:
                    await edge_tts.Communicate(text, VOICE).save(path)
                    if os.path.exists(path) and os.path.getsize(path) > 0:
                        break
                    raise RuntimeError("empty output")
                except Exception as exc:  # noqa: BLE001
                    if attempt == 3:
                        failed.append((path, text, str(exc)))
                        print("FAIL", os.path.basename(path), str(exc)[:120], flush=True)
                    else:
                        await asyncio.sleep(1.5 * attempt)
        done += 1
        if done % 100 == 0 or done == total_pending:
            print(f"progress {done}/{total_pending} failed={len(failed)}", flush=True)

    await asyncio.gather(*(run_one(p, t) for p, t in pending))
    print(f"FINISHED done={done} failed={len(failed)}", flush=True)
    if failed:
        with open(os.path.join(BASE, "audio_failures.json"), "w", encoding="utf-8") as f:
            json.dump([{"path": p, "text": t, "error": e} for p, t, e in failed], f, ensure_ascii=False, indent=1)
        sys.exit(2)


if __name__ == "__main__":
    asyncio.run(main())
