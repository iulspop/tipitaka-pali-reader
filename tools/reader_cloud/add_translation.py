"""Attach an ePitaka translation to an existing export without changing other packs."""
import argparse
import gzip
import hashlib
import json
import sqlite3
from pathlib import Path
from export import FOLD, WORDS, text, write, shards

def attach(root, code, source):
    def read(ref):
        blob = (root / ref[0]).read_bytes()
        if hashlib.sha256(blob).hexdigest() != ref[0]:
            raise ValueError('Corrupt pack ' + ref[0])
        return json.loads(gzip.decompress(blob))

    manifest = root / 'manifest.json'
    data = json.loads(manifest.read_text())
    db = sqlite3.connect(source.resolve().as_uri() + '?immutable=1', uri=True)
    headings = {(r['book_id'], r['para_id']) for r in read(data['catalog'])[2]}
    names, index = {}, {}
    chunk = matched = 0
    for book, (_, blocks) in data['volumes'].items():
        rows = {(p,l):value for p,l,value in db.execute(
            'SELECT para_id,line_id,translation FROM sentences WHERE book_id=?', (book,))}
        for block in blocks:
            lines = []
            for p, line, _ in read(block[2]):
                value = rows.get((p,line))
                lines.append(value)
                if value:
                    matched += 1
                    if line == 1 and (book,p) in headings and 0 < len(title := text(value)) <= 220:
                        names[f'{book}:{p}:1'] = title
            block[4][code] = write(root, code, lines)
            tokens = WORDS.findall(text(' '.join(s or '' for s in lines)).lower())
            for token in {w.translate(FOLD) for w in tokens}:
                index.setdefault(token, []).append(chunk)
            chunk += 1
    if not matched:
        raise ValueError('No matching passages')
    data['titles'][code] = write(root, 'titles', names)
    data['indexes'][code] = shards(root, index.items(), 8000)
    if code not in data['languages']:
        data['languages'].append(code)
    tmp = manifest.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(',',':')))
    tmp.replace(manifest)
    print(code, matched, 'matching lines in', chunk, 'blocks')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('code')
    parser.add_argument('source',type=Path)
    parser.add_argument('--root',type=Path,default=Path('build/content'))
    args = parser.parse_args()
    if not args.code.isascii() or not args.code.isalpha() or args.code in ('pi','en'):
        parser.error('Expected an additional language code')
    attach(args.root,args.code,args.source)
