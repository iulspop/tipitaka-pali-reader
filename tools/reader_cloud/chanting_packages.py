"""Import TPR's three SQLite chanting packages without running installer SQL."""
from html import unescape
from io import BytesIO
import hashlib
import os
from pathlib import Path
import re
import sqlite3
from urllib.request import urlopen
from zipfile import ZipFile

RELEASE = 'https://github.com/bksubhuti/tpr_downloads/releases/download/packages/'
PACKAGES = {
    'nissarana': '1ae6b8cb0e7c8e403d883c62ce54cf00a42b8cf9e616fcf34ab8462ef4fd531d',
    'nauyana': '4aebce62d4ac84523b8f0961472fd629fec01d7d417412160b5f65ff950346dd',
    'bhavana': '6772bbc0474854842264a58abbe0a9f55242ad45f1162b385720675a252b2e66',
}


def plain(body):
    body = re.sub(r'<sup>(\d+)</sup>', r'[\1]', body)
    text = unescape(re.sub('<[^>]+>', '', body)).replace('(3x)', '(3×)')
    text = re.sub(r'\(x([23])\)', r'(\1×)', text)
    return ' '.join(text.replace('—', ' – ').split())


def blocks(name, pages):
    for page, data in pages:
        if name == 'bhavana' and page == 76:
            # The two printed columns were interleaved and the last prayer
            # was cut off. Restore the repeated formula from the same page.
            yield page, 2, 'Sharing Loving-Kindness'
            lines = [plain(p).replace('diffi culties', 'difficulties')
                     for p in re.findall(r'<p>(.*?)</p>', data)]
            yield page, 'E', lines[0] + ' ' + lines[3]
            for i in (5, 11, 1, 6, 13):
                yield page, 'E', ' '.join([lines[i].split('. May no')[0] + '.',
                                            lines[2], lines[4]])
            continue
        for tag, body in re.findall(r'<(p|h\d|table)\b[^>]*>(.*?)</\1>', data, re.S):
            text = plain(body)
            if tag == 'table':
                for line in re.findall(r'<tr[^>]*>(.*?)</tr>', body, re.S):
                    yield page, -1, '   '.join(map(plain, re.findall(
                        r'<t[dh][^>]*>(.*?)</t[dh]>', line, re.S)))
            elif tag.startswith('h'):
                # The last dialogue is printed twice, once in each language.
                if name == 'nissarana' and page == 28:
                    continue
                if name == 'nissarana' and page == 27:
                    text += ' (Sharing of merits and revealing transgression)'
                # The reader strips square brackets as textual variants in TOC titles.
                text = text.replace('[', '(').replace(']', ')')
                yield page, 2 if name == 'bhavana' else int(tag[1]), text
            elif name == 'nauyana' and (page == 29 or 'lang="en"' not in body
                                       and 'palitext' not in body):
                # Footnotes and the nine Sinhala invocations are display only.
                yield page, -1, text
            elif 'palitext' in body:
                if name == 'bhavana':
                    # Four OCR substitutions in the source.
                    text = text.replace(' to bhikkhū', ' te bhikkhū').replace(
                        'nu to samanupassituṃ', 'nu te samanupassituṃ').replace(
                        'na me to attā', 'na me te attā')
                yield page, 'P', text
                if name == 'nissarana' and page == 1 and text.startswith('Namo tassa'):
                    yield page, 'E', 'Homage to the Blessed One, the Worthy One, the Fully Awakened One.'
                if name == 'nissarana' and page == 27 and text.startswith('Sādhu!'):
                    yield page, 'E', 'Well said! Well said! Well said!'
            elif text.startswith(('*', '(Spoken by', '(c.f.', '(Th.')):
                yield page, -1, text
            else:
                yield page, 'E', text


ROLE = re.compile(r'^(Monk / nun(?:, followed by laity)?|Laity|Junior monk|Senior monk|Junior|Elder|J|S):\s*', re.I)


def convert(name, title, pages):
    rows = [[1, title, '']]
    starts = {}
    pali, english = [], []

    def pair(p, e):
        speaker = ROLE.match(p) or ROLE.match(e)
        if speaker:
            rows.append([-1, speaker[1], ''])
        bow = e.endswith('(bow three times)')
        if bow:
            e = e.removesuffix('(bow three times)').rstrip()
        rows.append([0, ROLE.sub('', p).replace('[plural: hontu]', '[hontu]'),
                     ROLE.sub('', e)])
        if bow:
            rows.append([-1, '(bow three times)', ''])

    def flush():
        if pali:
            if not english:
                raise ValueError((name, pali[0]))
            if pali[0].startswith('Ahaṃ bhante / ayye ajja'):
                # The undertaking and first four precepts share a block.
                pair(pali.pop(0), english.pop(0))
            if len(pali) == len(english):
                for p, e in zip(pali, english):
                    pair(p, e)
            else:
                pair('\n'.join(pali), '\n'.join(english))
        pali.clear()
        english.clear()

    for page, kind, text in blocks(name, pages):
        if not text:
            continue
        if name == 'bhavana':
            if text == '(three times)':
                text, kind = '(3×)', -1
            if text == '(Monk / nun, followed by laity)':
                if pali:
                    continue  # repeated before the English translation
                kind = -1
            if ROLE.fullmatch(text):
                if pali and not english:
                    continue  # supplied again with the translation
                if text == 'Laity:':
                    continue
                kind = -1
            if text == '(Buddha’s reply)':
                reply = pali[4:]
                del pali[4:]
                flush()
                rows.append([-1, text, ''])
                pali.extend(reply)
                continue
            if text.startswith('House: body'):
                kind = -1
            if page == 3 and text.startswith('Sīlena sugatiṃ'):
                text = 'Monk / nun: ' + text
            if page == 3 and pali and pali[-1].startswith('Monk / nun: Sīlena') and kind == 'P':
                pali[-1] += '\n' + text
                continue
        if page == 27 and name == 'nissarana' and text.startswith('accayaṃ khamatha'):
            pali[-1] += ' ' + text
            continue
        if kind != 'E' and english:
            flush()
        # Translations sometimes start on the next page.
        starts.setdefault(page, len(rows) + 1)
        if kind == 'P':
            pali.append(text)
        elif kind == 'E':
            if pali:
                english.append(text)
            else:
                rows.append([0, '', text])
        else:
            if kind > 0:
                flush()
            if rows[-1] != [kind, text, '']:
                rows.append([kind, text, ''])
    flush()
    return [[starts[i] for i in range(1, len(pages) + 1)], rows]


def package_guides():
    books = {}
    cache = os.getenv('TPR_CHANT_PACKAGES')
    for name, digest in PACKAGES.items():
        filename = f'chant_{name}.pkg.zip'
        if cache:
            archive = Path(cache) / filename
        else:
            with urlopen(RELEASE + filename, timeout=60) as response:
                archive = BytesIO(response.read())
        with ZipFile(archive) as package:
            data = package.read(f'chant_{name}.pkg.db')
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'Review updated chanting package: {name}')
        db = sqlite3.connect(':memory:')
        try:
            db.deserialize(data)
            book, title = db.execute('SELECT id, name FROM books').fetchone()
            pages = db.execute('SELECT page, content FROM pages ORDER BY page').fetchall()
            books[book] = convert(name, title, pages)
        finally:
            db.close()
    return books
