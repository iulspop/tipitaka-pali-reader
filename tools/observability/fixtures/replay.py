"""Offline review of the v1 TPR synthetic narration fixture. Python 3.9+, SQLite 3.37+."""
import hashlib
import json
import re
import sqlite3
import sys
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def replay(directory):
    manifest = json.loads((directory / "manifest.json").read_bytes())
    require(manifest["version"] == 1 and manifest["synthetic"] is True, "Unsupported bundle")

    def read(name):
        data = (directory / name).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        require(digest == manifest["sha256"][name], "Checksum mismatch for " + name)
        return json.loads(data)

    contract = read("contract.json")
    evidence = read("finding.json")
    rows = read("events.json")
    require(evidence["reproducibleInput"] == manifest["sha256"]["events.json"],
            "Finding references different events")
    require(contract["version"] == evidence["definition"] == 1 and
            evidence["name"] == "narration.start" and
            evidence["environment"] == "offline synthetic" and
            evidence["query"] == {"window": "24h"}, "Unexpected finding")
    rule = contract["objectives"]["narration.start"]
    require(rule == {"definition": "voice_start_v1", "limitMs": 15000, "target": 0.95},
            "Unexpected measurement definition")
    start, end = evidence["window"]
    require(start % 86400000 == 0 and end - start == 86400000, "Invalid UTC window")
    columns = contract["columns"]
    types = {"int64": "INTEGER", "string": "TEXT"}
    require(all(re.fullmatch("[a-z][a-z0-9_]*", key) for key in columns), "Invalid column")
    fields = ", ".join(f'"{key}" {types[kind]}' for key, kind in columns.items())
    require(len(rows) == 1000 and all(
        row["schema_version"] == 1 and row["name"] == evidence["name"] and
        row["release"] == evidence["release"] and row.keys() <= columns.keys()
        for row in rows), "Unexpected fixture rows")
    db = sqlite3.connect(":memory:")
    try:
        db.execute(f"CREATE TABLE events ({fields}, PRIMARY KEY(event_id), UNIQUE(trace_id, span_id, phase)) STRICT")
        db.executemany("INSERT INTO events VALUES (" + ",".join("?" for _ in columns) + ")",
                       ([row.get(key) for key in columns] for row in rows))
        # Fixture scope is one requested George start and one finish per span.
        # Recompute elapsed time independently from the two source timestamps.
        groups = db.execute("""
            SELECT s.browser_family, f.cache_layer, COUNT(*), COUNT(f.event_id),
              SUM(CASE WHEN f.outcome='success' AND f.delivered_voice=s.requested_voice
                AND f.occurred_at_ms-s.occurred_at_ms BETWEEN 0 AND ?
                THEN 1 ELSE 0 END)
            FROM events s LEFT JOIN events f
              ON s.trace_id=f.trace_id AND s.span_id=f.span_id AND f.phase='finish'
              AND s.name=f.name AND s.release=f.release
            WHERE s.phase='start' AND s.entry_point='selection' AND s.requested_voice='george'
              AND s.received_at_ms >= ? AND s.received_at_ms < ?
            GROUP BY s.browser_family, f.cache_layer ORDER BY s.browser_family
        """, (rule["limitMs"], start, end)).fetchall()
    finally:
        db.close()
    total = sum(row[2] for row in groups)
    known = sum(row[3] for row in groups)
    good = sum(row[4] for row in groups)
    require((good, total, total-known) == (400, 500, 0) ==
            (evidence["numerator"], evidence["denominator"], evidence["unknown"]),
            "Independent counts disagree")
    require(evidence["coverage"] == known / total and evidence["pending"] == 0 and
            evidence["freshAtCapture"] is False, "Inconsistent uncertainty")
    require(groups == [("chrome", "hit", 400, 400, 400), ("safari", "miss", 100, 100, 0)],
            "Fixture counterevidence changed")
    return {"synthetic": True, "definition": rule["definition"], "release": evidence["release"],
            "window": [start, end], "timely": good, "eligible": total, "unknown": total-known,
            "coverage": known / total, "rate": good / total, "target": rule["target"],
            "counterevidence": "All 100 misses were Safari cache misses. Browser and cache effects cannot be separated."}


if __name__ == "__main__":
    try:
        print(json.dumps(replay(Path(__file__).resolve().parent), indent=2))
    except (KeyError, TypeError, ValueError, OSError, sqlite3.Error) as error:
        sys.exit("Review failed. " + str(error))
