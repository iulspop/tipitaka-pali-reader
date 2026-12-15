"""Derive two optional listening tracks from one timed SN 22.59 master."""

import json
import subprocess
import threading
from functools import lru_cache
from pathlib import Path

folder = Path(__file__).resolve().parents[2] / "build/english-tts/sn2259"
manifest = folder / "tracks.json"
lock = threading.Lock()


def prepare():
    import numpy as np
    from compare_sn2259 import passage, render

    lines = sum(passage(), ())
    master, alignment = render(lines)
    # Locate low-energy gaps at 10 ms resolution. The supplied timestamps
    # accumulate a small drift relative to the decoded MP3.
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(master),
            "-ac",
            "1",
            "-ar",
            "10000",
            "-f",
            "f32le",
            "-",
        ]
    )
    samples = np.frombuffer(raw, dtype="<f4")
    energy = np.sqrt(
        np.mean(samples[: len(samples) // 100 * 100].reshape(-1, 100) ** 2, axis=1)
    )
    smooth = np.convolve(energy, np.ones(5) / 5, mode="same")
    starts = alignment["character_start_times_seconds"]
    ends = alignment["character_end_times_seconds"]
    scale = len(energy) / ends[-1]
    cuts = [0]
    cursor = 0
    levels = []
    for line in lines[:-1]:
        cursor += len(line) + 2
        left, right = ends[cursor - 3] * scale, starts[cursor] * scale
        zone = np.arange(
            max(cuts[-1] + 1, round(left) - 35), min(len(smooth), round(right) + 36)
        )
        cut = int(
            zone[(smooth[zone] + 0.0001 * abs(zone - (left + right) / 2)).argmin()]
        )
        levels.append(float(smooth[cut]))
        if smooth[cut] > 0.006:
            raise ValueError(f"Review boundary after {line}")
        cuts.append(cut)
    cuts.append(len(energy))
    tracks = {"both": [t / 100 for t in cuts[:-1]]}
    for lang, offset in [("pi", 0), ("en", 1)]:
        spans = []
        for i in range(offset, len(lines), 2):
            a, b = cuts[i : i + 2]
            # Retain up to 100 ms of quiet on either side of the utterance.
            while b - a > 20 and energy[a : a + 10].max() < 0.002:
                a += 1
            while b - a > 20 and energy[b - 10 : b].max() < 0.002:
                b -= 1
            spans.append([a, b])
        tracks[lang] = spans
    manifest.write_text(json.dumps(dict(master=master.name, lines=lines, **tracks)))
    print(len(levels), "boundaries, maximum 50 ms RMS", max(levels))


@lru_cache(maxsize=2)
def extract(master, spans):
    # Only the two most recent requested MP3s live in memory. No derived
    # recording needs to be written to disk or sent to a speech provider.
    decoder = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        str(master),
        "-ac",
        "1",
        "-ar",
        "44100",
        "-f",
        "s16le",
        "-",
    ]
    encoder = [
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "s16le",
        "-ar",
        "44100",
        "-ac",
        "1",
        "-i",
        "-",
        "-b:a",
        "128k",
        "-f",
        "mp3",
        "-",
    ]
    stride = 441 * 2
    with (
        subprocess.Popen(decoder, stdout=subprocess.PIPE) as source,
        subprocess.Popen(
            encoder, stdin=subprocess.PIPE, stdout=subprocess.PIPE
        ) as dest,
    ):
        # Drain the encoded stream concurrently so the two pipes cannot stall.
        blocks = []
        reader = threading.Thread(target=lambda: blocks.append(dest.stdout.read()))
        reader.start()
        try:
            pos = 0
            for a, b in spans:
                source.stdout.read((a - pos) * stride)
                clip = source.stdout.read((b - a) * stride)
                if len(clip) != (b - a) * stride:
                    raise ValueError("Truncated master")
                dest.stdin.write(clip)
                dest.stdin.write(bytes(26 * stride))
                pos = b
            source.stdout.read()
        finally:
            dest.stdin.close()
            reader.join()
        if source.wait() or dest.wait():
            raise ValueError("Audio conversion failed")
        return blocks[0]


def media(name):
    study = json.loads(manifest.read_text())
    master = folder / study["master"]
    if name == "both":
        return master.read_bytes()
    with lock:
        return extract(master, tuple(map(tuple, study[name])))


if __name__ == "__main__":
    prepare()
