"""Offline known-line retrieval trial. No external service or reader data."""
import gzip
import hashlib
import html
import json
from pathlib import Path
import re
import sqlite3

CONTENT = Path("build/content")
WORKS = ["mn10", "sn43.1", "vol/vin-i-56696e2d69~4"]


def words(text):
    return re.findall(r"[^\W\d_]+", html.unescape(re.sub(
        r"<[^>]+>|\[[^]]*\]", "", text or "")).casefold())


def rows(book, start, stop, manifest):
    for block in manifest["volumes"][book][1]:
        if block[0] >= stop:
            break
        pi, en = [json.load(gzip.open(CONTENT / pack[0]))
                  for pack in (block[2], block[4]["en"])]
        if len(pi) != len(en):
            raise ValueError("Unaligned translation pack")
        for (p, line, pali), english in zip(pi, en):
            if start <= p < stop:
                yield (f"{book} {p}:{line}", " ".join(words(pali)), " ".join(words(english)))


def main():
    raw = (CONTENT / "manifest.json").read_bytes()
    manifest = json.loads(raw)
    catalog = {w[0]: w[1:4] for w in json.loads(Path("build/routing-data.json").read_bytes())["works"]}
    report = dict(revision=hashlib.sha256(raw).hexdigest(), sqlite=sqlite3.sqlite_version,
                  method="Exact phrase, lexical BM25 and paired Pāḷi/English reciprocal rank fusion k=60", samples=[])
    db = sqlite3.connect(":memory:")
    db.execute("CREATE VIRTUAL TABLE corpus USING fts5(id UNINDEXED, pi, en, tokenize='unicode61 remove_diacritics 0')")
    tasks = []
    for key in WORKS:
        lines = list(rows(*catalog[key], manifest))
        db.executemany("INSERT INTO corpus VALUES (?,?,?)", lines)
        options = [row for row in lines if min(len(t.split()) for t in row[1:]) >= 4]
        if not options:
            raise ValueError("No bilingual samples for " + key)
        # Fixed early, middle and late strata. No query selection by score.
        for i in sorted({len(options)*n//6 for n in (1,3,5)}):
            tasks.append((key, *options[i]))
    report["candidates"] = db.execute("SELECT count(*) FROM corpus").fetchone()[0]
    for key, target, pali, english in tasks:
        ranks, fused = {}, {}
        for lang, text in [("pi", pali), ("en", english)]:
            terms = text.split()[:4]
            for mode, query in [("phrase", '"' + " ".join(terms) + '"'), ("bm25", " OR ".join(terms))]:
                found = [r[0] for r in db.execute(
                    "SELECT id FROM corpus WHERE corpus MATCH ? ORDER BY " +
                    ("bm25(corpus), " if mode == "bm25" else "") + "rowid", (lang + " : (" + query + ")",))]
                ranks[lang + "_" + mode] = found.index(target)+1 if target in found else None
                if mode == "bm25":
                    for pos, row in enumerate(found, 1):
                        fused[row] = fused.get(row, 0) + 1/(60+pos)
        combined = sorted(fused, key=lambda r: (-fused[r], r))
        ranks["paired"] = combined.index(target)+1 if target in combined else None
        report["samples"].append(dict(work=key, anchor=target, ranks=ranks,
            sourceHash=hashlib.sha256((pali+"\n"+english).encode()).hexdigest(), review="pending"))
    report["hitsAt1"] = {k: sum(r["ranks"][k] == 1 for r in report["samples"]) for k in ranks}
    Path("build/agent-retrieval.json").write_text(json.dumps(report, indent=2)+"\n")
    print(len(tasks), "bilingual cases among", report["candidates"], "rows", report["hitsAt1"])


if __name__ == "__main__":
    main()
