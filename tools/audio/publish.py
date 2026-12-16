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

root = Path('build/narration/release')
index = json.loads((root/'index.json').read_text())
parser = argparse.ArgumentParser()
parser.add_argument('--upload', action='store_true')
parser.add_argument('--activate', help='Full release digest to enable after verification')
args = parser.parse_args()
release = index['release']
if args.activate and (not args.upload or args.activate != release):
    parser.error('Activation requires --upload and the exact local release digest')
if args.upload:
    token = json.loads(subprocess.check_output(['wrangler','auth','token','--json']))['token']
    base = 'https://api.cloudflare.com/client/v4/accounts/8790de571c0b0b9406c2387cad65933c/r2/buckets/tpr-audio/objects/v2/'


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
    list(pool.map(publish,index['objects']))
print('Verified',len(index['objects']),'objects',release,'remote' if args.upload else 'local')
if args.activate:
    subprocess.run(['wrangler','r2','object','put','tpr-audio/v2/current','--remote','--file',str(root/release)],check=True)
