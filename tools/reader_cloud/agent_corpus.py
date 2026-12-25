"""Build immutable unit spans. Keep editorial candidates outside the served directory."""
import argparse
import gzip
import re
from bisect import bisect_right
import hashlib
import json
from pathlib import Path

from alignment_audit import audit


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def anchor(row):
    return f"p{row[0]}-{row[1]}"


def dictionary_index(root, verses):
    """Limit the pilot's reverse index to observed verse tokens."""
    manifest = json.loads((root / "manifest.json").read_bytes())
    starts = [entry[0] for entry in manifest["forms"]]
    vocabulary = set()
    for rows in verses.values():
        for _, _, text in rows:
            clean = re.sub(r"<[^>]*>|\[[^]]*\]", "", text.lower())
            vocabulary.update(re.findall(r"[^\W\d_]+", clean))
    by_pack, reverse = {}, {}
    for token in sorted(vocabulary):
        index = bisect_right(starts, token) - 1
        if index >= 0:
            by_pack.setdefault(index, []).append(token)
    for i, forms in by_pack.items():
        key, size = manifest["forms"][i][1]
        blob = (root / key).read_bytes()
        if digest(blob) != key or len(blob) != size:
            raise ValueError("Invalid dictionary pack")
        entries = json.loads(gzip.decompress(blob))
        for word in forms:
            for lemma in entries.get(word, [[]])[0]:
                reverse.setdefault(lemma, []).append(word)
    return reverse


def compile_graph(root, catalog, approvals):
    release = digest((root / "manifest.json").read_bytes())
    if catalog["revision"] != release:
        raise ValueError("Wrong release")
    verses, comm, direct, quotes, hits, shared = audit(root, None, collect=True)
    targets = {anchor(row): pos for pos, row in enumerate(comm)}
    works = catalog["works"]
    keys = {w[0] for w in works}
    chapters = [w for w in works if w[1] == "Dhp"]
    if len(keys) != len(works) or chapters != sorted(chapters, key=lambda w: w[2]):
        raise ValueError("Duplicate keys or chapter order changed")
    commentary, = [w[0] for w in works if w[1] == "Dhp-a"]
    units, queue, ties = {}, {}, {}
    for n, rows in verses.items():
        uid = f"dhp{n}"
        work, = [w for w in chapters if w[2] <= rows[0][0] and (not w[3] or rows[-1][0] < w[3])]
        lo, hi = map(int, work[0][3:].split("-"))
        if uid in keys or not lo <= n <= hi or "pi" not in work[6]:
            raise ValueError(uid)
        unit = units[uid] = dict(work=work[0], start=anchor(rows[0]), end=anchor(rows[-1]),
                                 sourceHash=digest(encode(rows)), relations=[])
        for row in shared[n]:
            ties.setdefault(anchor(row), []).append(uid)
        queue[uid] = dict(source=unit["sourceHash"], direct=list(map(anchor, sorted(direct[n]))),
                          unique=list(map(anchor, hits[n])), shared=list(map(anchor, shared[n])),
                          quotes=quotes[n], flags=[label for label, flag in [
                              ("gap", not direct[n]), ("ambiguous", shared[n]),
                              ("multiple", len(quotes[n]) > 1),
                              ("unmarked", any(not q["marked"] for q in quotes[n])),
                              ("conflict", bool(direct[n] - set(hits[n]) - set(shared[n]))),
                              ("sample", direct[n] and n % 11 == 0)] if flag])
    decisions = {}
    for rec in approvals:
        uid, role, key = rec["unit"], rec["role"], rec["id"]
        if (role not in ("story", "repetition", "gloss", "parallel", "subcommentary", "dictionary")
                or not key or rec["state"] not in ("approved", "unresolved", "withdrawn")
                or not rec["reason"].strip() or not rec["reviewer"].strip()
                or uid not in units or rec["version"] != decisions.get(key, {}).get("version", 0) + 1):
            raise ValueError("Invalid review " + key)
        decisions[key] = rec
    for key, rec in decisions.items():
        uid = rec["unit"]
        if rec["state"] != "approved":
            continue
        # Only the Dhp-a edition is supported in this compiler.
        if rec["work"] != commentary or rec["role"] not in ("story", "gloss", "repetition"):
            raise ValueError("Unsupported destination")
        i, j = targets.get(rec["start"]), targets.get(rec["end"])
        if i is None or j is None or i > j or j-i >= 100:
            raise ValueError("Invalid span")
        block = comm[i:j+1]
        if (units[uid]["sourceHash"] != rec["sourceHash"] or
                digest(encode(block)) != rec["targetHash"]):
            queue[uid]["flags"].append("invalidated")
            continue
        if (any(anchor(r) in ties for r in block) or len(queue[uid]["quotes"]) > 1 or
                "conflict" in queue[uid]["flags"]):
            if not rec.get("second", "").strip() or rec["second"].strip().casefold() == rec["reviewer"].strip().casefold():
                raise ValueError("Second reviewer required")
        units[uid]["relations"].append({k:rec[k] for k in (
            "id","version","role","work","start","end","sourceHash","targetHash","state")})
    groups = [[], [], [], []]
    for uid in sorted(queue, key=lambda k: digest(k.encode())):
        flags = queue[uid]["flags"]
        groups[0 if "multiple" in flags or "unmarked" in flags else
               1 if "ambiguous" in flags else 2 if "gap" in flags else 3].append(uid)
    sample = [group[i] for i in range(423) for group in groups if len(group)>i][:25]
    private = dict(release=release, candidates=queue, ambiguous=ties, sample=sample)
    return dict(schema=1, revision=release, method="epitaka-vri/dhp-v1", units=units), private, verses


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("site", type=Path)
    parser.add_argument("--refresh-anchors", action="store_true")
    parser.add_argument("--catalog", type=Path, default=Path("build/routing-data.json"))
    parser.add_argument("--reviews", type=Path, default=Path(__file__).with_name("agent_approvals.json"))
    args = parser.parse_args()
    graph, private, verses = compile_graph(args.site / "content", json.loads(args.catalog.read_bytes()),
                                   json.loads(args.reviews.read_bytes()))
    pending = Path("build/agent-review.json")
    pending.write_bytes(encode(private))
    forms = encode(dictionary_index(args.site / "content", verses))
    graph["forms"] = digest(forms)
    (args.site / "routing" / ("forms-" + graph["forms"] + ".json")).write_bytes(forms)
    starts = [unit["start"].split("-") for unit in graph["units"].values()]
    if any(line != "1" for _, line in starts):
        raise ValueError("Review non-initial verse line")
    anchors = [int(p[1:]) for p, _ in starts]
    dart = Path("lib/reader/dhp_anchors.g.dart")
    source = ("// Generated by agent_corpus.py --refresh-anchors. Index zero is unused.\n"
              "const dhpStarts = <int>" + json.dumps([0] + anchors) + ";\n")
    if args.refresh_anchors:
        dart.write_text(source)
    elif source != dart.read_text():
        raise ValueError("Review changed Dhp anchors before refreshing")
    blob = encode(graph)
    key = digest(blob)
    path = args.site / "routing" / ("units-" + key + ".json")
    path.write_bytes(blob)
    print(key)


if __name__ == "__main__":
    main()
