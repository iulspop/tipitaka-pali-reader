"""Summarize the paired JSONL logs from reader_ready and preview_test."""
import json
import math
from collections import defaultdict
from pathlib import Path
from statistics import median
import sys

groups = defaultdict(dict)
for path in sys.argv[1:]:
    for line in Path(path).read_text().splitlines():
        row = json.loads(line)
        if row.get('errors') or row.get('failure') or row.get('shards'):
            raise SystemExit(f'Failed visit in {path}: {row}')
        group = (row.get('build', row.get('mode')), row.get('screen', row.get('doc')),
                 row['kbps'], row['state'])
        if row['run'] in groups[group]:
            raise SystemExit(f'Duplicate run for {group}')
        groups[group][row['run']] = row

print('| Build | Screen | kbps | Visit | Metric | Median | p75 | Samples in run order |')
print('|---|---|---:|---|---|---:|---:|---|')
for key, runs in sorted(groups.items()):
    if set(runs) != set(range(8)):
        raise SystemExit(f'Expected eight runs for {key}')
    for metric in ('text', 'interactive', 'beforeText', 'beforeInteraction', 'bytes'):
        if metric not in runs[0]:
            continue
        values = [runs[i][metric] for i in range(len(runs))]
        p75 = sorted(values)[math.ceil(.75 * len(values)) - 1]
        print('', *key, metric, median(values), p75, ', '.join(map(str, values)), '', sep=' | ')
