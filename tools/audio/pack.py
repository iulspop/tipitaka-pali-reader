"""Pack validated narration plans into immutable range-addressable R2 archives."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import time

root = Path(__file__).resolve().parents[2] / "build/audio-catalog"
output = root / "release"


def publish(path, name):
    for attempt in range(4):
        result = subprocess.run(["wrangler", "r2", "object", "put",
                                 f"tpr-audio/plans/{name}", "--file", str(path), "--remote"])
        if result.returncode == 0:
            return
        time.sleep(2 ** attempt)
    raise RuntimeError(f"Cannot publish {name}")


def pack(shards, upload):
    output.mkdir(exist_ok=True)
    entries = {}
    books = set()
    for i in range(shards):
        folder = root / str(i)
        for line in (folder / "index").read_text().splitlines():
            place, digest = line.rsplit(" ", 1)
            books.add(place.split(":")[0])
            entries[digest] = folder / digest
    if len(books) != 298:
        raise ValueError(f"Expected 298 volumes, found {len(books)}")
    sql = [(Path(__file__).parent / "migrations/0003_catalog.sql").read_text()]
    archives = []
    archive = bytearray()
    rows = []
    def flush():
        if not rows:
            return
        name = hashlib.sha256(archive).hexdigest()
        path = output / name
        path.write_bytes(archive)
        archives.append((path,name))
        for i in range(0, len(rows), 100):
            values = [f"('{key}','{name}',{start},{length})"
                      for key, start, length in rows[i:i+100]]
            sql.append("INSERT OR REPLACE INTO catalog VALUES " + ",".join(values) + ";")
        rows.clear()
        archive.clear()
    for key, path in sorted(entries.items()):
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != key or not json.loads(raw):
            raise ValueError(path)
        data = gzip.compress(raw, compresslevel=1, mtime=0)
        if len(archive) + len(data) > 20 * 1024 * 1024:
            flush()
        rows.append((key, len(archive), len(data)))
        archive.extend(data)
    flush()
    index = output / "catalog.sql"
    index.write_text("\n".join(sql))
    print(f"{len(books)} volumes, {len(entries)} distinct plans")
    if upload:
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda args: publish(*args), archives))
        subprocess.run(["wrangler","d1","execute","tpr-audio","--remote","--yes",
                        "--file",str(index)],check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--shards", type=int, default=1)
    parser.add_argument("--publish", action="store_true")
    args = parser.parse_args()
    pack(args.shards, args.publish)
