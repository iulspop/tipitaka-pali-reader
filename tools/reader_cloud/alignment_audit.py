"""Read-only Dhp to Dhp-a candidate audit for reader_cloud format 1."""
import argparse
import gzip
import hashlib
import json
import re
import unicodedata
from bisect import bisect_right
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path


def words(text):
    clean = re.sub(r"<[^>]*>|\[[^]]*\]", "", text)
    return re.findall(r"[^\W\d_]+", unicodedata.normalize("NFC", clean.lower()))


def letters(rows):
    return "".join(words(" ".join(t for _, _, t in rows)))


def stems(text):
    # Approximate forms preceding ti in lemma citations. Keep source text intact.
    return {w[:-1] + w[-1].translate(str.maketrans("āīūn", "aiuṃ"))
            for w in words(text) if len(w) >= 4}


def audit(root, details, *, collect=False):
    raw = (root / "manifest.json").read_bytes()
    manifest = json.loads(raw)
    if manifest["format"] != 1:
        raise ValueError("Unsupported export format")

    def pack(ref):
        digest, size = ref
        blob = (root / digest).read_bytes()
        if len(blob) != size or hashlib.sha256(blob).hexdigest() != digest:
            raise ValueError("Corrupt pack " + digest)
        return json.loads(gzip.decompress(blob))

    def lines(book):
        rows = [row for block in manifest["volumes"][book][1] for row in pack(block[2])]
        ids = [(p, i) for p, i, _ in rows]
        if ids != sorted(set(ids)):
            raise ValueError("Repeated or unordered coordinates in " + book)
        return rows

    canon, comm = lines("Dhp"), lines("Dhp-a")
    headings = pack(manifest["catalog"])[2]
    chapters = {h["para_id"] for h in headings if h["book_id"] == "Dhp"}
    sections = {h["para_id"]: h for h in headings if h["book_id"] == "Dhp-a"}
    starts = sorted(sections)
    verses = {}
    current = None
    for p, i, t in canon:
        if p in chapters or "niṭṭhito" in t:
            current = None
            continue
        if match := re.match(r"^(\d+)\.", t):
            current = int(match[1])
            if current != len(verses) + 1:
                raise ValueError("Unexpected Dhp number at " + str(p))
            verses[current] = []
        if current:
            verses[current].append((p, i, t))
    if len(verses) != 423:
        raise ValueError("Expected 423 verses")

    direct = defaultdict(set)
    outside = []
    source = {(p, i): n for n, rows in verses.items() for p, i, _ in rows}
    targets = {(p, i) for p, i, _ in comm}
    for p, i, book, q, j in pack(manifest["volumes"]["Dhp"][0]):
        if book == "Dhp-a":
            if (q, j) not in targets:
                raise ValueError(f"Orphan target {q}:{j}")
            if (p, i) in source:
                direct[source[p, i]].add((q, j))
            else:
                outside.append((p, i, q, j))

    stories = defaultdict(list)
    quotes = defaultdict(list)
    for j, (p, i, t) in enumerate(comm):
        if p in sections:
            continue
        section = starts[bisect_right(starts, p) - 1] if starts[0] <= p else None
        if not section or not sections[section]["title"].endswith("vatthu"):
            continue
        # Exclude bold introductory repeats and incipits. Allow missing opening quote.
        match = re.match(r"^(\d+)\.\s*(?=[‘\w])", t)
        if not match:
            continue
        n = int(match[1])
        base = letters(verses[n])
        score, length = max(
            (SequenceMatcher(None, base, letters(comm[j:j+k]), autojunk=False).ratio(), k)
            for k in range(1, 8)
        )
        stories[section].append((n, j + length))
        quotes[n].append(dict(story=section, start=comm[j][:2], end=comm[j+length-1][:2],
                              marked="‘‘" in t, ratio=round(score, 6), exact=score == 1))

    # A bold term can support several verses. Keep ties separate from unique hits.
    hits, shared = defaultdict(list), defaultdict(list)
    for section, group in stories.items():
        vocab = {n: stems(" ".join(t for _, _, t in verses[n])) for n, _ in group}
        for pos in range(max(end for _, end in group), len(comm)):
            p, i, t = comm[pos]
            if p in sections:
                break
            terms = stems(" ".join(re.findall(r"<b>(.*?)</b>", t)))
            matched = [n for n in vocab if vocab[n] & terms]
            for n in matched:
                (hits if len(matched) == 1 else shared)[n].append((p, i))

    if collect:
        return verses, comm, direct, quotes, hits, shared
    print("manifest sha256", hashlib.sha256(raw).hexdigest())
    print("outside verse spans", outside)
    print("Dhp rows, verse rows, Dhp-a rows", len(canon), len(source), len(comm))
    print("direct targets per verse summed, verses linked", sum(map(len, direct.values())), len(direct))
    print("story sections, multi-verse sections", len(stories), sum(len(g)>1 for g in stories.values()))
    observations = [(n, q) for n, items in quotes.items() for q in items]
    print("quote multiplicity", dict(Counter(len(quotes[n]) for n in verses)))
    print("unmarked", [n for n, q in observations if not q["marked"]])
    print("multiple", [n for n in verses if len(quotes[n]) > 1])
    print("exact letters", sum(q["exact"] for _, q in observations), "of", len(observations))
    print("below 0.95", [(n, q["ratio"]) for n, q in observations if q["ratio"] < .95])
    print("unique hits by direct-link status", dict(Counter(
        (bool(direct[n]), bool(hits[n])) for n in verses)))
    print("ambiguous rows", len({row for rows in shared.values() for row in rows}))
    print("unique hits overlapping direct", sum(len(set(hits[n]) & direct[n]) for n in verses),
          "of", sum(map(len, hits.values())))
    for n in verses:
        if details is not None and (not details or n in details):
            print(json.dumps(dict(verse=n, source=[r[:2] for r in verses[n]],
                                  direct=sorted(direct[n]), quotation_candidates=quotes[n],
                                  unique_bold=hits[n], shared_bold=shared[n])))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("build/content"))
    parser.add_argument("--details", nargs="*", type=int, help="Verse numbers, or all if empty")
    options = parser.parse_args()
    audit(options.root, options.details)
