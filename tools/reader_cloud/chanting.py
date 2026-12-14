"""Build the bilingual chanting supplement from bksubhuti/tpr_downloads a63b5ba.

Run from the reader root with python3 tools/reader_cloud/chanting.py
or supply the path to the release_zips directory. No SQL is executed.
"""
import gzip
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile

from chanting_packages import package_guides
from dhammayut import guide as dhammayut_guide

GUIDES = [
    ('Daily_Chanting', 'Daily Chanting', 41),
    ('Chanting_for_Meditators', 'Chanting for Meditators', 75),
    ('Safeguard-Recitals', 'Safeguard Recitals', 254),
    ('iit_chantingbook', 'IIT Chants', 77),
    ('sbs_pali_recitation.sql', 'SBS Chants', 54),
]
PAGE = re.compile(r"INSERT INTO pages .*?VALUES\s*\('([^']+)', (\d+), '(.*)', .*?\);")


class Guide(HTMLParser):
    def __init__(self, title):
        super().__init__()
        self.rows = [[1, title, '']]
        self.block = ''
        self.parts = []
        self.style = None
        self.pair = False

    def handle_starttag(self, tag, attrs):
        if tag in ('h1', 'h2', 'p'):
            self.block = tag
            self.parts = []
            self.style = None
        elif tag == 'span' and (self.style is None or dict(attrs).get('class') == 't5'):
            self.style = dict(attrs).get('class')
        elif tag == 'br':
            self.parts.append(' ')
        elif tag == 'q':
            self.parts.append('“')

    def handle_data(self, data):
        self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'q':
            self.parts.append('”')
        if tag != self.block:
            return
        self.block = ''
        text = ' '.join(''.join(self.parts).split())
        if not text:
            return
        # Only pair adjacent lines explicitly marked as original and translation.
        # Keep standalone instructions and the unstyled IIT material in order.
        if self.pair and tag == 'p' and self.style == 't1':
            self.rows[-1][2] = text
        else:
            level = {'h1': 2, 'h2': 3, 'p': 0}[tag]
            self.rows.append([level, text, ''])
        self.pair = tag == 'p' and self.style == 't5'


def align(books):
    plan = json.loads(Path(__file__).with_name('chanting_alignment.json').read_text())
    raw = json.dumps(books, ensure_ascii=False, separators=(',', ':')).encode()
    if hashlib.sha256(raw).hexdigest() != plan['sha256']:
        raise ValueError('Chanting source changed. Check alignment before rebuilding.')

    # Remove duplicated translations in the original HTML before sharing lines.
    meditators = books['annya_chant_meditators'][1]
    meditators[312][2] = meditators[312][2].removesuffix(meditators[313][2]).strip()
    books['annya_sbs_chants'][1][28][2] = ''

    result = {}
    for book, (pages, rows) in books.items():
        changes = plan['books'][book]
        owners = {}
        aligned = []

        def resolve(spec, key=book, local=True):
            if isinstance(spec, str):
                return spec
            if isinstance(spec, dict):
                return resolve(spec['rows'], spec['book'], False)
            if isinstance(spec, list):
                return ' '.join(resolve(item, key, local) for item in spec)
            value = books[key][1][abs(spec) - 1][1 if spec > 0 else 2]
            if not spec or not value or (local and spec in owners):
                raise ValueError((book, i, key, spec))
            if local:
                owners[spec] = i
            return value

        for i, (level, text, english) in enumerate(rows, 1):
            spec = changes.get(str(i), [i, -i])
            if level or spec == 'note':
                aligned.append([level or -1, resolve(i), ''])
            elif spec is None:
                aligned.append(None)
            else:
                # Bilingual captions are silent notes, not new TOC or loop boundaries.
                caption = isinstance(spec, dict) and 'caption' in spec
                pali, translation = map(resolve, spec['caption'] if caption else spec)
                pali = re.sub(r'\(three times\)', '(3×)', pali, flags=re.I)
                if not pali.strip() or not translation.strip():
                    raise ValueError((book, i, 'Missing chant text'))
                aligned.append([-1 if caption else 0, pali, translation])

        # Keep every original page and saved position addressable after merging.
        for i, (_, _, english) in enumerate(rows, 1):
            if i not in owners or (english and -i not in owners):
                raise ValueError((book, i, 'Unpaired source'))
            if aligned[i - 1] is None:
                aligned[i - 1] = owners[i]
            elif owners[i] != i:
                raise ValueError((book, i, 'Unstable cursor'))
        result[book] = [pages, aligned]
        print(book, sum(isinstance(r, list) and r[0] == 0 for r in aligned), 'bilingual chants')
    return result


def build(folder, epub=None):
    books = {}
    for stem, title, expected in GUIDES:
        with ZipFile(folder / (stem + '.zip')) as archive:
            sql = archive.read(archive.namelist()[0]).decode()
        guide = Guide(title)
        # SBS stores its chapter labels only in the TOC, above the page headings.
        chapters = {}
        if stem == 'sbs_pali_recitation.sql':
            chapters = {int(page): name for name, page in re.findall(
                r"VALUES \('annya_sbs_chants', '([^']+)', 'chapter', (\d+)\);", sql)}
            if len(chapters) != 10:
                raise ValueError('Check the SBS chapter list')
        pages = []
        book = None
        for line in sql.splitlines():
            if not line.startswith('INSERT INTO pages '):
                continue
            match = PAGE.fullmatch(line.strip())
            if not match:
                raise ValueError(line[:100])
            key, number, body = match.groups()
            if book not in (None, key) or int(number) != len(pages) + 1:
                raise ValueError((key, number))
            book = key
            pages.append(len(guide.rows) + 1)
            if int(number) in chapters:
                guide.rows.append([2, chapters[int(number)], ''])
                guide.pair = False
            guide.feed(body.replace("''", "'"))
        guide.close()
        if len(pages) != expected or book in books:
            raise ValueError((book, len(pages)))
        books[book] = [pages, guide.rows]
        print(title, len(pages), 'pages,', len(guide.rows), 'rows,',
              sum(bool(r[2]) for r in guide.rows), 'pairs')
    books = align(books)
    books["annya_chant_dhammayut"] = dhammayut_guide(epub)
    books.update(package_guides())
    raw = json.dumps(books, ensure_ascii=False, separators=(',', ':')).encode()
    Path('assets/chanting.json.gz').write_bytes(gzip.compress(raw, mtime=0))


if __name__ == '__main__':
    build(Path(sys.argv[1] if len(sys.argv) > 1 else '../tpr_downloads/release_zips'),
          sys.argv[2] if len(sys.argv) > 2 else None)
