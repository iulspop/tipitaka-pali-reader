"""Export only release corpus tables. No preferences or user database are inputs."""
import argparse
import gzip
import hashlib
import html
import json
import re
import sqlite3
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'assets/database'
FOLD = str.maketrans('āīūṅñṭḍṇḷṃṁ', 'aiunntdnlmm')
TAGS = re.compile(r'<[^>]*>')
WORDS = re.compile(r'[^\W_]+')
BOLD = re.compile(r'<b>(.*?)</b>', re.S)
TR = re.compile(r'<tr>(.*?)</tr>', re.S)
TD = re.compile(r'<td[^>]*>(.*?)</td>', re.S)


def release(folder, name):
    checks = {line.split()[1]: line.split()[0]
              for line in (SOURCE / 'SHA256SUMS').read_text().splitlines() if line}
    path = folder / (name + '.db')
    with path.open('wb') as out:
        for key in sorted(k for k in checks if k.startswith(name + '_part.')):
            data = (SOURCE / key).read_bytes()
            if hashlib.sha256(data).hexdigest() != checks[key]:
                raise ValueError('Release checksum mismatch: ' + key)
            out.write(data)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    return db


def text(s):
    return html.unescape(TAGS.sub('', s or '')).strip()


def write(output, name, value):
    raw = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()
    blob = gzip.compress(raw, compresslevel=4, mtime=0)
    digest = hashlib.sha256(blob).hexdigest()
    (output / digest).write_bytes(blob)
    return [digest, len(blob)]


def shards(output, items, size):
    rows = sorted(items)
    return [[rows[i][0], write(output, 'shard', dict(rows[i:i+size]))]
            for i in range(0, len(rows), size)]


def dictionary(db, output, manifest):
    print('Building dictionary', flush=True)
    entries, summaries, forms, grammar = {}, {}, {}, {}
    families = {r[0]: r[1] for r in db.execute(
        'SELECT id,family_compound FROM dpd__word_family_compound')}
    for key, raw, ident in db.execute('SELECT word,definition,id FROM dpd'):
        entries[key] = [raw, families.get(ident, '').split()]
        bold = BOLD.findall(raw.split('</summary>')[0])
        if len(bold) > 1:
            summaries[key] = text(bold[1]).split(';')[0]
    manifest['entries'] = shards(output, entries.items(), 192)
    manifest['families'] = shards(output, ((k, [' · '.join(row[:3]) for row in json.loads(v)
        if len(row) >= 3]) for k, v in db.execute(
            'SELECT compound_family,data FROM dpd__family_compound')), 80)
    for word, heads in db.execute('SELECT inflection,headwords FROM dpd_inflections_to_headwords'):
        forms.setdefault(word, set()).update(heads.split(','))
    for word, raw in db.execute('SELECT word,definition FROM dpd_grammar'):
        grammar[word] = [[text(cell) for cell in TD.findall(row)] for row in TR.findall(raw)]
    manifest['forms'] = shards(output, ((w, [sorted(forms.get(w, [])), grammar.get(w, [])])
        for w in forms.keys() | grammar.keys()), 1200)
    briefs = {}
    for w in forms.keys() | summaries.keys():
        for key in [w, *sorted(forms.get(w, []))]:
            if key not in summaries:
                continue
            lemma = key.split(' ')[0]
            form = next((r[1] for r in grammar.get(w, [])
                         if len(r) >= 2 and (len(r) < 4 or r[-1] in (key, lemma))), '')
            briefs[w] = [summaries[key], form]
            break
    return briefs


def export(folder, output, langs):
    epi, ext, dpd = [release(folder, name) for name in ('epitaka', 'tpr_extension', 'tipitaka_pali')]
    output.mkdir(parents=True, exist_ok=True)
    manifest = {'format': 1, 'volumes': {}, 'languages': list(langs)}
    briefs = dictionary(dpd, output, manifest)
    books = [dict(r) for r in epi.execute('SELECT * FROM books ORDER BY id')]
    extra = {b: first for b, first in ext.execute(
        'SELECT book_id,min(para_id) FROM extra_sentence GROUP BY book_id')}
    extra_rows = [dict(id=b, name=dpd.execute('SELECT name FROM books WHERE id=?', (b,)).fetchone()[0],
                       first_para=first) for b, first in extra.items()]
    headings = [dict(r) for r in epi.execute('SELECT * FROM headings WHERE level<10 ORDER BY book_id,para_id,level')]
    manifest['titles'] = {}
    keys = {(h['book_id'], h['para_id']) for h in headings}
    for lang, db in langs.items():
        names = {f'{book}:{para}:1': name for book, para, raw in db.execute(
            'SELECT book_id,para_id,translation FROM sentences WHERE line_id=1')
            if (book, para) in keys and 0 < len(name := text(raw)) <= 220}
        manifest['titles'][lang] = write(output, 'titles', names)
    manifest['catalog'] = write(output, 'catalog', [books, extra_rows, headings])
    manifest['pages'] = write(output, 'pages', [list(r) for r in ext.execute(
        'SELECT tpr_book,tpr_page,book_id,para_id,line_id FROM page_break ORDER BY tpr_book,tpr_page')])
    epi.execute('CREATE INDEX IF NOT EXISTS cloud_line ON sentences(book_id,para_id,line_id)')
    epi.execute('CREATE INDEX IF NOT EXISTS cloud_link ON book_links(src_book,src_para,src_line)')
    indexes = {lang: {} for lang in ['', *langs]}
    chunk = 0
    for book in dict.fromkeys([r['book_id'] for r in books] + list(extra)):
        links = [list(r) for r in epi.execute('SELECT src_para,src_line,dst_book,dst_para,dst_line '
                 'FROM book_links WHERE src_book=? ORDER BY src_para,src_line,dst_para,dst_line', (book,))]
        packs = []
        manifest['volumes'][book] = [write(output, 'links', links) if links else None, packs]
        sql = 'SELECT para_id,line_id,pali FROM {} WHERE book_id=? ORDER BY para_id,line_id'
        rows = [list(r) for r in (ext if book in extra else epi).execute(
            sql.format('extra_sentence' if book in extra else 'sentences'), (book,))]
        translations = {lang: {(p, l): s for p, l, s in db.execute(
            'SELECT para_id,line_id,translation FROM sentences WHERE book_id=?', (book,))}
            for lang, db in langs.items()}
        for start in range(0, len(rows), 400):
            block = rows[start:start+400]
            languages = {}
            words = set()
            for lang, index in indexes.items():
                lines = [translations[lang].get((p,l)) if lang else s for p,l,s in block]
                if lang:
                    languages[lang] = write(output, lang, lines)
                tokens = set(WORDS.findall(text(' '.join(s or '' for s in lines)).lower()))
                if not lang:
                    words = tokens
                for token in {w.translate(FOLD) for w in tokens}:
                    index.setdefault(token, []).append(chunk)
            packs.append([*block[0][:2], write(output, 'lines', block),
                          write(output, 'gloss', {w:briefs[w] for w in sorted(words) if w in briefs}), languages])
            chunk += 1
    print('Building search indexes', flush=True)
    manifest['indexes'] = {lang:shards(output, index.items(), 8000) for lang,index in indexes.items()}
    tmp = output / 'manifest.tmp'
    tmp.write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')))
    tmp.replace(output / 'manifest.json')
    print(len(books), 'books,', chunk, 'chunks')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=ROOT/'build/content')
    parser.add_argument('--translation', action='append', default=[], metavar='en=path/to/lang_en.db')
    args = parser.parse_args()
    languages = {}
    for spec in args.translation:
        code, path = spec.split('=', 1)
        if not re.fullmatch('[a-z0-9_]+', code):
            parser.error('Invalid language code')
        languages[code] = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True)
    with tempfile.TemporaryDirectory() as temp:
        export(Path(temp), args.out, languages)
