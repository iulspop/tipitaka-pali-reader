"""English voice auditions. Only the explicit render action uses a paid API."""
import base64
import gzip
import hashlib
import html
import http.client
import json
import os
import re
import sqlite3
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PACKS = ROOT / 'build/content'
VOICES = [v for v in json.loads((HERE / 'voices.json').read_text()) if v['accent'] == 'british']
VOICE_IDS = {v['id'] for v in VOICES}
HOME = Path.home() / '.tpr-voice-lab'
ADDRESS = '127.0.0.1'
PORT = int(os.getenv('TPR_LAB_PORT', '8786'))
ORIGIN = f'http://{ADDRESS}:{PORT}'
MODEL = 'eleven_v4'
FORMAT = 'mp3_44100_128'


def api_key():
    # Read only this setting. Never execute a shell or send the key to the UI.
    key = os.getenv('ELEVENLABS_API_KEY', '').strip()
    if key:
        return key
    try:
        with (ROOT / '.env').open() as env:
            for line in env:
                match = re.fullmatch(
                    r"""\s*(?:export\s+)?ELEVENLABS_API_KEY\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))\s*(?:#.*)?""",
                    line.strip())
                if match:
                    return next(value for value in match.groups() if value is not None).strip()
    except FileNotFoundError:
        pass
    return ''


def read_pack(ref):
    blob = (PACKS / ref[0]).read_bytes()
    if hashlib.sha256(blob).hexdigest() != ref[0]:
        raise ValueError('Corrupt text pack. Rebuild the English export.')
    return json.loads(gzip.decompress(blob))


def fold(text):
    return ''.join(c for c in unicodedata.normalize('NFD', text.lower()) if c.isalnum())


class Corpus:
    def __init__(self):
        m = json.loads((PACKS / 'manifest.json').read_text())
        tree = json.loads((ROOT / 'build/identity-tree.json').read_text())
        raw = (ROOT / 'assets/chanting.json.gz').read_bytes()
        if tree['catalog'] != m['catalog'][0] or tree['chanting'] != hashlib.sha256(raw).hexdigest():
            raise ValueError('Refresh the Flutter identity tree before launching the lab.')
        self.guides = json.loads(gzip.decompress(raw))
        self.volumes = m['volumes']
        titles = read_pack(m['titles']['en'])
        self.docs = {}
        for row in tree['rows']:
            if 'start' not in row and row['kind'] != 'volume':
                continue
            book = row['book']
            key = f"{book}:{row['para']}:{row['line']}"
            title = titles.get(key) or row['label']
            ref = row['ref'] or book
            row.update(id=key, title=title, citation=ref, match=fold(ref),
                       search=fold(title) + ' ' + fold(row['label']))
            self.docs[key] = row

    def search(self, query):
        q = fold(query)
        hits = (d for d in self.docs.values() if q in d['match'] or q in d['search'])
        result = sorted(hits, key=lambda d: (d['match'] != q, not d['match'].startswith(q),
                                             not d['search'].startswith(q)))
        return [{k: d[k] for k in ('id', 'title', 'citation', 'label')} for d in result[:60]]

    def passages(self, key):
        d = self.docs[key]
        book = d['book']
        if book in self.guides:
            for n, row in enumerate(self.guides[book][1], 1):
                if isinstance(row, list) and row[0] == 0:
                    text = re.sub(r'\([23]×\)|\(Women:[^)]*\)|\||\{\d+\}|\[\d+\]', ' ', row[2]).strip()
                    if text:
                        yield [str(n), text]
            return
        start, end = d.get('start', 0), d.get('end') or float('inf')
        chunks = self.volumes[book][1]
        for i, (para, _, lines, _, languages) in enumerate(chunks):
            if para >= end:
                break
            if i + 1 < len(chunks) and chunks[i+1][0] < start:
                continue
            for (p, line, _), text in zip(read_pack(lines), read_pack(languages['en']), strict=True):
                if start <= p < end and text:
                    clean = html.unescape(re.sub('<[^>]*>', '', text)).strip()
                    if clean:
                        yield [f'{p}.{line}', clean]


def shared_page(key, page):
    conn = http.client.HTTPSConnection('api.elevenlabs.io', timeout=20)
    try:
        conn.request('GET', '/v1/shared-voices?gender=male&accent=british&language=en'
                     f'&page_size=100&page={page}', headers={'xi-api-key': key})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f'Voice Library returned {response.status}. Check key permissions or retry later.')
        return json.load(response)
    finally:
        conn.close()


def shared_catalog(key):
    if not key:
        raise ValueError('Set ELEVENLABS_API_KEY before refreshing the library.')
    result = {}
    page = 0
    while True:
        batch = shared_page(key, page)
        for v in batch['voices']:
            vid = v['voice_id']
            if (v['gender'], v['accent'], v['language']) != ('male', 'british', 'en'):
                continue
            if vid in VOICE_IDS or not re.fullmatch('[a-zA-Z0-9_-]{8,80}', vid):
                continue
            name, _, tone = v['name'].partition(' - ')
            result[vid] = dict(id=vid, name=name, tone=tone or v.get('descriptive') or '',
                               description=v.get('description') or '', accent='british',
                               use=v.get('use_case') or '', age=v.get('age') or '',
                               preview=v.get('preview_url'), owner=v.get('public_owner_id'),
                               added=v.get('is_added_by_user'), rate=v.get('rate'),
                               paid=v.get('free_users_allowed') is False)
        if not batch['has_more']:
            return result
        page += 1
        if not batch['voices'] or page > batch['total_count'] // 100 + 1:
            raise ValueError('Incomplete voice library. Retry the refresh.')


def render_spec(data, allowed=VOICE_IDS):
    voice = data['voice']
    if voice not in allowed:
        raise ValueError('Check the voice ID.')
    if data['mode'] not in ('Narration', 'Chanting') or data['stability'] not in (0, .5, 1):
        raise ValueError('Invalid performance settings.')
    seed = int(data['seed'])
    if not 0 <= seed < 2**32:
        raise ValueError('Seed must be between 0 and 4294967295.')
    text, direction = data['text'].strip(), data['direction'].strip()
    spoken = (direction + '\n' + text).strip()
    if not text or len(spoken) > 2000:
        raise ValueError('Select 1–2,000 characters including directions.')
    payload = dict(model_id=MODEL, language_code='en', seed=seed,
                   settings={'stability': data['stability']},
                   inputs=[dict(voice_id=voice, text=spoken)])
    # Only sound-affecting inputs belong in the cache key.
    fingerprint = hashlib.sha256(json.dumps([FORMAT, payload], sort_keys=True).encode()).hexdigest()
    return fingerprint, payload


def synthesize(key, payload):
    conn = http.client.HTTPSConnection('api.elevenlabs.io', timeout=100)
    try:
        conn.request('POST', '/v1/text-to-dialogue/with-timestamps?output_format=' + FORMAT,
                     json.dumps(payload).encode(), {'Content-Type': 'application/json', 'xi-api-key': key})
        response = conn.getresponse()
        if response.status != 200:
            if response.status in (400, 404):
                raise ValueError('Check settings and voice access. For shared voices, add the voice in ElevenLabs and retry.')
            reason = {401: 'Check the API key and permissions.', 403: 'Check your plan and voice access.',
                      429: 'Quota or concurrency limit reached.', 422: 'Check the voice and settings.'}
            raise ValueError(f'ElevenLabs {response.status}. ' + reason.get(response.status, 'Generation failed.'))
        result = json.load(response)
        audio = base64.b64decode(result.pop('audio_base64'), validate=True)
        if not audio:
            raise ValueError('Empty synthesis response.')
        return audio, result
    finally:
        conn.close()


class Lab:
    def __init__(self, folder, key=api_key, generate=synthesize):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.folder, self.key, self.generate = folder, key, generate
        self.lock = threading.Lock()
        self.db = sqlite3.connect(folder / 'lab.sqlite', check_same_thread=False, isolation_level=None)
        self.db.execute('CREATE TABLE IF NOT EXISTS takes (id TEXT PRIMARY KEY, config TEXT, audio BLOB, timing TEXT, created INTEGER)')
        self.db.execute('CREATE TABLE IF NOT EXISTS choices (mode TEXT PRIMARY KEY, id TEXT, notes TEXT)')

        self.db.execute('CREATE TABLE IF NOT EXISTS shortlist (voice TEXT PRIMARY KEY)')
        self.catalog_path = folder / 'british.json'
        self.refresh_lock = threading.Lock()
        self.shared = json.loads(self.catalog_path.read_text()) if self.catalog_path.exists() else {}

    def refresh(self):
        with self.refresh_lock:
            catalog = shared_catalog(self.key())
            if not catalog:
                raise ValueError('No voices returned. Keeping previous catalog.')
            # Keep previously rendered voices retrievable if a publisher removes them.
            for vid, old in self.shared.items():
                if vid not in catalog:
                    catalog[vid] = dict(old, retired=True)
            temp = self.catalog_path.with_suffix('.tmp')
            temp.write_text(json.dumps(catalog))
            temp.replace(self.catalog_path)
            self.shared = catalog

    def shortlist(self, vid, saved):
        if vid not in VOICE_IDS and vid not in self.shared:
            raise ValueError('Unknown voice.')
        sql = 'INSERT OR IGNORE INTO shortlist VALUES(?)' if saved else 'DELETE FROM shortlist WHERE voice=?'
        self.db.execute(sql, (vid,))

    def history(self):
        rows = self.db.execute('SELECT id,config,created FROM takes ORDER BY created DESC')
        takes = []
        for k, c, t in rows:
            config = json.loads(c)
            if config['voice'] in VOICE_IDS or config['voice'] in self.shared:
                takes.append(dict(id=k, config=config, created=t))
        visible = {take['id'] for take in takes}
        choices = {mode: dict(id=k, notes=n) for mode, k, n in self.db.execute('SELECT * FROM choices')
                   if k in visible}
        voices = VOICES + [dict(v, preview=bool(v['preview'])) for v in self.shared.values()]
        return dict(takes=takes, choices=choices, connected=bool(self.key()), voices=voices,
                    stars=[v for v, in self.db.execute('SELECT voice FROM shortlist')])

    def render(self, data):
        k, payload = render_spec(data, VOICE_IDS | self.shared.keys())
        with self.lock:
            if self.db.execute('SELECT 1 FROM takes WHERE id=?', (k,)).fetchone():
                return dict(id=k, cached=True)
            if self.shared.get(data['voice'], {}).get('retired'):
                raise ValueError('This voice is no longer listed.')
            key = self.key()
            if not key:
                raise ValueError('Set ELEVENLABS_API_KEY in the server environment or project .env file.')
            config = {field: data[field] for field in
                      ('voice', 'mode', 'text', 'direction', 'stability', 'seed', 'source')}
            config['model'] = MODEL
            audio, timing = self.generate(key, payload)
            self.db.execute('INSERT INTO takes VALUES(?,?,?,?,?)',
                            (k, json.dumps(config), audio, json.dumps(timing), time.time_ns() // 1000000))
            return dict(id=k, cached=False)

    def choose(self, data):
        if not self.db.execute('SELECT 1 FROM takes WHERE id=?', (data['id'],)).fetchone():
            raise ValueError('Render a take first.')
        if data['mode'] not in ('Narration', 'Chanting'):
            raise ValueError('Invalid performance.')
        self.db.execute('INSERT OR REPLACE INTO choices VALUES(?,?,?)',
                        (data['mode'], data['id'], data['notes'][:2000]))

    def preview(self, voice):
        if voice not in VOICE_IDS and voice not in self.shared:
            raise ValueError('Unknown voice.')
        path = self.folder / (voice + '.mp3')
        if not path.exists():
            if voice in self.shared:
                url = self.shared[voice]['preview'] or ''
            else:
                with urllib.request.urlopen('https://api.elevenlabs.io/v1/voices', timeout=15) as response:
                    voices = json.load(response)['voices']
                url = next((v['preview_url'] for v in voices if v['voice_id'] == voice), '')
            parsed = urlsplit(url)
            if parsed.scheme != 'https' or parsed.hostname not in (
                    'api.us.elevenlabs.io', 'api.elevenlabs.io', 'storage.googleapis.com'):
                raise ValueError('Preview unavailable.')
            try:
                with urllib.request.urlopen(url, timeout=20) as response:
                    audio = response.read(8_000_001)
            except urllib.error.HTTPError:
                raise ValueError('Preview unavailable. Try refreshing the library.') from None
            if not audio or len(audio) > 8_000_000:
                raise ValueError('Invalid preview.')
            path.write_bytes(audio)
        return path.read_bytes()


class Handler(BaseHTTPRequestHandler):
    def reply(self, value, mime='application/json', status=200, *, report=False):
        body = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
        if mime == 'audio/mpeg':
            size = len(body)
            requested = re.fullmatch(r'bytes=([0-9]{1,18})-([0-9]{0,18})', self.headers.get('Range', ''))
            if requested:
                start = int(requested[1])
                end = min(int(requested[2] or size-1), size-1)
                if start > end:
                    self.send_response(416)
                    self.send_header('Content-Range', f'bytes */{size}')
                    self.end_headers()
                    return
                body = body[start:end+1]
                status = 206
        self.send_response(status)
        if mime == 'audio/mpeg':
            self.send_header('Accept-Ranges', 'bytes')
            if requested:
                self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        policy = "default-src 'self'; media-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        if report:
            # The standalone study embeds its stylesheet and playback handler.
            for tag, code in re.findall(rb'<(style|script)>(.*?)</\1>', body, re.S):
                digest = base64.b64encode(hashlib.sha256(code).digest()).decode()
                policy += f"; {tag.decode()}-src 'self' 'sha256-{digest}'"
        self.send_header('Content-Security-Policy', policy)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get('Host') != f'{ADDRESS}:{PORT}':
            return self.reply({}, status=403)
        files = {'/': ('index.html', 'text/html; charset=utf-8'), '/lab.css': ('lab.css', 'text/css'),
                 '/lab.js': ('lab.js', 'text/javascript')}
        if self.path == '/sn2259/languages':
            return self.reply((HERE/'languages.html').read_bytes(), 'text/html; charset=utf-8', report=True)
        track = re.fullmatch(r'/sn2259/(pi|en|both)\.mp3', self.path)
        if track or self.path == '/sn2259/tracks.json':
            import language_tracks
            if not language_tracks.manifest.exists():
                return self.reply({},status=404)
            if track:
                return self.reply(language_tracks.media(track[1]),'audio/mpeg')
            return self.reply(language_tracks.manifest.read_bytes(),'application/json')
        if self.path == '/sn2259':
            return self.reply((HERE/'sn2259.html').read_bytes(), 'text/html; charset=utf-8', report=True)
        study = {'/sn2259/A.mp3':'audio/mpeg', '/sn2259/B.mp3':'audio/mpeg',
                 '/sn2259/study.json':'application/json', '/sn2259/joint.txt':'text/plain; charset=utf-8'}
        if self.path in study:
            asset = ROOT / 'build/english-tts/sn2259' / self.path.split('/')[-1]
            if not asset.is_file():
                return self.reply({},status=404)
            return self.reply(asset.read_bytes(), study[self.path])
        if self.path == '/chant-study':
            report = ROOT / 'build/chant-study/index.html'
            if not report.is_file():
                return self.reply(b'Run tools/voice_lab/chant.py to generate the study.', 'text/plain', 404)
            return self.reply(report.read_bytes(), 'text/html; charset=utf-8', report=True)
        if self.path == '/favicon.ico':
            return self.reply(b'', 'image/x-icon', 204)
        if self.path in files:
            name, mime = files[self.path]
            return self.reply((HERE / name).read_bytes(), mime)
        if self.path in ('/GentiumPlus-Regular.ttf', '/GentiumPlus-Italic.ttf', '/Inter.ttf'):
            return self.reply((ROOT / 'assets/fonts/reader' / self.path[1:]).read_bytes(), 'font/ttf')
        match = re.fullmatch('/(audio|timing)/([a-f0-9]{64})', self.path)
        if match:
            row = lab.db.execute('SELECT audio,timing FROM takes WHERE id=?', (match[2],)).fetchone()
            if row:
                return self.reply(row[0], 'audio/mpeg') if match[1] == 'audio' else self.reply(json.loads(row[1]))
        self.reply({}, status=404)

    def do_POST(self):
        if (self.headers.get('Origin') != ORIGIN or self.headers.get('Host') != f'{ADDRESS}:{PORT}'
                or self.headers.get('Content-Type') != 'application/json'):
            return self.reply({}, status=403)
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= 32000:
                return self.reply({}, status=413)
            data = json.loads(self.rfile.read(size))
            if self.path == '/refresh':
                lab.refresh()
                return self.reply(lab.history())
            if self.path == '/star':
                lab.shortlist(data['voice'], data['saved'])
                return self.reply({})
            if self.path == '/state':
                return self.reply(lab.history())
            if self.path == '/texts':
                return self.reply({name: (HERE / f'{name}.txt').read_text(encoding='utf8').strip()
                                   for name in ('reverence', 'mindfulness')})
            if self.path == '/render':
                return self.reply(lab.render(data))
            if self.path == '/choice':
                lab.choose(data)
                return self.reply(lab.history())
            if self.path == '/preview':
                return self.reply(dict(audio=base64.b64encode(lab.preview(data['voice'])).decode()))
            self.reply({}, status=404)
        except (OSError, http.client.HTTPException):
            self.reply(dict(error='Network error. Check your connection before retrying.'), status=502)
        except (KeyError, TypeError, AttributeError, ValueError) as exc:
            self.reply(dict(error=str(exc) if type(exc) is ValueError else 'Invalid request or response.'), status=400)


if __name__ == '__main__':
    lab = Lab(HOME)
    server = ThreadingHTTPServer((ADDRESS, PORT), Handler)
    print(ORIGIN, flush=True)
    server.serve_forever()
