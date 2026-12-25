"""Index document boundaries and language availability without copying text."""
import gzip, hashlib, json, bisect
from pathlib import Path
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor

root = Path('build/content')
raw = (root/'manifest.json').read_bytes()
manifest = json.loads(raw)
works = json.loads(Path('build/work-catalog.json').read_bytes())
def unpack(ref):
    data = (root/ref[0]).read_bytes()
    if len(data)!=ref[1] or hashlib.sha256(data).hexdigest()!=ref[0]:
        raise ValueError(ref[0])
    return json.loads(gzip.decompress(data))

def coverage(code):
    grouping = manifest['translationGroups'][code]
    seen=set()
    cursor=0
    with gzip.open('build/block-works.gz','rb') as f:
        blocks=json.load(f)
    for ref in grouping['packs']:
        for lines in unpack(ref):
            if len(lines)!=len(blocks[cursor]):
                raise ValueError((code,cursor))
            seen.update(key for key,text in zip(blocks[cursor],lines) if text)
            cursor+=1
    if cursor!=len(blocks):
        raise ValueError(code)
    print(code,len(seen),flush=True)
    return code,seen

if __name__=='__main__':
    books=defaultdict(list)
    for i,w in enumerate(works):
        books[w[1]].append((w[2],i))
    blockworks=[]
    languages=[['pi'] for w in works]
    starts={}
    total=0
    for book, (_,blocks) in manifest['volumes'].items():
        boundaries=books[book]
        for block in blocks:
            ids=[]
            for p,l,_ in unpack(block[2]):
                pos=bisect.bisect_right(boundaries,(p,len(works)))-1
                assert pos>=0
                key=boundaries[pos][1]
                ids.append(key)
                starts.setdefault(key,(p,l))
            blockworks.append(ids)
            en=unpack(block[4]['en'])
            assert len(ids)==len(en)
            for key in {i for i,t in zip(ids,en) if t}:
                if 'en' not in languages[key]:languages[key].append('en')
            total+=len(ids)
    with gzip.open('build/block-works.gz','wb') as f:
        f.write(json.dumps(blockworks).encode())
    print(total,'lines',len(starts),'works','missing:',[w[0] for i,w in enumerate(works) if i not in starts and not w[0].startswith('chanting/')][:12],flush=True)
    with ProcessPoolExecutor(5) as pool:
        for code, seen in pool.map(coverage,manifest['translationGroups']):
            for i in seen:languages[i].append(code)
    for i,w in enumerate(works):
        if w[0].startswith('chanting/'): languages[i].append('en')
        w.extend([languages[i],starts.get(i,[1,1])])
    headers=defaultdict(list)
    for h in unpack(manifest['catalog'])[2]:headers[h['book_id']].append(h['para_id'])
    categories={r['book_id']:r['category'] for r in unpack(manifest['catalog'])[0]}
    output={'categories':categories,'revision':hashlib.sha256(raw).hexdigest(),'works':works,'headers':headers}
    Path('build/routing-data.json').write_text(json.dumps(output,ensure_ascii=False,separators=(',',':')))
