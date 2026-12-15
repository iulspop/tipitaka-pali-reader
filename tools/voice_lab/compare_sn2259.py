"""SN 22.59 listening study. Requires NumPy, ffmpeg and the reader corpus.

Run with --assemble to rebuild the comparison from cached recordings.
Use --assemble --render to also purchase missing takes from ElevenLabs.
"""

from server import Corpus, ROOT, MODEL, FORMAT, api_key, read_pack
import base64, hashlib, http.client, json, re, sys

out = ROOT / "build/english-tts/sn2259"
out.mkdir(exist_ok=True, parents=True)


def clean(s):
    s = re.sub(r"^\d+\.\s*|\s*\[[^]]*\]", "", s.strip())
    s = re.sub(r"… pe …|\.\.\.", "…", s)
    s = s.replace("‘‘ ", "“").replace("‘ ", "‘").replace(" ’’", "”").replace(" ’", "’")
    return re.sub(r"([’”]) ti\b", r"\1ti", s)


def passage():
    c = Corpus()
    d = c.docs[c.search("SN 22.59")[0]["id"]]
    pairs = [
        (clean(s), clean(e))
        for _, _, k, _, langs in c.volumes[d["book"]][1]
        for (p, l, s), e in zip(read_pack(k), read_pack(langs["en"]), strict=True)
        if d["start"] <= p < d["end"]
    ]
    assert len(pairs) == 57 and all(s and e for s, e in pairs)
    return pairs


def render(lines):
    text = "\n\n".join(lines)
    body = json.dumps(
        dict(
            model_id=MODEL,
            seed=42,
            settings={"stability": 0},
            inputs=[dict(voice_id="JBFqnCBsd6RMkjVDRZzb", text=text)],
        )
    ).encode()
    stem = hashlib.sha256(FORMAT.encode() + body).hexdigest()
    mp3 = out / (stem + ".mp3")
    timing = out / (stem + ".json")
    if not (mp3.exists() and timing.exists()):
        if "--render" not in sys.argv:
            raise RuntimeError("Add --render to buy missing audio.")
        conn = http.client.HTTPSConnection("api.elevenlabs.io", timeout=600)
        print("Request", len(text), flush=True)
        conn.request(
            "POST",
            "/v1/text-to-dialogue/with-timestamps?output_format=" + FORMAT,
            body,
            {"Content-Type": "application/json", "xi-api-key": api_key()},
        )
        response = conn.getresponse()
        data = response.read()
        if response.status != 200:
            raise RuntimeError((response.status, data[:350]))
        result = json.loads(data)
        mp3.write_bytes(base64.b64decode(result.pop("audio_base64")))
        timing.write_text(json.dumps(result))
    a = json.loads(timing.read_text())["alignment"]
    assert "".join(a["characters"]) == text
    print(len(text), mp3.name, a["character_end_times_seconds"][-1], flush=True)
    return mp3, a


if __name__ == "__main__":
    pairs = passage()
    for name, lines in [
        ("joint", sum(pairs, ())),
        ("pi", [r[0] for r in pairs]),
        ("en", [r[1] for r in pairs]),
    ]:
        (out / (name + ".txt")).write_text("\n\n".join(lines))
        if name in sys.argv:
            render(lines)


def assemble():
    import numpy as np
    import secrets, subprocess, shutil

    sr = 44100
    pairs = passage()
    lines = sum(pairs, ())
    joint, both = render(lines)

    def markers(texts, alignment):
        i = 0
        for line in texts:
            yield (
                alignment["character_start_times_seconds"][i],
                alignment["character_end_times_seconds"][i + len(line) - 1],
            )
            i += len(line) + 2

    def split(texts):
        audio, alignment = render(texts)
        raw = subprocess.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(audio),
                "-ac",
                "1",
                "-ar",
                str(sr),
                "-f",
                "f32le",
                "-",
            ]
        )
        x = np.frombuffer(raw, dtype="<f4")
        marks = list(markers(texts, alignment))
        assert abs(marks[-1][1] - len(x) / sr) < 2
        size = 441
        level = np.sqrt(
            np.mean(x[: len(x) // size * size].reshape(-1, size) ** 2, axis=1)
        )
        smooth = np.convolve(level, np.ones(5) / 5, mode="same")
        cuts = [0]
        for i, ((_, end), (start, _)) in enumerate(zip(marks, marks[1:])):
            mid = (end + start) * 50
            zone = np.arange(round(end * 100) - 13, round(start * 100) + 14)
            score = smooth[zone] + 0.0001 * abs(zone - mid)
            cut = zone[score.argmin()]
            if smooth[cut] > .006:
                # Some timestamps land inside the first syllable after a long pause.
                zone = np.arange(round(end * 100) - 34, round(start * 100) + 35)
                cut = zone[(smooth[zone] + .0001 * abs(zone - mid)).argmin()]
            cuts.append(int(cut * size))
            if smooth[cut] > 0.01:
                print(
                    "Review boundary", i, round(float(smooth[cut]), 3), texts[i][-24:]
                )
        cuts.append(len(x))
        for i, (left, right) in enumerate(zip(cuts, cuts[1:])):
            start, end = marks[i]
            # Keep the room tone near each line and taper only the outer 5 ms.
            while left + size < (start - 0.13) * sr and level[left // size] < 0.003:
                left += size
            while right - size > (end + 0.16) * sr and level[right // size - 1] < 0.003:
                right -= size
            clip = x[left:right].copy()
            assert len(clip) > 0.22 * sr and end > start
            fade = np.linspace(0, 1, 220)
            clip[:220] *= fade
            clip[-220:] *= fade[::-1]
            yield clip

    order = out / "order.json"
    if not order.exists():
        order.write_text(
            json.dumps(secrets.choice([["joint", "split"], ["split", "joint"]]))
        )
    items = {}
    for label, kind in zip("AB", json.loads(order.read_text()), strict=True):
        target = out / (label + ".mp3")
        if kind == "joint":
            shutil.copyfile(joint, target)
            starts = [max(0, a - 0.08) for a, b in markers(lines, both)]
        else:
            starts = []
            parts = []
            n = 0
            for row in zip(*map(split, zip(*pairs)), strict=True):
                for j, clip in enumerate(row):
                    starts.append(n / sr)
                    pause = np.zeros(
                        round(sr * (0.24 if j == 0 else 0.38)), dtype="<f4"
                    )
                    parts.extend([clip, pause])
                    n += len(clip) + len(pause)
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "error",
                    "-f",
                    "f32le",
                    "-ar",
                    str(sr),
                    "-ac",
                    "1",
                    "-i",
                    "pipe:0",
                    "-b:a",
                    "128k",
                    str(target),
                ],
                input=np.concatenate(parts).tobytes(),
                check=True,
            )
        assert len(starts) == len(lines) and all(
            x < y for x, y in zip(starts, starts[1:])
        )
        items[label] = dict(starts=starts, kind=kind)
    (out / "study.json").write_text(json.dumps(dict(lines=lines, items=items)))


if __name__ == "__main__" and "--assemble" in sys.argv:
    assemble()
