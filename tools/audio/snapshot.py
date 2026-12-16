"""Read-only master snapshot for migration. No synthesis endpoints."""
import concurrent.futures
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.request import Request, urlopen
from urllib.parse import urlencode

root = Path('build/narration/masters')
root.mkdir(parents=True, exist_ok=True)
token = json.loads(subprocess.check_output(['wrangler','auth','token','--json']))['token']
base = 'https://api.cloudflare.com/client/v4/accounts/8790de571c0b0b9406c2387cad65933c/r2/buckets/tpr-audio/objects'


def get(path):
    for attempt in range(4):
        try:
            with urlopen(Request(base+path, headers={'Authorization':'Bearer '+token}), timeout=45) as response:
                return response.read()
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2**attempt)


params = {'prefix':'takes/', 'per_page':1000}
objects = {}
while True:
    page = json.loads(get('?'+urlencode(params)))
    objects.update((item['key'],item['size']) for item in page['result'])
    cursor = page.get('result_info',{}).get('cursor')
    if not cursor:
        break
    params['cursor'] = cursor


def save(key):
    target = root/key
    target.parent.mkdir(parents=True,exist_ok=True)
    if not target.exists() or target.stat().st_size != objects[key]:
        data = get('/'+key)
        if len(data) != objects[key]:
            raise ValueError(key)
        target.with_suffix('.part').write_bytes(data)
        target.with_suffix('.part').replace(target)


keys = [key for key in objects if re.fullmatch(r'takes/[a-f0-9]{64}',key)]
def snapshot(key):
    data = get('/'+key)
    take = json.loads(data)
    if not re.fullmatch(key+r'/[a-f0-9-]+',take['prefix']):
        raise ValueError(key)
    for i in range(0,take['size'],1536*1024):
        save(take['prefix']+'/'+str(i//(1536*1024)))
    (root/(key[6:]+'.json')).write_bytes(data)


print('Taking snapshot of',len(keys),'recordings',flush=True)
with concurrent.futures.ThreadPoolExecutor(5) as pool:
    list(pool.map(snapshot,keys))
(root/'index.json').write_text(json.dumps(keys))
print('Snapshot complete')
