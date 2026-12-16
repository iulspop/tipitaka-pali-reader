"""Build the portable reader in isolation, omitting native database assets."""
from pathlib import Path
import argparse
import hashlib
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
    (stage / 'pubspec.yaml').write_text(''.join(line for line in spec.splitlines(True)
        if 'assets/database/' not in line and not line.startswith(('  sherpa_onnx:', '  audioplayers:'))))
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
    worker.write_text(before + 'const CORE = ["./", "assets/assets/chanting.json.gz", ' + core)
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
