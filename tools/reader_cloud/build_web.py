"""Build the portable reader in isolation, omitting native database assets."""
from pathlib import Path
import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile

from guide_assets import stage_guides

parser = argparse.ArgumentParser()
parser.add_argument('--production-candidate', action='store_true',
                    help='Package the instrumented production reader separately without publishing')
parser.add_argument('--rollout-percent', type=int, default=100,
                    help='Stable fraction of production browsers with reporting on by default')
parser.add_argument('--country-counts', action='store_true',
                    help='Include the independent, default-on country counter')
parser.add_argument('--observability', action='store_true',
                    help='Include reader telemetry (default on for production candidates)')
parser.add_argument('--reading-preview', action='store_true',
                    help='Package the verified HTML passages with the optimized web reader')
parser.add_argument('--sharing', action='store_true', help='Enable the reviewed clip editor')
parser.add_argument('--full-routing', action='store_true',
                    help='Add the full corpus Worker assets to the preview build')
parser.add_argument('--indexing-pilot', action='store_true')
parser.add_argument('--stream-probe', action='store_true')
parser.add_argument('--benchmark-variant', choices='ABCD',
                    help='Build a private A/B/C/D first-load candidate')
parser.add_argument('--verified-start', action='store_true',
                    help='Local experiment with a release-pinned corpus cache')
parser.add_argument('--split-guides', action='store_true')
parser.add_argument('--defer-literata', action='store_true')
args = parser.parse_args()
if args.sharing and not args.full_routing:
    parser.error('--sharing needs --full-routing')
if not 0 <= args.rollout_percent <= 100:
    parser.error('Rollout must be 0 to 100')
if args.full_routing and not args.reading_preview:
    parser.error('--full-routing requires --reading-preview')
if args.production_candidate:
    if not (args.observability and args.country_counts and args.reading_preview):
        parser.error('Production requires --observability --country-counts --reading-preview')
    if os.environ.get('TPR_AUDIO_URL', '').rstrip('/') != 'https://tpr-audio.polyanova.workers.dev':
        parser.error('Explicit production TPR_AUDIO_URL required')
if args.country_counts and not args.observability:
    parser.error('Country counts require the pilot build')
if args.reading_preview:
    if args.verified_start:
        parser.error('Reading previews use normal corpus revalidation')
    args.split_guides = args.defer_literata = True
experiments = [name for name, active in [('verified', args.verified_start),
    ('guides', args.split_guides), ('literata', args.defer_literata)] if active]
if experiments and (args.indexing_pilot or args.stream_probe or args.benchmark_variant):
    parser.error('Use a separate local trial for phase two')
variant = args.benchmark_variant
if variant and (args.indexing_pilot or args.stream_probe or args.verified_start):
    parser.error('Benchmark the standard web reader separately')
eager_search = variant in ('A', 'C')
lazy_fonts = variant not in ('A', 'B') and not args.stream_probe
pilot = args.indexing_pilot or args.reading_preview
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
    if lazy_fonts:
        # Move script families out of Flutter's eagerly downloaded FontManifest.
        # Stage the original files as assets so the SDK handles cache hashes.
        first = 'Literata' if args.defer_literata else 'Pyidaungsu'
        start = spec.index(f'    - family: {first}\n')
        end = spec.index('\ndependency_overrides:', start)
        families = {}
        for block in spec[start:end].split('    - family: ')[1:]:
            family, body = block.split('\n', 1)
            files = [path.strip().replace('\\', '/') for path in
                     re.findall(r'^        - asset: (.+)$', body, re.M)]
            if not files or not all(path.startswith('assets/fonts/') for path in files):
                raise SystemExit(f'Review deferred reader font {family}')
            families[family.lower()] = files
        families['tpr chinese'] = ['assets/fonts/reader/Chinese.ttf']
        extra_fonts = ['NotoSansBengali', 'NotoSansKhmer', 'NotoSansTamil', 'NotoSerifJP', 'NotoSerifKR']
        for family in extra_fonts:
            families[family.lower()] = [f'assets/fonts/reader/{family}.ttf']
        (stage / 'script-fonts.json').write_text(json.dumps(families))
        assets = ['script-fonts.json', 'assets/fonts/reader/notoserifsc-OFL.txt', *(p for files in families.values() for p in files)]
        assets.extend(f'assets/fonts/reader/{family}-OFL.txt' for family in extra_fonts)
        spec = (spec[:start] + spec[end:]).replace(
            marker, '\n' + ''.join(f'    - {path}\n' for path in assets) + marker)
    if args.split_guides:
        guides = stage_guides(root / 'assets/chanting.json.gz', stage)
        spec = spec.replace(marker, '\n' + ''.join(f'    - {path}\n' for path in guides) + marker)
    (stage / 'pubspec.yaml').write_text(''.join(line for line in spec.splitlines(True)
        if 'assets/database/' not in line and not line.startswith(('  sherpa_onnx:', '  audioplayers:', '  opus_codec:'))))
    shutil.copy(root / 'pubspec.lock', stage)
    subprocess.run(['flutter', 'pub', 'get', '--offline'], cwd=stage, check=True)
    digest = hashlib.sha256((content / 'manifest.json').read_bytes()).hexdigest() if args.verified_start or args.full_routing else ''
    # Leave the public manifest and its revision untouched. The matching
    # reader build can fetch language-specific translation maps on demand.
    startup_files = {}
    if args.full_routing:
        startup = json.loads((content / 'manifest.json').read_bytes())
        refs = {}
        for lang, group in startup.pop('translationGroups', {}).items():
            packed = gzip.compress(json.dumps(group, separators=(',', ':')).encode(), mtime=0)
            key = hashlib.sha256(packed).hexdigest()
            startup_files[key] = packed
            refs[lang] = [key, len(packed)]
        startup['translationRefs'] = refs
        startup['revision'] = digest
        raw = json.dumps(startup, ensure_ascii=False, separators=(',', ':')).encode()
        startup_id = hashlib.sha256(raw).hexdigest()
        startup_files[startup_id + '.json'] = raw
    subprocess.run(['flutter', 'build', 'web', '--no-pub', '--no-wasm-dry-run',
                    *(['--dart-define=TPR_AUDIO_URL=' + os.environ['TPR_AUDIO_URL'].rstrip('/')]
                      if os.environ.get('TPR_AUDIO_URL') else []),
                    *(['--dart-define=TPR_PLAYBACK_STATS_DEFAULT=true'] if args.production_candidate else []),
                    *(['--dart-define=TPR_OBSERVE=true'] if args.observability else []),
                    *(['--dart-define=TPR_INDEXING_PILOT=true'] if pilot else []),
                    *(['--dart-define=TPR_EAGER_SEARCH=true'] if eager_search else []),
                    *(['--dart-define=TPR_LAZY_FONTS=true'] if lazy_fonts else []),
                    *(['--dart-define=TPR_RELEASE_DIGEST=' + digest] if digest else []),
                    *(['--dart-define=TPR_STARTUP_ID=' + startup_id] if args.full_routing else []),
                    *(['--dart-define=TPR_SPLIT_GUIDES=true'] if args.split_guides else []),
                    *(['--dart-define=TPR_DEFER_LITERATA=true'] if args.defer_literata else []),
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
    if args.observability:
        index = site / 'index.html'
        hook = "</head>"
        inline = (root / 'tools/observability/reader.js').read_text()
        assert index.read_text().count(hook) == 1 and '</script' not in inline
        assert inline.count('__TPR_DIAGNOSTICS_DEFAULT__') == 1
        inline = inline.replace('__TPR_DIAGNOSTICS_DEFAULT__',
                                'on' if args.production_candidate else 'off')
        assert inline.count('__TPR_ROLLOUT_PERCENT__') == 1
        inline = inline.replace('__TPR_ROLLOUT_PERCENT__', str(args.rollout_percent))
        tag = '<script data-country-counts>' if args.country_counts else '<script>'
        index.write_text(index.read_text().replace(hook, tag + inline + '</script>' + hook))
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
    if args.full_routing:
        for name, output in [('style.css', 'sharing.css'), ('client.js', 'sharing.js')]:
            shutil.copyfile(root / 'tools/sharing' / name, site / output)
        if args.sharing:
            index = site / 'index.html'
            index.write_text(index.read_text().replace('</head>',
                '<link rel="stylesheet" href="/sharing.css"><script defer src="/sharing.js"></script></head>'))
        (site / 'sharing-telemetry.js').write_text('')
    bootstrap = update_reference('index.html', 'src=', 'flutter_bootstrap.js')
    chat = [update_reference('index.html', attr, name) for attr, name in
            [('src=', 'conversation.js'), ('href=', 'conversation.css')]]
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
    preload = chat + ['./', 'assets/Roboto-Regular.ttf', 'manifest.json', 'reading_clip.js',
                      'assets/guide-outline.json.gz' if args.split_guides else 'assets/assets/chanting.json.gz']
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
    for name, data in startup_files.items():
        (dest / name).write_bytes(data)
    if args.full_routing:
        index = site / 'index.html'
        startup_script = (root / 'tools/reader_cloud/startup.js').read_text()
        startup_script = startup_script.replace('__STARTUP_ID__', startup_id).replace('__CATALOG_ID__', startup['catalog'][0])
        index.write_text(index.read_text().replace('</head>', '<script>' + startup_script + '</script></head>'))
    (site / '_headers').write_text('/content/manifest.json\n  Cache-Control: no-cache\n')
    target = build / ('reader-pilot' if pilot else 'reader-site')
    if args.verified_start:
        if hashlib.sha256((dest / 'manifest.json').read_bytes()).hexdigest() != digest:
            raise SystemExit('Corpus changed during build')
    if experiments:
        target = build / ('phase2-' + '-'.join(experiments))
    if variant:
        target = build / f'first-load-{variant}'
    if args.reading_preview:
        target = build / 'reader-preview'
        subprocess.run(['node', 'tools/reader_cloud/reading_preview.cjs',
                        '--stage', str(site)], cwd=root, check=True)
    if args.full_routing:
        subprocess.run(['node', 'tools/reader_cloud/build_home.cjs', str(site)],
                       cwd=root, check=True)
    if args.observability:
        target = build / ('observability-release' if args.production_candidate else 'observability-pilot')
        # Identify the cached client independently of the active intake Worker.
        # Hash the packaged shell before filling its own build marker.
        shells = [site / 'index.html']
        if args.reading_preview:
            shells.extend(sorted((site / 'read').rglob('*.html')))
            if len(shells) == 1:
                raise SystemExit('Missing packaged previews')
        identity = hashlib.sha256()
        if args.full_routing:
            for shared in ('sharing.js', 'sharing.css'):
                identity.update(hashlib.sha256((site / shared).read_bytes()).digest())
        for asset in ('index.html', 'main.dart.js', 'conversation.js',
                      'conversation.css', 'content/manifest.json'):
            identity.update(hashlib.sha256((site / asset).read_bytes()).digest())
        for preview in shells[1:]:
            identity.update(hashlib.sha256(preview.read_bytes()).digest())
        reader_build = identity.hexdigest()[:16]
        for path in shells:
            shell = path.read_text()
            if shell.count('__TPR_READER_BUILD__') != 1:
                raise SystemExit(f'Missing reader build marker in {path.name}')
            path.write_text(shell.replace('__TPR_READER_BUILD__', reader_build))
        if args.full_routing:
            (site / 'sharing-telemetry.js').write_text(inline.replace('__TPR_READER_BUILD__', reader_build))
        print('Reader build', reader_build)
    if args.full_routing:
        subprocess.run(['node','tools/reader_cloud/build_routes.cjs',str(site)],check=True)
        if args.sharing:
            subprocess.run(['node','tools/sharing/build-narration.mjs',str(site)],check=True)
            subprocess.run(['python3','tools/sharing/story-font.py',str(site)],check=True)
    if target.exists():
        target.rename(stage / 'old-site')
    site.rename(target)
    print('Built', target)
