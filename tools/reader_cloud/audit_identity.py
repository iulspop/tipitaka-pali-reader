"""Read-only audit of the Flutter catalogue, document projection and release packs."""
from collections import Counter, defaultdict
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from export import ROOT, text

BUILD = ROOT / 'build'
CONTENT = BUILD / 'content'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pack(ref):
    data = (CONTENT / ref[0]).read_bytes()
    if len(data) != ref[1] or digest(data) != ref[0]:
        raise ValueError('Bad pack ' + ref[0])
    return json.loads(gzip.decompress(data))


def duplicates(items):
    return {k: n for k, n in Counter(items).items() if n > 1}


def sqlite_inventory(folder):
    def query(name, sql):
        uri = (folder / (name + '.db')).resolve().as_uri() + '?mode=ro'
        db = sqlite3.connect(uri, uri=True)
        try:
            return db.execute(sql).fetchone()
        finally:
            db.close()

    return dict(
        sentences=query('epitaka', 'SELECT COUNT(*) FROM sentences')[0],
        extra=query('tpr_extension', 'SELECT COUNT(*) FROM extra_sentence')[0],
        headings=query('epitaka', 'SELECT COUNT(*) FROM headings WHERE level<10')[0],
        links=query('epitaka', 'SELECT COUNT(*) FROM book_links')[0],
        dpd=query('tipitaka_pali', 'SELECT COUNT(*),COUNT(DISTINCT word),COUNT(DISTINCT id) FROM dpd'),
        inflections=query('tipitaka_pali', 'SELECT COUNT(DISTINCT inflection) FROM dpd_inflections_to_headwords')[0])


def audit(previous=None, old_guides=None, sqlite_dir=None):
    manifest = json.loads((CONTENT / 'manifest.json').read_bytes())
    tree = json.loads((BUILD / 'identity-tree.json').read_bytes())
    guide_blob = (ROOT / 'assets/chanting.json.gz').read_bytes()
    if tree['catalog'] != manifest['catalog'][0] or tree['chanting'] != digest(guide_blob):
        raise ValueError('Regenerate identity-tree.json for this release')
    guides = json.loads(gzip.decompress(guide_blob))
    books, extras, heads = pack(manifest['catalog'])
    categories = {b['book_id']: b['category'] for b in books}
    categories.update({b['id']: 'Supplement' for b in extras})
    categories.update(dict.fromkeys(guides, 'Chanting'))
    rows = tree['rows']
    docs = [r for r in rows if 'start' in r]
    refs = [r['ref'] for r in docs if r['ref']]
    raw = [h['sc_id'].strip() for h in heads if (h['sc_id'] or '').strip()]
    counts = defaultdict(Counter)
    for book, category in categories.items():
        counts[category]['volumes'] += 1
    for r in rows:
        counts[categories[r['book']]][r['kind']] += 1
    stats = dict(catalog=tree['catalog'], scripts=tree['scripts'], languages=manifest['languages'],
                 categories=counts, volumes=len(categories), raw_headings=len(heads),
                 raw_cited=len(raw), raw_distinct=len(set(raw)), raw_reused=len(duplicates(raw)),
                 branches=len(rows), kinds=Counter(r['kind'] for r in rows),
                 cited=len(refs), grouped=sum('–' in r for r in refs),
                 repeated_refs=duplicates(r.lower().replace(' ', '').replace('–', '-') for r in refs),
                 uncited_volumes=sorted(set(categories) - {r['book'] for r in docs}),
                 repeated_places=duplicates(f"{r['book']}:{r['para']}:{r['line']}" for r in rows),
                 repeated_documents=duplicates(f"{r['book']}:{r['para']}:{r['line']}" for r in docs),
                 shifted=[r for r in docs if r['para'] != r['start']])
    # Keep exact line coordinates. Array alignment cannot establish translation quality.
    places = {}
    volumes = {}
    for book, (_, blocks) in manifest['volumes'].items():
        keys = set()
        metrics = Counter()
        english = set()
        for _, _, source, _, translations in blocks:
            lines = pack(source)
            for para, line, pali in lines:
                metrics['lines'] += 1
                keys.add((para, line))
                if text(pali):
                    metrics['pali'] += 1
            for lang, ref in translations.items():
                values = pack(ref)
                if len(values) != len(lines):
                    raise ValueError((book, lang, source))
                for (para, line, pali), translation in zip(lines, values):
                    if text(translation):
                        metrics[lang] += 1
                        if lang == 'en':
                            english.add((para, line))
                            if text(pali):
                                metrics['paired'] += 1
        metrics['duplicate_keys'] = metrics['lines'] - len(keys)
        metrics['paragraphs'] = len({p for p, _ in keys})
        places[book] = keys
        volumes[book] = metrics
        # Count every line in every resolved range, including headings.
        assigned = Counter()
        by_para = defaultdict(list)
        for key in keys:
            by_para[key[0]].append(key)
        for r in docs:
            if r['book'] != book:
                continue
            end = r['end'] if r['end'] is not None else max(by_para, default=0) + 1
            part = [k for p in range(r['start'], end) for k in by_para.get(p, ())]
            r['lines'] = len(part)
            r['en'] = sum(k in english for k in part)
            assigned.update(part)
        metrics['outside'] = len(keys) - len(assigned)
        metrics['overlap'] = sum(n > 1 for n in assigned.values())
    stats['packs'] = sum(volumes.values(), Counter())
    stats['outside_in_segmented_volumes'] = sum(
        v['outside'] for k, v in volumes.items() if k not in stats['uncited_volumes'])
    stats['without_en'] = sorted(k for k, v in volumes.items() if not v['en'])
    stats['with_en'] = sum(bool(v['en']) for v in volumes.values())
    stats['empty_ranges'] = [r for r in docs if r.get('lines') == 0]
    stats['document_english'] = Counter(
        'none' if not r['en'] else 'all' if r['en'] == r['lines'] else 'some'
        for r in docs if 'lines' in r)
    stats['volumes_by_id'] = volumes
    chant = Counter()
    for book, (_, slots) in guides.items():
        keys = {(i, 1) for i, row in enumerate(slots, 1) if isinstance(row, list)}
        places[book] = keys
        for row in slots:
            if isinstance(row, int):
                chant['aliases'] += 1
                if (row, 1) not in keys:
                    chant['invalid_aliases'] += 1
            else:
                level, pi, en = row[:3]
                chant['heading' if level > 0 else 'note' if level < 0 else
                      'paired' if pi and en else 'pali' if pi else 'english' if en else 'empty'] += 1
    stats['guides'] = chant
    stats['missing_places'] = [r for r in rows if (r['para'], r['line']) not in places[r['book']]]
    links = Counter()
    for book, (ref, _) in manifest['volumes'].items():
        if not ref:
            continue
        destinations = defaultdict(set)
        for p, l, target, q, n in pack(ref):
            links['links'] += 1
            destinations[p, l, target].add((q, n))
            if (p, l) not in places[book]:
                links['missing_source'] += 1
            if (q, n) not in places.get(target, set()):
                links['missing_destination'] += 1
        links['split_mappings'] += sum(len(v) > 1 for v in destinations.values())
    stats['alignment'] = links
    for field in ['mula_ref', 'attha_ref', 'tika_ref']:
        refs = [b[field] for b in books if b[field]]
        tokens = [ref.split() for ref in refs]
        stats[field] = dict(total=len(refs), multi=sum(len(v) > 1 for v in tokens),
                            duplicate_tokens=[v for v in tokens if len(v) > len(set(v))],
                            unresolved=sorted({k for v in tokens for k in v} - set(places)))
    pages = pack(manifest['pages'])
    stats['pages'] = dict(rows=len(pages), reused=len(duplicates((r[0], r[1]) for r in pages)),
                          missing=sum((p,l) not in places.get(b, set()) for _,_,b,p,l in pages))
    repeated_pages = duplicates((r[0], r[1]) for r in pages)
    stats['pages']['exceptions'] = [r for r in pages if tuple(r[:2]) in repeated_pages]
    if sqlite_dir:
        sql = stats['sqlite'] = sqlite_inventory(sqlite_dir)
        if (sql['sentences'] + sql['extra'] != stats['packs']['lines'] or
                sql['headings'] != len(heads) or sql['links'] != links['links']):
            raise ValueError('Release table counts disagree with pack counts')
    if previous:
        old = json.loads((previous / 'manifest.json').read_bytes())
        def sources(m):
            return {b: [part[2][0] for part in blocks] for b, (_, blocks) in m['volumes'].items()}
        stats['comparison'] = dict(same_catalog=old['catalog']==manifest['catalog'],
                                   same_line_packs=sources(old)==sources(manifest),
                                   same_pages=old['pages']==manifest['pages'])
    if old_guides:
        old = json.loads(gzip.decompress(old_guides.read_bytes()))
        stats['unchanged_guides'] = sorted(k for k in old if old[k] == guides.get(k))
        stats['changed_or_removed_guides'] = sorted(k for k in old if old[k] != guides.get(k))
        stats['guide_diffs'] = {}
        for k in sorted(set(guides) & set(old)):
            before, after = old[k][1], guides[k][1]
            stats['guide_diffs'][k] = dict(
                same_pages=old[k][0] == guides[k][0], slots_delta=len(after) - len(before),
                changed=[i for i, (x, y) in enumerate(zip(before, after), 1) if x != y],
                text_or_alias_changes=[i for i, (x, y) in enumerate(zip(before, after), 1)
                                       if x != y and (isinstance(x, int) or isinstance(y, int)
                                                      or x[1:] != y[1:])])
        stats['added_guides'] = sorted(set(guides) - set(old))
    return stats, docs


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sqlite-dir', type=Path)
    parser.add_argument('--previous', type=Path)
    parser.add_argument('--old-guides', type=Path)
    stats, documents = audit(**vars(parser.parse_args()))
    for name, value in [('identity-audit',stats),('identity-documents',documents)]:
        path = BUILD / (name + '.json')
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(path)
