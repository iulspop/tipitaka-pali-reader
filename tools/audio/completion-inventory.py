"""Read-only local audit. No network, synthesis, or writes to the catalog."""
import argparse
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path

def inventory(build, pointer, assets, rate):
    root = build / "reader-preview/content"
    catalog = json.loads((root / "manifest.json").read_bytes())["catalog"][0]
    books = json.loads(gzip.decompress((root / catalog).read_bytes()))[0]
    baskets = {b["book_id"]: b["nikaya"] for b in books if b["category"] == "Mūla"}
    index = json.loads(pointer.read_bytes())
    current = index["documents"] if index.get("paliScript") == "kannada" else {}
    prior = index.get("romanDocuments", {}) if current or index.get("paliScript") else index["documents"]
    manifests = {}
    for key in set(current.values()) | set(prior.values()):
        data = (assets / key).read_bytes()
        if sha256(data).hexdigest() != key:
            raise ValueError(key)
        manifests[key] = json.loads(data)
    report = defaultdict(Counter)
    seen = set()
    addresses = {}
    for folder in sorted((build / "audio-catalog").glob("*/index")):
        for line in folder.read_text().splitlines():
            address, doc = line.split()
            addresses[address] = doc
            if doc in seen:
                continue
            seen.add(doc)
            raw = (folder.parent / doc).read_bytes()
            if sha256(raw).hexdigest() != doc:
                raise ValueError(doc)
            groups = json.loads(raw)
            volume = address.split(":")[0]
            stats = report[baskets.get(volume, "Other works")]
            stats["documents"] += 1
            stats["groups"] += len(groups)
            missing = set(range(len(groups)))
            for source, label in ((current, "current"), (prior, "legacy")):
                if doc not in source:
                    continue
                manifest = manifests[source[doc]]
                if manifest["edition"] != doc or len(manifest["entries"]) != len(groups):
                    raise ValueError(doc)
                for i, takes in enumerate(manifest["entries"]):
                    if takes and i in missing:
                        missing.remove(i)
                        stats[label] += 1
                        stats["recorded_seconds"] += takes[0]["seconds"]
            stats["complete" if not missing else "missing" if len(missing)==len(groups) else "partial"] += 1
            remaining = sum(len(groups[i]) for i in missing)
            stats["missing_chars"] += remaining
            stats["estimated_credits"] += remaining * rate
    return {"collections": report, "unmatched_recordings": len((current.keys() | prior.keys()) - seen),
            "guide_documents": sum(a.startswith("annya_chant_dhammayut:") for a in addresses),
            "dhp_chapter_ids": len({d for a,d in addresses.items() if a.startswith("Dhp:") and int(a.split(":")[1])>=4})}

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--build",type=Path,default=Path(__file__).resolve().parents[2]/"build")
    parser.add_argument("--pointer",type=Path,required=True)
    parser.add_argument("--assets",type=Path,required=True)
    parser.add_argument("--credits-per-character",type=float,required=True)
    args=parser.parse_args()
    print(json.dumps(inventory(args.build,args.pointer,args.assets,args.credits_per_character),indent=2,ensure_ascii=False))
