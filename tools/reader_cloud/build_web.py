"""Build the portable reader in isolation, omitting native database assets."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--indexing-pilot', action='store_true')
parser.add_argument('--stream-probe', action='store_true')
args = parser.parse_args()
pilot = args.indexing_pilot
root = Path(__file__).resolve().parents[2]
build = root / 'build'
content = build / 'content'
build.mkdir(exist_ok=True)
if not args.stream_probe and not (content / 'manifest.json').exists():
    raise SystemExit('Run python3 tools/reader_cloud/export.py first')
with tempfile.TemporaryDirectory(dir=build) as tmp:
    stage = Path(tmp)
    for name in ('lib', 'packages', 'assets', 'docs', 'web'):
        (stage / name).symlink_to(root / name, target_is_directory=True)
    entry = 'lib/main_cloud.dart'
    if args.stream_probe:
        entry = 'stream_probe.dart'
        shutil.copy(root / 'tools/audio' / entry, stage)
    spec = (root / 'pubspec.yaml').read_text()
    # CanvasKit downloads its default font at startup even with the local
    # renderer. Register the SDK copy in the isolated web build instead.
    material = Path(shutil.which('flutter')).resolve().parent / 'cache/artifacts/material_fonts'
    for name in ('Roboto-Regular.ttf', 'Roboto_LICENSE.txt'):
        shutil.copy(material / name, stage / name)
    marker = '\n  fonts:\n'
    if spec.count(marker) != 1:
        raise SystemExit('Review reader font declarations before staging Roboto')
    spec = spec.replace(marker, '''
    - Roboto_LICENSE.txt
  fonts:
    - family: Roboto
      fonts:
        - asset: Roboto-Regular.ttf
''')
    (stage / 'pubspec.yaml').write_text(''.join(line for line in spec.splitlines(True)
        if 'assets/database/' not in line and not line.startswith(('  sherpa_onnx:', '  audioplayers:', '  opus_codec:'))))
    shutil.copy(root / 'pubspec.lock', stage)
    subprocess.run(['flutter', 'pub', 'get', '--offline'], cwd=stage, check=True)
    subprocess.run(['flutter', 'build', 'web', '--no-pub', '--no-wasm-dry-run',
                    *(['--dart-define=TPR_AUDIO_URL=' + os.environ['TPR_AUDIO_URL'].rstrip('/')]
                      if os.environ.get('TPR_AUDIO_URL') else []),
                    *(['--dart-define=TPR_INDEXING_PILOT=true'] if pilot else []),
                    '--no-web-resources-cdn', '-t', entry], cwd=stage, check=True)
    site = stage / 'build/web'
    if (site / 'assets/assets/database').exists():
        raise SystemExit('Unexpected native data in web build')
    if args.stream_probe:
        probe = build / 'stream-probe'
        probe.mkdir(exist_ok=True)
        shutil.copy(site / 'main.dart.js', probe)
        shutil.copytree(site / 'canvaskit', probe / 'canvaskit', dirs_exist_ok=True)
        raise SystemExit(0)
    # Flutter 3.38 precaches /index.html but its offline navigation looks up /.
    worker = site / 'flutter_service_worker.js'
    js = worker.read_text()
    if 'const CORE = [' not in js:
        raise SystemExit('Review Flutter offline bootstrap after SDK change')
    # An existing Flutter worker serves bootstrap and main cache-first, even
    # on a page refresh. Give each release fresh URLs and precache those exact
    # requests so the same build also starts offline.
    def versioned(name):
        digest = hashlib.sha256((site / name).read_bytes()).hexdigest()[:16]
        return f'{name}?v={digest}'

    def update_reference(file, prefix, name):
        path = site / file
        source = path.read_text()
        reference = f'{prefix}"{name}"'
        if source.count(reference) != 1:
            raise SystemExit(f'Review {file} after Flutter SDK change')
        url = versioned(name)
        path.write_text(source.replace(reference, f'{prefix}"{url}"'))
        return url

    main = update_reference('flutter_bootstrap.js', '"mainJsPath":', 'main.dart.js')
    bootstrap = update_reference('index.html', 'src=', 'flutter_bootstrap.js')
    before, core = js.split('const CORE = [', 1)
    core = core.replace('"main.dart.js"', f'"{main}"', 1)
    core = core.replace('"flutter_bootstrap.js"', f'"{bootstrap}"', 1)
    # Deep links share one cached shell. Preserve query parameters for Flutter
    # and avoid writing a separate cache entry for each reading location.
    anchor = '''  var origin = self.location.origin;
  var key = event.request.url.substring(origin.length + 1);'''
    if core.count(anchor) != 1:
        raise SystemExit('Review Flutter navigation after SDK change')
    core = core.replace(anchor, anchor + """
  if (event.request.mode === 'navigate') {
    const url = new URL(event.request.url);
    if (url.origin === origin && url.pathname === '/' && url.search) {
      event.respondWith(fetch(event.request).catch(async (error) => {
        const cache = await caches.open(CACHE_NAME);
        const shell = await cache.match('/');
        if (!shell) throw error;
        return shell;
      }));
      return;
    }
  }""")
    # These controls may first appear after the listener goes offline.
    controls = ['Previous', 'Next', 'Play', 'Pause', 'Stop', 'Locate', 'Retry']
    preload = ['./', 'assets/Roboto-Regular.ttf', 'manifest.json', 'reading_clip.js', 'assets/assets/chanting.json.gz']
    for control in controls:
        icon = f'assets/docs/design-system/icons/{control}.svg'
        if not (site / icon).is_file():
            raise SystemExit(f'Missing offline playback control {control}')
        preload.append(icon)
    worker.write_text(before + 'const CORE = ' + json.dumps(preload)[:-1] + ', ' + core)
    dest = site / 'content'
    dest.mkdir()
    manifest = (content / 'manifest.json').read_text()
    for key in set(re.findall(r'"([0-9a-f]{64})"', manifest)):
        shutil.copy(content / key, dest / key)
    (dest / 'manifest.json').write_text(manifest)
    (site / '_headers').write_text('/content/manifest.json\n  Cache-Control: no-cache\n')
    target = build / ('reader-pilot' if pilot else 'reader-site')
    if target.exists():
        target.rename(stage / 'old-site')
    site.rename(target)
    print('Built', target)
