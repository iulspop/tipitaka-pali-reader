"""Regenerate the small English navigation asset from the ePitaka English pack.

Usage: python3 tools/reader_cloud/title_index.py /path/to/lang_en.db
"""
import gzip
import json
import sqlite3
import sys
import tempfile
from pathlib import Path
from export import ROOT, release, text


def titles(epi, translation):
    epi.execute('ATTACH DATABASE ? AS lang', (translation.resolve().as_uri() + '?mode=ro',))
    return {f'{book}:{para}:1': name for book, para, raw in epi.execute("""
        SELECT h.book_id,h.para_id,t.translation FROM headings h
        JOIN lang.sentences t USING(book_id,para_id)
        WHERE t.line_id=1 AND h.level<10 ORDER BY h.book_id,h.para_id
    """) if 0 < len(name := text(raw)) <= 220}


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as temp:
        data = titles(release(Path(temp), 'epitaka'), Path(sys.argv[1]))
    asset = ROOT / 'assets/reader_titles_en.json.gz'
    asset.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False,
        separators=(',', ':')).encode(), mtime=0))
    print(len(data), 'headings')
