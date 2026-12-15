"""Build the portable reader in isolation, omitting native database assets."""
from pathlib import Path
import argparse
import os
import re
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--indexing-pilot', action='store_true')
pilot = parser.parse_args().indexing_pilot
root = Path(__file__).resolve().parents[2]
build = root / 'build'
content = build / 'content'
if not (content / 'manifest.json').exists():
    raise SystemExit('Run python3 tools/reader_cloud/export.py first')
with tempfile.TemporaryDirectory(dir=build) as tmp:
    stage = Path(tmp)
    for name in ('lib', 'packages', 'assets', 'docs', 'web'):
        (stage / name).symlink_to(root / name, target_is_directory=True)
    spec = (root / 'pubspec.yaml').read_text()
    (stage / 'pubspec.yaml').write_text(''.join(line for line in spec.splitlines(True)
        if 'assets/database/' not in line and not line.startswith(('  sherpa_onnx:', '  audioplayers:'))))
    shutil.copy(root / 'pubspec.lock', stage)
    subprocess.run(['flutter', 'pub', 'get', '--offline'], cwd=stage, check=True)
    subprocess.run(['flutter', 'build', 'web', '--no-pub', '--no-wasm-dry-run',
                    *(['--dart-define=TPR_AUDIO_URL=' + os.environ['TPR_AUDIO_URL'].rstrip('/')]
                      if os.environ.get('TPR_AUDIO_URL') else []),
                    *(['--dart-define=TPR_INDEXING_PILOT=true'] if pilot else []),
                    '--no-web-resources-cdn', '-t', 'lib/main_cloud.dart'], cwd=stage, check=True)
    site = stage / 'build/web'
    if (site / 'assets/assets/database').exists():
        raise SystemExit('Unexpected native data in web build')
    # Flutter 3.38 precaches /index.html but its offline navigation looks up /.
    worker = site / 'flutter_service_worker.js'
    js = worker.read_text()
    if 'const CORE = [' not in js:
        raise SystemExit('Review Flutter offline bootstrap after SDK change')
    worker.write_text(js.replace('const CORE = [', 'const CORE = ["./", "assets/assets/chanting.json.gz", ', 1))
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
