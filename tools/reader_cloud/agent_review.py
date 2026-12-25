"""Prepare a draft decision from the exact export. Never writes approvals."""
import argparse
import json
from pathlib import Path
from agent_corpus import anchor, audit, encode, digest


def draft(unit, role, start, end, content=Path("build/content")):
    verses, comm, _, quotes, _, ties = audit(content, None, collect=True)
    n = int(unit.removeprefix("dhp"))
    rows = {anchor(row): i for i, row in enumerate(comm)}
    a, b = rows[start], rows[end]
    if a > b or b - a >= 100:
        raise ValueError("Check passage boundaries")
    target = comm[a:b+1]
    catalog = json.loads(Path("build/routing-data.json").read_bytes())
    key, = [w[0] for w in catalog["works"] if w[1] == "Dhp-a"]
    return dict(source=verses[n], context=comm[max(0, a-2):b+3],
                competing=[anchor(r) for r in ties[n]], quotes=quotes[n],
                decision=dict(id=f"{unit}-{role}-{start}", unit=unit, role=role, version=1,
                              work=key, start=start, end=end, state="unresolved",
                              sourceHash=digest(encode(verses[n])), targetHash=digest(encode(target)),
                              reviewer="", second="", reason=""))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("unit")
    parser.add_argument("role", choices=["gloss", "story", "repetition"])
    parser.add_argument("start")
    parser.add_argument("end")
    args = parser.parse_args()
    print(json.dumps(draft(**vars(args)), ensure_ascii=False, indent=2))
