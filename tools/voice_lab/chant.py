"""Local SN 1.1 listening study. Run with uv, praat-parselmouth, scipy and ffmpeg."""

import base64
import subprocess
import urllib.request
from server import Corpus, Lab, HOME, ROOT, VOICES

OUT = ROOT / "build/chant-study"
URL = "https://www.dhammatalks.org/Archive/Chants/12SublimeAttitudes(p34).mp3"


def takes():
    lab = Lab(HOME)
    corpus = Corpus()
    doc = corpus.search("SN 1.1")[0]
    rows = list(corpus.passages(doc["id"]))
    assert rows[8][0] == "7.8" and rows[9][0] == "7.9"
    text = " ".join(row[1] for row in rows[8:10])
    lines = text.replace(" then", "\nthen").replace("; ", ";\n")
    for name, words, direction, stability in [
        ("read", text, "[warm, calm, measured narration]", 0.5),
        (
            "chant",
            lines,
            "[deep resonant male voice] [chanting slowly in unison] [sustained vowels, steady pulse]",
            0,
        ),
        (
            "melody",
            lines,
            "[singing a slow Buddhist chant] [a cappella] [low, solemn, descending melody]",
            0,
        ),
    ]:
        result = lab.render(
            dict(
                voice=VOICES[0]["id"],
                mode="Narration" if name == "read" else "Chanting",
                text=words,
                direction=direction,
                stability=stability,
                seed=42,
                source=dict(doc=doc, start=9, end=10),
            )
        )
        audio, timing = lab.db.execute(
            "SELECT audio,timing FROM takes WHERE id=?", (result["id"],)
        ).fetchone()
        (OUT / (name + ".mp3")).write_bytes(audio)
        (OUT / (name + ".json")).write_text(timing)
        print(name, result["cached"], len(audio), flush=True)


def study():
    import numpy as np
    import parselmouth as pm
    from parselmouth.praat import call
    from scipy.ndimage import median_filter

    reference = OUT / "reference.mp3"
    if not reference.exists():
        reference.write_bytes(urllib.request.urlopen(URL, timeout=30).read())
    monks = pm.Sound(str(reference)).convert_to_mono()
    voice = pm.Sound(str(OUT / "read.mp3")).convert_to_mono()
    # Manually marked vowel intervals in George's cached seed 42 take.
    # Each triple is onset, end and the scored pitch in Hz.
    phrases = [
        [
            (0.21, 0.32, 110),
            (0.35, 0.49, 123),
            (0.61, 0.78, 131),
            (0.87, 0.94, 123),
            (0.96, 1.04, 123),
            (1.23, 1.42, 131),
            (1.57, 1.77, 123),
            (1.94, 2.19, 110),
        ],
        [(2.68, 2.87, 123), (2.93, 3.07, 123), (3.21, 3.42, 98)],
        [
            (4.26, 4.33, 110),
            (4.36, 4.47, 123),
            (4.49, 4.60, 131),
            (4.86, 5.0, 131),
            (5.03, 5.2, 123),
        ],
        [
            (5.74, 5.89, 123),
            (5.91, 6.07, 131),
            (6.23, 6.37, 123),
            (6.66, 6.76, 110),
            (6.91, 6.98, 110),
            (7.0, 7.20, 98),
        ],
    ]
    if abs(voice.duration - 7.535) > 0.03:
        raise ValueError("Recheck vowel marks for the new narration.")
    monks.extract_part(35.55, 39.08).save(str(OUT / "example.wav"), "WAV")
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(OUT / "example.wav"),
            str(OUT / "example.mp3"),
        ],
        check=True,
    )
    guides = []
    for start, end, count in [(35.76, 38.88, 9), (43.05, 45.90, 8)]:
        pitch = monks.extract_part(start, end).to_pitch(0.01, 85, 170)
        hz = pitch.selected_array["frequency"]
        good = (hz > 98) & (hz < 132)
        curve = median_filter(np.interp(pitch.xs(), pitch.xs()[good], hz[good]), size=9)
        guides.append((curve, (end - start) / count))

    for name in ["guided", "score"]:
        m = call(voice, "To Manipulation", 0.01, 70, 310)
        pitch = call(m, "Extract pitch tier")
        call(pitch, "Remove points between", 0, voice.duration)
        duration = call("Create DurationTier", "beats", 0, voice.duration)
        for i, phrase in enumerate(phrases):
            curve, beat = guides[i % 2]
            left, right = phrase[0][0], phrase[-1][1]
            if name == "guided":
                for t in np.arange(left, right, 0.02):
                    call(
                        pitch,
                        "Add point",
                        t,
                        np.interp(
                            (t - left) / (right - left),
                            np.linspace(0, 1, len(curve)),
                            curve,
                        ),
                    )
            for j, (a, b, hz) in enumerate(phrase):
                last = j == len(phrase) - 1
                if name == "score":
                    call(pitch, "Add point", a + 0.012, hz)
                    call(pitch, "Add point", b - 0.012, hz)
                length = b - a
                target = beat if name == "guided" else 0.395
                gap = 0.12 if last else phrase[j + 1][0] - b
                extra = target - length - gap + (0.19 if last else 0)
                factor = np.clip(1 + extra / (length * 0.8), 0.92, 2.75)
                for frac, value in [(0, 1), (0.2, factor), (0.8, factor), (1, 1)]:
                    call(duration, "Add point", a + length * frac, value)
        call([pitch, m], "Replace pitch tier")
        call([duration, m], "Replace duration tier")
        sound = call(m, "Get resynthesis (overlap-add)")
        sound.scale_peak(0.92)
        sound.save(str(OUT / (name + ".wav")), "WAV")
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-y",
                "-i",
                str(OUT / (name + ".wav")),
                "-b:a",
                "192k",
                str(OUT / (name + ".mp3")),
            ],
            check=True,
        )
    for name in ["read", "chant", "melody", "guided", "score"]:
        sound = pm.Sound(str(OUT / (name + ".mp3"))).convert_to_mono()
        pitches = sound.to_pitch(0.01, 70, 300).selected_array["frequency"]
        print(
            name,
            round(sound.duration, 2),
            np.round(np.percentile(pitches[pitches > 0], [10, 50, 90])),
        )


def report():
    page = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>English chant study</title>
<style>body{max-width:780px;margin:5vh auto;padding:0 18px;color:#214d41;background:#f6f3eb;font:16px/1.5 system-ui}
h1,blockquote{font:32px/1.25 Georgia}blockquote{font-size:22px;margin:24px 0}
section{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;border-top:1px solid #dfdcd1;padding:14px 0}
small{display:block;color:#66584a}audio{max-width:100%}a{color:inherit}</style>
<h1>English chant study</h1>
<p>SN 1.1 · George · British English</p>
<blockquote>When I came to a standstill, friend, then I sank;<br>but when I struggled, then I was swept away.</blockquote>
"""
    for file, title, note in [
        ("read", "Narration", "Eleven v4 · baseline"),
        ("chant", "1a · Steady pulse", "Creative stability · sustained vowels"),
        (
            "melody",
            "1b · Descending melody",
            "Creative stability · a cappella direction",
        ),
        (
            "example",
            "Reference · Sublime Attitudes",
            "Mettā Forest Monastery · 0:35.55–0:39.08",
        ),
        (
            "guided",
            "2 · Reference-guided",
            "George with pitch and pace from two English phrases",
        ),
        ("score", "3 · Scored chant", "George with hand-timed notes from 98 to 131 Hz"),
    ]:
        data = base64.b64encode((OUT / (file + ".mp3")).read_bytes()).decode()
        page += f'<section><div><strong>{title}</strong><small>{note}</small></div><audio controls src="data:audio/mpeg;base64,{data}"></audio></section>'
    page += """<p>Source recording from <a href="https://www.dhammatalks.org/chant_index.html">dhammatalks.org</a>. The last two takes use Praat to change the pitch and timing of the narration.</p>
<script>document.addEventListener('play',e=>document.querySelectorAll('audio').forEach(a=>{if(a!==e.target)a.pause()}),true)</script></html>"""
    (OUT / "index.html").write_text(page)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--render", action="store_true", help="Buy missing ElevenLabs samples"
    )
    OUT.mkdir(parents=True, exist_ok=True)
    if parser.parse_args().render:
        takes()
    study()
    report()
