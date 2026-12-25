"""Build the private web experiment's outline and per-guide assets."""
import gzip
import json
from pathlib import Path


def stage_guides(source: Path, stage: Path) -> list[str]:
    guides = json.loads(gzip.decompress(source.read_bytes()))
    assets = []

    def write(name, value):
        data = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()
        path = f'{name}.json.gz'
        (stage / path).write_bytes(gzip.compress(data, mtime=0))
        assets.append(path)

    directory = {}
    for book, guide in guides.items():
        if not book.replace('_', '').isalnum():
            raise ValueError(f'Invalid guide ID {book}')
        directory[book] = [[i, line[0], line[1]]
                           for i, line in enumerate(guide[1], 1)
                           if isinstance(line, list) and line[0] > 0]
        if directory[book][0][0] != 1:
            raise ValueError(f'Missing opening heading in {book}')
        write(book, {book: guide})
    write('guide-outline', directory)
    return assets
