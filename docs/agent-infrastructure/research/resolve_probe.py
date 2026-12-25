"""Opt-in public GET probes. No account, JavaScript, tracking identifier or stored bodies."""
import json
import re
import subprocess
import tempfile
from pathlib import Path

ORIGIN = "https://tipitakapalireader.org"
SPAN = "?from=p598-1&to=p599-1"
KEY = "dhp179-196"
VOL = "vol/dhp-a-4468702d61~1"

def read(route, accept="*/*"):
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "response"
        summary = subprocess.check_output([
            "curl", "-qsS", "--compressed", "--max-time", "30",
            "-H", "Accept: " + accept, "-o", str(path),
            "-w", "%{http_code} %{size_download} %{content_type}", ORIGIN + route
        ], text=True)
        status, transfer, kind = summary.split(" ", 2)
        raw = path.read_bytes()
        print(route.split("&revision")[0], status, kind.split(";")[0],
              transfer, "wire B", len(raw), "decoded B")
        return int(status), raw.decode()

def main():
    _, doc = read("/api/v1/resolve?ref=dhp179-196")
    revision = json.loads(doc)["revision"]
    print("Catalog", revision)
    read("/api/v1/resolve?ref=Dhp%20183")
    _, html = read("/read/" + KEY + SPAN, "text/markdown")
    print("Discoverable alternatives", re.findall(r'<link[^>]*type="(?:text/markdown|application/json)"[^>]*>', html))
    root = "/text/" + KEY + "/pi."
    status, data = read(root + "json" + SPAN)
    record = json.loads(data)
    assert status == 200 and [p["id"] for p in record["passages"]] == ["p598-1","p599-1"]
    assert record["revision"] == revision
    url = root + "md" + SPAN + "&revision="
    status, md = read(url + revision)
    assert status == 200 and all(p["text"]["pi"] in md and p["url"] in md for p in record["passages"])
    assert read(url + "0"*64)[0] == 409
    status, gloss = read("/text/" + VOL + "/en.json?from=p2916-1&to=p2916-4")
    rows = json.loads(gloss)["passages"]
    assert status == 200 and [p["id"] for p in rows] == ["p2916-"+str(n) for n in range(1,5)]
    assert "five hindrances" in rows[2]["text"]["en"]
    print("PASS · Two source rows, equivalent Markdown, stale revision conflict, four gloss rows.")

if __name__ == "__main__":
    main()

