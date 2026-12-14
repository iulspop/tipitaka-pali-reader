"""Import the text and chant marks of the official Dhammayut EPUB, without fonts or art."""
import hashlib
import re
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
import xml.etree.ElementTree as ET
from zipfile import ZipFile

URL = 'https://www.dhammatalks.org/Archive/Writings/Ebooks/ChantingGuide210709.epub'
DIGEST = 'f2e5aabf599b25d27b8d877c79e60a26dec7b0cac70a2861984a1280b9c7bca1'
TITLE = 'A Chanting Guide (Dhammayut Order)'
CREDIT = ('Source: https://www.dhammatalks.org/books/ChantingGuide/ · '
          'https://creativecommons.org/licenses/by-nc/4.0/\n'
          'TPR edition: punctuation adjusted and text paired for recitation. Four leader prompts '
          'translated by TPR. The repeated invitation uses the translation above. '
          'Tone marks are shown in Roman script.')
PROMPTS = {
    'saraṇa-gamana-pāṭhaṁ': 'Let us now recite the passage on going for refuge.',
    'sacca-kiriyā': 'Let us now recite the verses on the act of truth.',
    'sīluddesa-pāṭhaṁ': 'Let us now recite the passage summarizing virtue.',
    'Tāyana-gāthāyo': 'Let us now recite the verses to Tāyana.',
}


def marked_text(node):
    # Track syllables separately so search, word lookup and speech see plain text.
    parts = [node.text or '']
    for child in node:
        if child.get('class') == 'eslf':
            continue
        value = ''.join(child.itertext())
        if child.tag.endswith('}br'):
            value = ' '
        if child.tag.endswith(('}em', '}strong')) and value.strip():
            value = '\x01' + value + '\x02'
        parts.extend([value, child.tail or ''])
    return ' '.join(''.join(parts).split()).replace('(three times)', '(3×)')


def punctuation(text):
    # Keep verse breaks and remove the leading dash on author credits.
    text = text.removeprefix('—').lstrip()
    text = re.sub(r'(monks|one who has gone forth|eightfold path|creeping things|in other words|built-in tone) *— *',
                  r'\1: ', text, flags=re.I)
    text = re.sub(r' *— *', ', ', text)
    return text.replace(', \n', ',\n').rstrip()


def row(level, marked, english=''):
    marked = punctuation(marked)
    english = punctuation(english)
    text = marked.replace('\x01', '').replace('\x02', '')
    output = [level, text, english]
    # The EPUB uses only BMP characters, so these are also Dart UTF-16 offsets.
    offsets = []
    for i, char in enumerate(marked):
        if char in '\x01\x02':
            offsets.append(i - len(offsets))
    if offsets:
        output.append(offsets)
    return output


def section(number, body):
    rows, pali, english = [], [], []
    repeated = {}

    def flush():
        if not pali and not english:
            return
        if not english and len(pali) == 1:
            for key, translation in PROMPTS.items():
                if key in row(0, pali[0])[1]:
                    english.append(translation)
        # The Saṁyoga version repeats eleven lines without their translation.
        if number == 47 and not english:
            english.extend(repeated[p.rstrip('*')] for p in pali)
        if not pali or not english:
            raise ValueError((number, pali, english))
        if number == 47 and len(pali) == len(english):
            repeated.update(zip(pali, english))
        # Preserve stanza boundaries when the two editions break lines differently.
        if len(pali) == len(english) and not any(p.endswith('-') for p in pali):
            rows.extend(row(0, p, e) for p, e in zip(pali, english))
        else:
            rows.append(row(0, '\n'.join(pali).replace('-\n', '-'), '\n'.join(english)))
        pali.clear()
        english.clear()

    for block in body.iter():
        tag = block.tag.split('}')[-1]
        if tag not in ('p', 'h1', 'h2', 'h3', 'h4'):
            continue
        style = (block.get('class') or '-').split()[0]
        text = marked_text(block)
        plain = text.replace('\x01', '').replace('\x02', '')
        if not plain:
            continue
        if style == 'p':
            if english:
                flush()
            pali.append(text)
            for inline in block.findall(".//{*}span[@class='eslf']"):
                english.append(''.join(inline.itertext()).strip())
        elif style in ('e', 'ef') or (number == 74 and plain == 'veneration'):
            english.append(plain)
        else:
            flush()
            if plain.startswith('(Leader) Handa'):
                rows.append(row(-1, '(Leader)'))
                pali.append(text.removeprefix('(Leader) '))
                flush()
            elif tag.startswith('h') and number != 2:
                rows.append(row(int(tag[1]) + 1, plain))
            elif style == 'sub4':
                rows.append(row(3, plain))
            elif number >= 94 and style != 'signatures':
                rows.append(row(0, '', plain))
            else:
                rows.append(row(-1, text))
    flush()
    return rows


def guide(path=None):
    if path:
        data = Path(path).read_bytes()
    else:
        with urlopen(URL, timeout=45) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != DIGEST:
        raise ValueError('Unexpected edition of A Chanting Guide')
    rows = [[1, TITLE, '']]
    pages = []
    with ZipFile(BytesIO(data)) as book:
        for number in range(1, 96):
            pages.append(len(rows) + 1)
            root = ET.fromstring(book.read(f'OEBPS/Text/Section{number:04}.html'))
            body = root.find('{*}body')
            if number == 1:
                rows.extend([[-1, 'Pāli Passages with English Translations', ''],
                             [-1, 'Drawn from the Pāli Canon', ''],
                             [-1, 'The Dhammayut Order in the United States of America', '']])
                continue
            if number == 2:
                rows.extend([[2, 'Copyright and source', ''], [-1, CREDIT, '']])
            rows.extend(section(number, body))
    return [pages, rows]
