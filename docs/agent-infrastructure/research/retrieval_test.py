"""Run from the repository root with Python 3, Node and the local content export."""
import gzip
import hashlib
import json
from pathlib import Path
import subprocess


ROOT = Path("build/content")
# Manual review of bāl- tokens and aligned English fool- rows, including
# bālamanveti and bālasaṅgatacārī but excluding headings and summaries.
RELEVANT = {
    88, 96, 198, 201, 203, 206, 207, 209, 215, 224, 225, 227, 231, 233,
    234, 241, 398, 411, 445, 561, 578, 671, 673, 674, 928, 1068,
}


def unpack(ref):
    digest, size = ref
    data = (ROOT / digest).read_bytes()
    if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(digest)
    return json.loads(gzip.decompress(data))


def main():
    data = (ROOT / "manifest.json").read_bytes()
    print("Manifest", hashlib.sha256(data).hexdigest())
    manifest = json.loads(data)
    rows = []
    for block in manifest["volumes"]["Dhp"][1]:
        pi, en = unpack(block[2]), unpack(block[4]["en"])
        assert len(pi) == len(en)
        rows.extend([p, line, text, english] for (p, line, text), english in zip(pi, en))
    # This one lemma's observed forms are in the shard starting at byākātuṃ.
    forms = unpack(next(ref for start, ref in reversed(manifest["forms"]) if start <= "bāla"))
    words = [word for word, entry in forms.items() if "bāla 1" in entry[0]]
    engine = """
const {searchEngine} = require('./tools/reader_cloud/public_search.cjs');
const [rows, words] = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const doc = {ids: rows.map(r=>r.slice(0,2)), headings: [],
             texts: {pi: rows.map(r=>r[2]), en: rows.map(r=>r[3])}};
const {search} = searchEngine([{key:'Dhp'}], {Dhp: doc});
function find(q, marks='exact', match='phrase', lang='pi') {
  const result = search({q, marks, match, lang, limit:'50'});
  if (result.cursor || result.truncated) throw Error(q);
  if (result.hits.some(h=>h.id[1] !== 1)) throw Error('Expected first-line hits');
  return result.hits.map(h=>h.id[0]);
}
console.log(JSON.stringify({
  exact: find('bālo'), prefix: find('bal','fold','prefix'),
  forms: words.flatMap(w=>find(w)), english: find('fool','exact','prefix','en'),
  quotes: {
    exact: find('sabbapapassa akaranam'), folded: find('sabbapapassa akaranam','fold'),
    marked: find('Sabbapāpassa akaraṇaṃ'), balam: find('bālaṃ','fold'),
    refrain: find('etaṃ buddhāna sāsanaṃ'),
    en: find('doing no evil','exact','phrase','en'),
    paraphrase: find('avoid all evil','exact','phrase','en'),
    across: find('undertaking the good purifying','exact','phrase','en')
  }
}));
"""
    result = json.loads(subprocess.check_output(
        ["node", "-e", engine], input=json.dumps([rows, words]).encode()
    ))
    print(len(rows), "rows", result.pop("quotes"))
    print("Relevant", len(RELEVANT))
    for method, hits in result.items():
        found = set(hits)
        print(method, len(found & RELEVANT), "of", len(found), "returned",
              "extras", sorted(found - RELEVANT), "misses", sorted(RELEVANT - found))


if __name__ == "__main__":
    main()
