"""Local English audition. Run with uv run --with ptts==0.8.2 and an output folder."""
from pathlib import Path
import sys
import time
import wave

import ptts

# Original test prose, not a translation or a quotation from scripture.
SCRIPT = """The road to Sāvatthī was quiet. At the entrance to Jeta’s Grove, a young visitor asked, “Is this the park that Anāthapiṇḍika gave to the community?” The old man smiled. “Yes. Sit down for a moment. You have walked a long way.”
In the shade, two bhikkhus were discussing a question. What is the difference between hearing a teaching and understanding it? One remembered the words of Ānanda. The other recalled a conversation between Sāriputta and Mahāmoggallāna.
Listen carefully. When the mind is restless, know that it is restless. When the mind is not restless, know that it is not restless. And when the mind becomes quiet, there is no need to say anything at all."""


def trial(folder):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "script.txt").write_text(SCRIPT, encoding="utf-8")
    tts = ptts.TTS("hf://gradium/phonon-31m-en", lang="en", quant="q8")
    for voice in ("Easton", "Hadley"):
        for seed in (1, 2, 3):
            path = folder / f"{voice}-{seed}.wav"
            start = time.perf_counter()
            tts.save(str(path), SCRIPT, voice=voice, seed=seed)
            elapsed = time.perf_counter() - start
            with wave.open(str(path)) as audio:
                duration = audio.getnframes() / audio.getframerate()
            print(path.name, f"{duration:.2f}s in {elapsed:.2f}s, "
                  f"{duration / elapsed:.1f}x, {60 * len(SCRIPT.split()) / duration:.0f} wpm")


if __name__ == "__main__":
    trial(Path(sys.argv[1]))
