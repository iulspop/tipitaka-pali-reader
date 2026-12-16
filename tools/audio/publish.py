"""Publish immutable V2 objects privately, verify by readback, then select a release."""
import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser()
parser.add_argument('--timings',action='store_true',help='Use private alignment archives instead of public assets')
parser.add_argument('--compact',action='store_true', help='Verify optional Opus assets, never replace the master selector')
parser.add_argument('--upload', action='store_true')
parser.add_argument('--activate', help='Full release digest to enable after verification')
args = parser.parse_args()
if args.timings and args.compact:
    parser.error('Choose one publishing mode')
if args.timings:
    root = Path('build/narration/packed-maps')
    release = json.loads((root/'release.json').read_text())['release']
    def load(key):
        if not re.fullmatch('[0-9a-f]{64}',key):
            raise ValueError('Invalid archive')
        return json.loads((root/key).read_text())
    objects = {release}
    for key in load(release).values():
        objects.add(key)
        objects.add(load(key)['archive'])
    prefix = 'private/timings'
else:
    root = Path('build/narration/compact' if args.compact else 'build/narration/release')
    index = json.loads((root/'index.json').read_text())
    release = index['release']
    objects = index['objects']
    prefix = 'v2'
if args.activate and (not args.upload or args.activate != release):
    parser.error('Activation requires --upload and the exact local release digest')
if args.upload:
    token = json.loads(subprocess.check_output(['wrangler','auth','token','--json']))['token']
    base = 'https://api.cloudflare.com/client/v4/accounts/8790de571c0b0b9406c2387cad65933c/r2/buckets/tpr-audio/objects/'+prefix+'/'


def publish(key):
    if not re.fullmatch('[0-9a-f]{64}',key):
        raise ValueError(key)
    data = (root/key).read_bytes()
    if hashlib.sha256(data).hexdigest() != key:
        raise ValueError(key)
    if not args.upload:
        return
    headers = {'Authorization':'Bearer '+token, 'Content-Type':'application/octet-stream'}
    for attempt in range(4):
        try:
            with urlopen(Request(base+key,data,headers,method='PUT'),timeout=60) as response:
                if not 200 <= response.status < 300:
                    raise ValueError(key)
            with urlopen(Request(base+key,headers=headers),timeout=60) as response:
                if response.read() != data:
                    raise ValueError(key)
            return
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2**attempt)


with concurrent.futures.ThreadPoolExecutor(5) as pool:
    list(pool.map(publish,objects))
print('Verified',len(objects),'objects',release,'remote' if args.upload else 'local')
if args.activate:
    pointer = root/release
    if args.timings:
        pointer = root/'pointer.json'
        pointer.write_text(json.dumps({'id':release}))
    selector = 'opus-current' if args.compact else 'current'
    subprocess.run(['wrangler','r2','object','put',f'tpr-audio/{prefix}/{selector}','--remote','--file',str(pointer)],check=True)
