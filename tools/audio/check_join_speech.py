"""Offline second opinions on bilingual joins. No uploads or synthesis."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

import av
import numpy as np
from faster_whisper.vad import get_vad_model

ROOT = Path("build/narration")
REVIEW = ROOT / "recode/review"


def pcm(asset):
    if not re.fullmatch("[a-f0-9]{64}", asset):
        raise ValueError("Unexpected asset name")
    path = ROOT / "recode" / asset
    data = (path if path.exists() else ROOT / "release" / asset).read_bytes()
    if sha256(data).hexdigest() != asset:
        raise ValueError("Master hash mismatch")
    return np.frombuffer(data, "<i2", offset=4 + int.from_bytes(data[:4], "big"))


def master(run):
    data = np.concatenate([pcm(asset) for asset in run["assets"]])
    if len(data) != run["cuts"][-1] or len(data) != run["before"][-1]:
        raise ValueError("Unexpected take length")
    return data


def audio(data):
    # Resample once per uninterrupted performance, including the filter tail.
    resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
    frame = av.AudioFrame.from_ndarray(data[None, :], format="s16", layout="mono")
    frame.sample_rate = 24000
    frames = resampler.resample(frame) + resampler.resample(None)
    return np.concatenate([f.to_ndarray()[0] for f in frames])


def key(doc, row):
    return doc, row["group"], row["line"]


def detect(run, wave, joins, model):
    # Silero v6 returns one estimate per 32 ms. Retain the local trace
    # because recurrent detectors can remain active after a word ends.
    probs = model(np.pad(wave, (0, -len(wave) % 512))).reshape(-1)
    for i, line in enumerate(run["lines"]):
        join = joins.get(key(run["doc"], line))
        if join is None:
            continue
        for phase in ("before", "cuts"):
            pos = run[phase][i] // 768
            trace = probs[max(0, pos - 2):pos + 3]
            join[phase + "VAD"] = [round(float(v), 4) for v in trace]


def script(run):
    doc = run["doc"]
    path = next(Path("build/audio-catalog").glob("[0-7]/" + doc))
    data = path.read_bytes()
    if sha256(data).hexdigest() != doc:
        raise ValueError("Script hash mismatch")
    groups = json.loads(data)
    # Catalog addresses count UTF-16 code units.
    return [groups[line["group"]].encode("utf-16-le")[line["base"] * 2:]
            .decode("utf-16-le").split("\n\n")[0] for line in run["lines"]]


def inspect(run, wave, joins, model):
    texts = script(run)
    for i, line in enumerate(run["lines"]):
        join = joins.get(key(run["doc"], line))
        if not join or not (join["unsafe"] or join["finalCharConflict"]
                            or join["after"] > -45):
            continue
        center = run["cuts"][i]
        index = i if line["lang"] == "en" else i - 1
        start = max(0, center - (36000 if index == i else 120000)) // 3 * 2
        end = (center + (120000 if index == i else 36000)) // 3 * 2
        segments, _ = model.transcribe(
            wave[start:end], language="en", word_timestamps=True,
            beam_size=3, condition_on_previous_text=False, vad_filter=False)
        join["english"] = texts[index]
        join["words"] = [
            [w.word.strip(), round(1000 * (w.start + start / 16000 - center / 24000)),
             round(1000 * (w.end + start / 16000 - center / 24000)), round(w.probability, 2)]
            for segment in segments for w in segment.words
        ]


def splices(run, data):
    # Measure the step at the actual skip across the muted language.
    previous = {}
    for i, line in enumerate(run["lines"]):
        lang = line["lang"]
        j = previous.get(lang)
        previous[lang] = i
        if j is None or j + 1 == i:
            continue
        row = dict(line, doc=run["doc"])
        for phase in ("before", "cuts"):
            left, right = run[phase][j + 1], run[phase][i]
            row[phase] = abs(int(data[left - 1]) - int(data[right]))
        yield row


def english_edge(row):
    # Require a unique verbatim three-word match. Never use the guessed
    # transcription of the adjacent Pali as evidence for moving an edit.
    incoming = row["lang"] == "en"
    def token(s):
        return re.sub(r"[^a-z0-9]", "", s.lower())
    expected = [token(w) for w in row["english"].split()]
    target = expected[:3] if incoming else expected[-3:]
    if len(target) < 3 or not all(target):
        return None
    words = row["words"]
    heard = [token(w[0]) for w in words]
    matches = [i for i in range(len(words) - 2) if heard[i:i + 3] == target]
    if len(matches) != 1:
        return None
    index = matches[0]
    return words[index][1] if incoming else words[index + 2][2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true",
                        help="Fail on any new large splice step or sustained speech flag")
    parser.add_argument("--english", action="store_true",
                        help="Use an already cached base.en model on flagged joins")
    args = parser.parse_args()
    timelines = json.loads((REVIEW / "timelines.json").read_text())
    rows = json.loads((REVIEW / "joins.json").read_text())
    joins = {key(row["doc"], row): row for row in rows}
    if len(joins) != len(rows):
        raise ValueError("Duplicate join")
    vad = get_vad_model()
    if args.english:
        from faster_whisper import WhisperModel
        english = WhisperModel("base.en", device="cpu", compute_type="int8",
                               cpu_threads=4, local_files_only=True)
    skips = []
    for run in timelines:
        data = master(run)
        skips.extend(splices(run, data))
        wave = audio(data)
        detect(run, wave, joins, vad)
        if args.english:
            inspect(run, wave, joins, english)
    for lang in ("pi", "en"):
        subset = [r for r in skips if r["lang"] == lang]
        print(lang, len(subset), "steps above -45 dBFS before, after, new",
              sum(r["before"] > 184 for r in subset),
              sum(r["cuts"] > 184 for r in subset),
              sum(r["before"] <= 184 < r["cuts"] for r in subset))
    (REVIEW / "splices.json").write_text(json.dumps(skips))
    for row in rows:
        if "words" in row:
            row["englishEdgeMs"] = english_edge(row)
    for phase in ("beforeVAD", "cutsVAD"):
        print(phase, Counter("short" if len(r[phase]) < 5 else
                             "active" if min(r[phase]) >= .5 else "other"
                             for r in rows))
    print("English windows", sum("words" in r for r in rows))
    (REVIEW / "speech.json").write_text(json.dumps(rows, ensure_ascii=False))
    if args.check:
        if not skips or not rows or any(len(r[k]) != 5 for r in rows
                                        for k in ("beforeVAD", "cutsVAD")):
            raise SystemExit("Incomplete join coverage")
        if any(r["before"] <= 184 < r["cuts"] for r in skips):
            raise SystemExit("New large splice step in splices.json")
        if any(min(r["beforeVAD"]) < .5 <= min(r["cutsVAD"]) for r in rows):
            raise SystemExit("New sustained speech flag in speech.json")


if __name__ == "__main__":
    main()
