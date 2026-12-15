"""Offline English narration sizing from the same packs used by the web reader."""
import argparse
import collections
import gzip
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKS = ROOT / "build/content"
RUBRICS = re.compile(r"\([23]×\)|\(Women:[^)]*\)|\||\{\d+\}|\[\d+\]")
DIACRITICS = re.compile("[āīūṅñṭḍṇḷṃṁ]", re.I)


def translations(volumes):
    for _, chunks in volumes:
        for *_, languages in chunks:
            digest, _ = languages["en"]
            with gzip.open(PACKS / digest) as stream:
                yield from json.load(stream)


def audit(name, rows, glossary=None):
    seen = set()
    terms = collections.Counter()
    chars = size = words = count = unique = marked = 0
    for row in rows:
        text = " ".join((row or "").split())
        if not text:
            continue
        count += 1
        chars += len(text)
        data = text.encode()
        size += len(data)
        key = hashlib.sha256(data).digest()
        if key not in seen:
            unique += len(text)
            seen.add(key)
        words += len(text.split())
        if DIACRITICS.search(text):
            marked += 1
            terms.update(w for w in re.findall(r"\w+", text.lower()) if DIACRITICS.search(w))
    hours = words / (135 * 60)
    print(name, dict(rows=count, chars=chars, utf8=size, words=words,
                     unique_chars=unique, marked_rows=marked, terms=len(terms),
                     hours=round(hours, 2), gb48=round(hours * .0216, 3)))
    print(terms.most_common(12))
    if glossary:
        with glossary.open("x", encoding="utf-8") as out:
            print("term", "count", "approved_reading", "review_notes", sep="\t", file=out)
            for term, frequency in terms.most_common(250):
                print(term, frequency, "", "", sep="\t", file=out)
    if terms:
        for n in (50, 100, 250):
            hits = sum(count for _, count in terms.most_common(n))
            print(f"Top {n} of {sum(terms.values())} marked tokens: {hits / sum(terms.values()):.2%}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--glossary", type=Path, help="Write a new top-250 review TSV")
    args = parser.parse_args()
    manifest = (PACKS / "manifest.json").read_bytes()
    print("manifest", hashlib.sha256(manifest).hexdigest())
    volumes = json.loads(manifest)["volumes"]
    main = [v for k, v in volumes.items() if re.fullmatch("[DMSA]-[ivx]+", k)]
    print(len(main), "main volumes of", len(volumes))
    audit("Four Nikayas", translations(main), args.glossary)
    audit("All volumes", translations(volumes.values()))
    with gzip.open(ROOT / "assets/chanting.json.gz") as stream:
        guides = json.load(stream)
    audit("Chant guides", (RUBRICS.sub(" ", r[2]) for _, rows in guides.values()
                           for r in rows if isinstance(r, list) and r[0] == 0))
