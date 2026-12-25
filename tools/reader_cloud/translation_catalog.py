"""Bundle ePitaka languages by consecutive Pāḷi blocks in manifest order."""
import argparse
from concurrent.futures import ProcessPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3

from export import FOLD, WORDS, text, shards, write

GROUP = 16
ROOT = Path('build/content')


def read(ref):
    data = (ROOT / ref[0]).read_bytes()
    if hashlib.sha256(data).hexdigest() != ref[0]:
        raise ValueError('Invalid source pack')
    return json.loads(gzip.decompress(data))


def bundle(task):
    lang, source = task
    manifest = json.loads((ROOT / 'manifest.json').read_text())
    db = sqlite3.connect(source.resolve().as_uri() + '?immutable=1', uri=True)
    keys = {(r['book_id'], r['para_id']) for r in read(manifest['catalog'])[2]}
    titles, index, packs, batch = {}, {}, [], []
    matched = chunk = 0
    for book, (_, blocks) in manifest['volumes'].items():
        rows = {(p,l):v for p,l,v in db.execute(
            'SELECT para_id,line_id,translation FROM sentences WHERE book_id=?', (book,))}
        for block in blocks:
            lines = []
            for p,l,_ in read(block[2]):
                value = rows.get((p,l))
                lines.append(value)
                if value:
                    matched += 1
                    if l == 1 and (book,p) in keys and 0 < len(title := text(value)) <= 220:
                        titles[f'{book}:{p}:1'] = title
            batch.append(lines)
            if len(batch) == GROUP:
                packs.append(write(ROOT, lang, batch))
                batch = []
            tokens = WORDS.findall(text(' '.join(s or '' for s in lines)).lower())
            for token in {w.translate(FOLD) for w in tokens}:
                index.setdefault(token, []).append(chunk)
            chunk += 1
    if batch:
        packs.append(write(ROOT, lang, batch))
    if not matched:
        raise ValueError(f'No matching passages for {lang}')
    result = (lang, packs, write(ROOT, 'titles', titles), shards(ROOT,index.items(),24000))
    print(lang, matched, 'lines', len(packs), 'packs',len(result[3]),'search shards',flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('--jobs',type=int,default=4)
    args = parser.parse_args()
    path = ROOT / 'manifest.json'
    manifest = json.loads(path.read_text())
    codes = re.findall(r"LanguageOption\('([a-z]+)',", Path('lib/services/language_names.dart').read_text())
    assert codes[0]=='en' and 'en' in manifest['languages']
    tasks = [(code,args.source/f'epitaka_{code}.db') for code in codes[1:]]
    for code,source in tasks:
        if not source.is_file():
            raise FileNotFoundError(source)
    manifest['languages'] = codes
    manifest['translationGroups'] = {}
    for _,blocks in manifest['volumes'].values():
        for b in blocks:
            b[4] = {'en': b[4]['en']}
    with ProcessPoolExecutor(args.jobs) as workers:
        for lang,packs,titles,index in workers.map(bundle,tasks):
            manifest['titles'][lang]=titles
            manifest['indexes'][lang]=index
            manifest['translationGroups'][lang]={'size':GROUP,'packs':packs}
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':')))
    tmp.replace(path)
