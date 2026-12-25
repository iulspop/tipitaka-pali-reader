import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/eleven.dart' show GeorgeRecording;
import 'package:tipitaka_pali/observability/operation.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/narration_store.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';

class _PlaybackCache extends PackCache {
  _PlaybackCache(super.dir);
  final saved = Completer<void>();
  bool full = false;

  @override
  Future<void> put(String key, Uint8List bytes) async {
    if (full) throw const FileSystemException('full');
    await super.put(key, bytes);
    if (key.startsWith('audio-played-') && !saved.isCompleted) saved.complete();
  }
}

// The player intentionally returns before its local writes finish.
class _TrackedStore extends NarrationStore {
  _TrackedStore(Client client, PackCache cache)
      : super('https://test', client, () => false, open: () async => cache);

  final writes = <Future<void>>[];

  @override
  Future<void> rememberPlayback(String plan, int index, Uint8List bytes) {
    final write = super.rememberPlayback(plan, index, bytes);
    writes.add(write);
    return write;
  }
}

class _PlayTrace extends ReaderOperation {
  _PlayTrace() : super('narration.start');
  bool enabled = true;
  final fields = <String, Object>{};
  @override
  String get header =>
      enabled ? '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01' : '';

  @override
  void annotate(Map<String, Object> values) => fields.addAll(values);
}

void main() {
  test('textual variants preserve George catalog groups and displayed offsets', () {
    final variant = 'Evaṃ [NaN] me sutaṃ [alt].';
    AudioPlan plan(String text) => AudioPlan([
          const Passage(Place('M-i', 280), 'Uddeso'),
          Passage(const Place('M-i', 281), text, translation: 'Thus [note] I heard.'),
        ]);
    final shown = plan(variant);
    final hidden = plan(cleanText(variant));
    expect(shown.id, hidden.id);
    expect(shown.index, hidden.index);
    final words = shown.groups.single.alignment.firstWhere((l) => l.position == 2).words;
    expect(words.map((w) => variant.substring(w.$2, w.$3)), ['Evaṃ', 'me', 'sutaṃ']);
    expect(words.map((w) => w.$1),
        hidden.groups.single.alignment.firstWhere((l) => l.position == 2).words.map((w) => w.$1));
  });

  test('long variants cannot split an otherwise identical narration batch', () {
    final text = 'Evaṃ [${'variant ' * 60}] me sutaṃ.';
    AudioPlan plan(bool variants) => AudioPlan([
          const Passage(Place('M-i', 280), 'Uddeso'),
          Passage(const Place('M-i', 281), cleanText(text, variants: variants)),
          const Passage(Place('M-i', 282), 'Bhikkhave'),
        ]);
    final shown = plan(true);
    final hidden = plan(false);
    expect(hidden.groups, hasLength(1));
    expect(shown.catalog, hidden.catalog);
    expect(shown.index, hidden.index);
    expect(shown.id, hidden.id);
  });

  test('Streaming only fetches online without saving an offline copy', () async {
    final bytes = Uint8List.fromList([1, 2, 3]);
    final digest = sha256.convert(bytes).toString();
    var offline = false;
    final client = MockClient((_) async => Response.bytes(bytes, 200));
    final store = NarrationStore('https://test', client, () => offline,
        open: null);
    expect(await store.packet(digest, 0, Completer<void>()), bytes);
    await store.rememberPlayback('plan', 0, bytes);
    offline = true;
    expect(store.packet(digest, 0, Completer<void>()), throwsStateError);
    expect(await store.group('plan', 0), isNull);
  });


  test('adaptive listening follows audible time and loop boundaries and closes once', () async {
    final requests = <Map>[];
    final client = MockClient((r) async {
      if (!r.url.path.startsWith('/v2/window/')) return Response('',404);
      requests.add(jsonDecode(r.body) as Map);
      return Response('',204);
    });
    final plan = AudioPlan(List.generate(8,(i)=>Passage(Place('DN',i+1),'Evaṃ.',translation:'Thus.')),boundaries:{0,1,2,3,4,5,6,7});
    final clip=GeorgeRecording.sentencePacket(plan.groups.first,0,Uint8List(48000),[0]);
    final audio=CloudAudio('https://test',client);
    final w=audio.window=ListeningWindow(audio,plan);
    for(final delta in [0.0,1.0,29.0,90.0,480.0]){
      w.advance(0,delta,0,clip,0.5,null,6);
    }
    audio.cancelPackets();
    w.close();
    await Future<void>.delayed(Duration.zero);
    expect(requests.map((r)=>r['seq']),[1,2,3,4,5]);
    expect(requests.first['groups'],[[0,0],[1,2],[2,4]]);
    expect(requests.last['stop'],true);
    expect(requests.map((r)=>r['session']).toSet().length,1);
    expect([0,30,120,600].map((s)=>ListeningWindow.horizon(s.toDouble())),[60,120,180,300]);
  });

  for (final compact in [true, false]) {
    for (final mode in ['linked', 'revoked', 'other host', 'blocked header', 'mixed']) {
      test('foreground delivery and local replay compact=$compact, $mode',
          () async {
        const endpoint = String.fromEnvironment('TPR_AUDIO_URL',
            defaultValue: 'https://tpr-audio.polyanova.workers.dev');
        final dir = await Directory.systemTemp.createTemp();
        addTearDown(() => dir.delete(recursive: true));
        final cache = PackCache(dir);
        final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ.')]);
        final trace = _PlayTrace();
        final size = plan.groups.single.text.length;
        final times =
            utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
        final packet = ByteData(972)
          ..setUint32(0, 24000, Endian.little)
          ..setUint32(968, 0x4f676753);
        final bytes = compact
            ? packet.buffer.asUint8List()
            : Uint8List.fromList([
                ...(ByteData(4)..setUint32(0, times.length))
                    .buffer
                    .asUint8List(),
                ...times,
                ...List.filled(480 * size, 1)
              ]);
        final digest = sha256.convert(bytes).toString();
        final manifest = utf8.encode(jsonEncode({
          'version': 2,
          'edition': plan.id,
          'entries': [
            [
              {
                'asset': digest,
                if (compact)
                  'opus': [
                    [digest, 24000]
                  ],
              }
            ]
          ]
        }));
        final id = sha256.convert(manifest).toString();
        final gap = utf8.encode(jsonEncode({
          'version': 2,
          'edition': plan.id,
          'entries': [[]]
        }));
        final gapId = sha256.convert(gap).toString();
        final headers = <String?>[];
        final client = MockClient((r) async {
          if (r.method == 'POST' && r.url.path.startsWith('/v2/listened/')) {
            return Response('', 204);
          }
          final key = r.url.pathSegments.last;
          if (key == digest) {
            headers.add(r.headers['traceparent']);
            if (mode == 'blocked header' && headers.last != null) {
              throw ClientException('preflight refused');
            }
            return Response.bytes(bytes, 200);
          }
          expect(r.headers.containsKey('traceparent'), false);
          if (key == id) {
            if (mode == 'revoked') trace.enabled = false;
            return Response.bytes(manifest, 200);
          }
          if (key == gapId) return Response.bytes(gap, 200);
          expect(key, plan.id);
          expect(r.url.queryParameters['layers'], '1');
          if (mode == 'mixed') {
            return Response(jsonEncode({
              'manifest': gapId,
              'fallbacks': [id],
              'scripts': ['kannada', 'roman'],
            }), 200);
          }
          return Response(jsonEncode({'manifest': id, 'scripts': ['kannada']}), 200);
        });
        for (final local in [false, true]) {
          final store = NarrationStore(
              mode == 'other host' ? 'https://other.invalid' : endpoint,
              client,
              () => false,
              compact: compact,
              open: () async => cache);
          final audio = CloudAudio(endpoint, client,
              store: store, decoder: (_) async => Float32List(24000))
            ..observation = trace
            ..beginPlayback();
          trace.fields.clear();
          await audio.playFrom(plan, 0, () => true, prefetch: false);
          expect(audio.observedCache, local ? 'local' : 'hit');
          expect(trace.fields['cache_layer'], audio.observedCache);
          expect(trace.fields['freshness'], mode == 'mixed' ? 'legacy' : 'current');
          expect(trace.fields['script'], mode == 'mixed' ? 'roman' : 'kannada');
          expect(trace.fields['codec'], compact ? 'opus' : 'pcm');
          if (mode != 'revoked') expect(trace.fields['decode_ms'], isA<int>());
          expect(
              headers,
              mode == 'blocked header'
                  ? [trace.header, null]
                  : [mode == 'linked' || mode == 'mixed' ? trace.header : null]);
        }
      });
    }
  }
  test(
      'document completion uses a foreground request, read-only status and no offline work',
      () async {
    var offline = false;
    final calls = <String>[];
    final store = NarrationStore('https://test', MockClient((req) async {
      calls.add('${req.method} ${req.url.path}');
      return Response(
          jsonEncode({'state': req.method == 'GET' ? 'ready' : 'queued'}), 200);
    }), () => offline);
    expect(await store.completion('guide', start: 12), contains('Preparing upcoming passages'));
    expect(await store.completion('guide'), contains('Ready'));
    offline = true;
    expect(await store.completion('guide', start: 7), isNull);
    expect(calls, ['POST /v2/completion/guide/12', 'GET /v2/completion/guide']);
  });

  test("mixed releases adopt current groups on refresh and signal only real legacy playback",
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final data = <String, List<int>>{};
    String save(List<int> b) {
      final id = sha256.convert(b).toString();
      data[id] = b;
      return id;
    }

    String manifest(List groups) => save(utf8.encode(
        jsonEncode({'version': 2, 'edition': 'sn', 'entries': groups})));
    List row(int n) => [
          {
            'asset': save([n])
          }
        ];
    final old = manifest([row(1), row(2)]);
    var current = manifest([row(3), []]);
    var signals = 0;
    final client = MockClient((r) async {
      if (r.method == 'POST') {
        expect(r.url.path, '/v2/listened/sn/1');
        signals++;
        return Response('', 204);
      }
      if (r.url.path.endsWith('/documents/sn'))
        return Response(
            jsonEncode({
              'manifest': current,
              'scripts': ['kannada', 'roman'],
              'fallbacks': [old]
            }),
            200);
      return Response.bytes(data[r.url.pathSegments.last]!, 200);
    });
    final store = NarrationStore('https://test', client, () => false,
        open: () async => cache);
    expect(await store.group('sn', 0), [3]);
    final selected = PlaybackFetch();
    expect(await store.group('sn', 1, playback: selected), [2]);
    expect(selected.source, {'freshness': 'legacy', 'script': 'roman'});
    expect(signals, 0);
    await store.listened('sn', 0);
    await store.listened('sn', 1);
    await store.listened('sn', 1);
    expect(signals, 1);
    current = manifest([row(3), row(4)]);
    store.refreshAfterWait('sn', store.selection('sn'));
    final pinned = PlaybackFetch();
    expect(await store.group('sn', 1, playback: pinned), [4]);
    expect(pinned.source?['script'], 'kannada');
    store.refreshOnStart();
    final updated = PlaybackFetch();
    expect(await store.group('sn', 1, playback: updated), [4]);
    expect(updated.source, {'freshness': 'current', 'script': 'kannada'});
  });

  for (final supported in [true, false]) {
    test(
        'offline download verifies Opus and falls back on unsupported decoder ($supported)',
        () async {
      final dir = await Directory.systemTemp.createTemp();
      addTearDown(() => dir.delete(recursive: true));
      final cache = PackCache(dir);
      final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ.')]);
      final file = ByteData(972)
        ..setUint32(0, 24000, Endian.little)
        ..setUint32(968, 0x4f676753);
      final files = <String, List<int>>{};
      String add(List<int> b) {
        final key = sha256.convert(b).toString();
        files[key] = b;
        return key;
      }

      final packet = add(file.buffer.asUint8List());
      final master = add([1, 2, 3]);
      String index(List row) => add(utf8.encode(jsonEncode({
            'version': 2,
            'edition': plan.id,
            'entries': [row]
          })));
      var manifest = index([
        {
          'asset': master,
          'opus': [
            [packet, 24000]
          ]
        }
      ]);
      var offline = false;
      final fetched = <String>[];
      final client = MockClient((request) async {
        expect(offline, isFalse);
        final key = request.url.pathSegments.last;
        if (key == plan.id) {
          expect(request.url.queryParameters['audio'], 'opus');
          return Response(jsonEncode({'manifest': manifest}), 200);
        }
        fetched.add(key);
        return Response.bytes(files[key]!, 200);
      });
      NarrationStore open() =>
          NarrationStore('https://test', client, () => offline,
              compact: true, open: () async => cache);
      Future<Float32List> decode(Uint8List bytes) async {
        if (!supported) throw UnsupportedError('codec');
        return Float32List(24000);
      }

      Future<(int, int)> save() =>
          open().download(plan.id, batches: plan.groups, decoder: decode);
      expect(await save(), (1, 1));
      expect(fetched, [manifest, packet, if (!supported) master]);
      manifest = index([]);
      expect(await save(), (1, 1));
      offline = true;
      if (supported) {
        final result = await CloudAudio('https://test', client,
                store: open(), decoder: decode)
            .playFrom(plan, 0, () => true);
        expect(result.pcm.bytes.length, 48000);
      } else {
        expect(await open().downloadedGroup(plan.id, 0), [1, 2, 3]);
      }
    });
  }
  test('play before publication, restart offline and reuse after publication',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = _PlaybackCache(dir);
    final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ me sutaṃ.')]);
    final size = plan.groups.single.text.length;
    final header = utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
    final bytes = Uint8List.fromList([
      ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
      ...header,
      ...List.filled(480 * size, 1),
    ]);
    final digest = sha256.convert(bytes).toString();
    final manifest = utf8.encode(jsonEncode({
      'version': 2,
      'edition': plan.id,
      'entries': [
        [
          {'asset': digest}
        ]
      ]
    }));
    final id = sha256.convert(manifest).toString();
    var published = false, offline = false;
    final requests = <String>[];
    final client = MockClient((r) async {
      requests.add(r.url.path);
      if (r.method == 'POST') return Response.bytes(bytes, 200);
      if (!published) return Response('', 404);
      if (r.url.path.endsWith(id)) return Response.bytes(manifest, 200);
      return Response(jsonEncode({'manifest': id}), 200);
    });
    const endpoint = 'https://audio.test';
    NarrationStore restart() => NarrationStore(endpoint, client, () => offline,
        open: () async => cache);
    Future<int> play() async {
      final audio = CloudAudio(endpoint, client, store: restart())
        ..beginPlayback();
      return (await audio.playFrom(plan, 0, () => true)).pcm.bytes.first;
    }

    expect(await play(), 1);
    await cache.saved.future.timeout(const Duration(seconds: 3));
    expect(requests, ['/v2/documents/${plan.id}', '/v1/${plan.id}/0']);
    requests.clear();
    offline = true;
    cache.full = true;
    await restart().rememberPlayback(plan.id, 0, Uint8List(8));
    cache.full = false;
    expect(await play(), 1);
    expect(await restart().group(plan.id, 1), isNull);
    expect(await restart().group('edited', 0), isNull);
    await cache.put('audio-$digest', Uint8List(8));
    expect(await restart().group(plan.id, 0), isNull);
    await cache.put('audio-$digest', bytes);
    await cache.put('audio-played-${plan.id}-0', Uint8List(64));
    expect(await restart().group(plan.id, 0), isNull);
    expect(requests, isEmpty);
    offline = false;
    expect(await restart().group(plan.id, 0), isNull);
    expect(await restart().download(plan.id, groupCount: 1), (0, 1));
    published = true;
    requests.clear();
    expect(await play(), 1);
    expect(requests, ['/v2/documents/${plan.id}', '/v2/assets/$id']);
  });

  for (final stage in ['catalog', 'probe']) {
    test('ordinary playback survives a stalled $stage and late miss', () async {
      final dir = await Directory.systemTemp.createTemp();
      addTearDown(() => dir.delete(recursive: true));
      final cache = PackCache(dir);
      final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ me sutaṃ.')]);
      final size = plan.groups.single.text.length;
      final header =
          utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
      Uint8List take(int sample) => Uint8List.fromList([
            ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
            ...header,
            ...List.filled(480 * size, sample),
          ]);
      final stalled = Completer<Response>();
      var restarting = true;
      var admissions = 0, probes = 0;
      final client = MockClient((r) async {
        if (r.method == 'GET') {
          if (restarting && stage == 'catalog') return stalled.future;
          return Response('', 404);
        }
        if (r.url.query == 'check=1') {
          probes++;
          if (restarting) return stalled.future;
          return Response.bytes(take(2), 200);
        }
        admissions++;
        return Response('', 503);
      });
      await _TrackedStore(client, cache).rememberPlayback(plan.id, 0, take(1));
      final store = _TrackedStore(client, cache);
      final audio = CloudAudio('https://test', client, store: store);
      Future<int> play() async {
        audio.beginPlayback();
        return (await audio.playFrom(plan, 0, () => true)).pcm.bytes.first;
      }

      try {
        expect(await play().timeout(const Duration(seconds: 2)), 1);
        expect(audio.generating.value, isFalse);
        expect(audio.waiting.value, isNull);
      } finally {
        restarting = false;
        stalled.complete(Response('', stage == 'catalog' ? 404 : 204));
      }
      await Future<void>.delayed(Duration.zero);
      expect(probes, stage == 'catalog' ? 0 : 1);
      expect((await audio.bufferedSentence(plan, 0))!.bytes.first, 1);
      expect(await play(), 2);
      expect(admissions, 0);
      await Future.wait(store.writes);
    });
  }

  test(
      'new playback honors a preferred retake and rollback without disrupting the active take',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ me sutaṃ.')]);
    final size = plan.groups.single.text.length;
    final header = utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
    final files = <String, List<int>>{};
    String put(List<int> data) {
      final key = sha256.convert(data).toString();
      files[key] = data;
      return key;
    }

    String take(int sample) {
      final id = put([
        ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
        ...header,
        ...List.filled(480 * size, sample)
      ]);
      return put(utf8.encode(jsonEncode({
        'version': 2,
        'edition': plan.id,
        'entries': [
          [
            {'asset': id}
          ]
        ]
      })));
    }

    final original = take(1), edit = take(2);
    var selected = original;
    Completer<void>? blocked;
    var clock = DateTime.utc(2026);
    var offline = false;
    final requests = <String>[];
    final client = MockClient((r) async {
      requests.add(r.method);
      final key = r.url.pathSegments.last;
      if (key == plan.id) {
        await blocked?.future;
        return Response(jsonEncode({'manifest': selected}), 200);
      }
      return Response.bytes(files[key]!, 200);
    });
    final store = NarrationStore('https://audio.test', client, () => offline,
        open: () async => cache, now: () => clock);
    final audio = CloudAudio('https://audio.test', client, store: store);
    Future<int> play() async {
      audio.beginPlayback();
      return (await audio.playFrom(plan, 0, () => true)).pcm.bytes.first;
    }

    expect(await play(), 1);
    selected = edit;
    expect(await play(), 1);
    expect(requests, hasLength(3));
    clock = clock.add(const Duration(seconds: 31));
    expect((await audio.bufferedSentence(plan, 0))!.bytes.first, 1);
    expect(await play(), 2);
    expect(requests, hasLength(6));
    selected = original;
    clock = clock.add(const Duration(seconds: 31));
    expect(await play(), 1);
    expect(requests, hasLength(7));
    offline = true;
    expect(await play(), 1);
    expect(requests, List.filled(7, 'GET'));

    // A fresh download invalidates decoded clips even inside the 30 s window.
    offline = false;
    selected = edit;
    expect(await store.download(plan.id), (1, 1));
    offline = true;
    expect(await play(), 2);
    expect(requests, List.filled(8, 'GET'));

    // Slow catalog after a restart. The downloaded edit should play
    // without waiting for the pointer, then yield to a confirmed rollback
    // on the next start, without replacing the playing clip.
    offline = false;
    selected = original;
    blocked = Completer<void>();
    try {
      expect(await play().timeout(const Duration(seconds: 2)), 2);
      expect(requests, List.filled(9, 'GET'));
    } finally {
      blocked.complete();
    }
    expect((await store.group(plan.id, 0))!.last, 1);
    expect((await audio.bufferedSentence(plan, 0))!.bytes.first, 2);
    expect(await play(), 1);
    expect(requests, List.filled(9, 'GET'));
  });

  test('share verified GETs, save only available groups and restart offline',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final bytes = Uint8List.fromList([1, 2, 3]);
    final asset = sha256.convert(bytes).toString();
    final manifest = utf8.encode(jsonEncode({
      'version': 2,
      'edition': 'book',
      'entries': [
        [
          {'asset': asset}
        ],
        []
      ]
    }));
    final key = sha256.convert(manifest).toString();
    var now = DateTime.utc(2026);
    var published = false;
    var calls = 0;
    var offline = false;
    final client = MockClient((request) async {
      calls++;
      expect(request.method, 'GET');
      expect(offline, false);
      return switch (request.url.pathSegments.last) {
        'book' when !published => Response('', 404),
        'book' => Response(jsonEncode({'manifest': key}), 200),
        _ when request.url.pathSegments.last == key =>
          Response.bytes(manifest, 200),
        _ => Response.bytes(bytes, 200)
      };
    });
    NarrationStore open() =>
        NarrationStore('https://audio.test', client, () => offline,
            open: () async => cache, now: () => now);
    final store = open();
    expect(await store.group('book', 0), isNull);
    published = true;
    expect(await store.group('book', 0), isNull);
    expect(calls, 1);
    calls = 0;
    now = now.add(const Duration(seconds: 31));
    expect(await Future.wait([store.group('book', 0), store.group('book', 0)]),
        [bytes, bytes]);
    expect(calls, 3);
    expect(await store.download('book'), (1, 2));
    expect(calls, 4);
    offline = true;
    expect(await open().group('book', 0), bytes);
    expect(await open().group('book', 1), isNull);
    await cache.put('audio-$asset', Uint8List(4));
    await expectLater(open().group('book', 0), throwsStateError);
    expect(calls, 4);
    offline = false;
    expect(await open().group('book', 0), bytes);
    expect(calls, 6);
  });

  test(
      'download reusable groups without an edition and keep the last verified download after a failed replacement',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final bytes = Uint8List.fromList([3, 7, 2]);
    final id = sha256.convert(bytes).toString();
    final unavailable = sha256.convert([9]).toString();
    final replacement = utf8.encode(jsonEncode({
      'version': 2,
      'edition': 'book',
      'entries': List.generate(
          65,
          (_) => [
                {'asset': unavailable}
              ])
    }));
    final revision = sha256.convert(replacement).toString();
    var offline = false, changed = false;
    final paths = <String>[];
    final client = MockClient((request) async {
      expect(request.method, 'GET');
      expect(offline, isFalse);
      final path = request.url.path;
      paths.add(path);
      if (path == '/v2/documents/book') {
        return changed
            ? Response(jsonEncode({'manifest': revision}), 200)
            : Response('', 404);
      }
      if (path == '/v2/assets/$revision') {
        return Response.bytes(replacement, 200);
      }
      if (path == '/v2/assets/$id') return Response.bytes(bytes, 200);
      if (path == '/v2/assets/$unavailable') return Response('', 503);
      final start = int.parse(request.url.pathSegments.last) * 64;
      return Response(
          jsonEncode({
            'edition': 'book',
            'total': 65,
            'start': start,
            'assets': List.filled(start == 0 ? 64 : 1, id)
          }),
          200);
    });
    NarrationStore open() =>
        NarrationStore('https://audio.test', client, () => offline,
            open: () async => cache);
    final store = open();
    expect(await store.download('book', groupCount: 65), (65, 65));
    expect(paths, [
      '/v2/documents/book',
      '/v2/reuse/book/0',
      '/v2/assets/$id',
      '/v2/reuse/book/1'
    ]);
    offline = true;
    expect(await open().group('book', 64), bytes);
    offline = false;
    changed = true;
    await expectLater(
        store.download('book', groupCount: 65), throwsFormatException);
    offline = true;
    expect(await store.group('book', 0), bytes);
    expect(await open().group('book', 64), bytes);
    expect(paths.length, 7);
  });
  test(
      'a later reuse page failure leaves verified gaps playable across restart',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final earlier = Uint8List.fromList([7, 8]),
        borrowed = Uint8List.fromList([1, 2]);
    final a = sha256.convert(earlier).toString(),
        b = sha256.convert(borrowed).toString();
    final prior = utf8.encode(jsonEncode({
      'version': 2,
      'edition': 'book',
      'entries': List.generate(
          65,
          (i) => [
                if (i == 0) {'asset': a}
              ])
    }));
    await cache.put('audio-$a', earlier);
    await cache.put('audio-download-book', prior);
    var offline = false;
    final requests = <String>[];
    final client = MockClient((r) async {
      requests.add('${r.method} ${r.url.path}');
      if (r.url.path.endsWith('/book')) return Response('', 404);
      if (r.url.path.endsWith('/0')) {
        return Response(
            jsonEncode({
              'edition': 'book',
              'start': 0,
              'total': 65,
              'assets': List.generate(64, (i) => i < 2 ? b : null)
            }),
            200);
      }
      if (r.url.path.endsWith(b)) return Response.bytes(borrowed, 200);
      return Response('', 503);
    });
    NarrationStore open() =>
        NarrationStore('https://test', client, () => offline,
            open: () async => cache);
    await expectLater(
        open().download('book', groupCount: 65), throwsStateError);
    expect(await cache.read('audio-download-book'), prior);
    offline = true;
    final restart = open();
    expect(await restart.group('book', 0), earlier);
    expect(await restart.group('book', 1), borrowed);
    expect(await restart.savedGroup('book', 1), borrowed);
    expect(await restart.group('book', 64), isNull);
    expect(await restart.group('other', 1), isNull);
    await cache.put('audio-$b', Uint8List(2));
    expect(await open().group('book', 1), isNull);
    expect(await restart.savedGroup('book', 1), isNull);
    expect(requests, [
      'GET /v2/documents/book',
      'GET /v2/reuse/book/0',
      'GET /v2/assets/$b',
      'GET /v2/reuse/book/1'
    ]);
  });
  test(
      'interrupted refresh keeps downloaded groups and retries only missing bytes',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final plan = AudioPlan([
      for (var i = 1; i <= 3; i++)
        Passage(Place('SN', i), 'dhamma ' * 30, translation: 'teaching ' * 10)
    ]);
    expect(plan.groups, hasLength(3));
    final files = <String, List<int>>{};
    String put(List<int> data) {
      final key = sha256.convert(data).toString();
      files[key] = data;
      return key;
    }

    final size = plan.groups.first.text.length;
    final header = utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
    String take(int sample) => put([
          ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
          ...header,
          ...List.filled(480 * size, sample)
        ]);
    final a = take(1), b = take(2), c = take(3), edit = take(4);
    String manifest(List<String?> ids) => put(utf8.encode(jsonEncode({
          'version': 2,
          'edition': plan.id,
          'entries': [
            for (final id in ids)
              [
                if (id != null) {'asset': id}
              ]
          ]
        })));
    var selected = manifest([a, b, null]);
    var offline = false, interrupt = true;
    final requests = <String>[];
    final client = MockClient((r) async {
      requests.add(r.url.pathSegments.last);
      expect(r.method, 'GET');
      expect(offline, isFalse);
      final id = requests.last;
      if (id == plan.id) {
        return Response(jsonEncode({'manifest': selected}), 200);
      }
      if (id == '0') return Response('', 404);
      if (id == c && interrupt) return Response('', 503);
      return Response.bytes(files[id]!, 200);
    });
    NarrationStore open() =>
        NarrationStore('https://audio.test', client, () => offline,
            open: () async => cache);
    Future<(int, int)> download() => open().download(plan.id, groupCount: 3);
    expect(await download(), (2, 3));
    selected = manifest([edit, null, c]);
    await expectLater(download(), throwsFormatException);
    offline = true;
    final previous = open();
    expect(await previous.group(plan.id, 0), files[a]);
    expect(await previous.group(plan.id, 1), files[b]);
    expect(await previous.group(plan.id, 2), isNull);
    offline = interrupt = false;
    requests.clear();
    expect(await download(), (3, 3));
    expect(requests, [plan.id, '0', c]);
    expect(await open().group(plan.id, 1), isNull);
    offline = true;
    final refreshed = open();
    expect(await refreshed.group(plan.id, 0), files[edit]);
    expect(await refreshed.group(plan.id, 1), files[b]);
    expect(await refreshed.group(plan.id, 2), files[c]);

    await cache.put('audio-$b', Uint8List(1));
    offline = false;
    requests.clear();
    expect(await download(), (2, 3));
    expect(requests, [plan.id, '0']);
    offline = true;
    final audio = CloudAudio('https://audio.test', client, store: open());
    Future<int> play(int pos) async =>
        (await audio.playFrom(plan, pos, () => true, prefetch: false))
            .pcm
            .bytes
            .first;
    expect(await play(0), 4);
    await expectLater(play(2), throwsA(isA<OfflineAudioGap>()));
    expect(await play(5), 3);
    expect(requests, [plan.id, '0']);

    // Later online playback cached a new selection without refreshing the
    // explicit download. Keep its original choices and fill only the gap.
    offline = false;
    selected = manifest([a, b, c]);
    expect(await open().group(plan.id, 1), files[b]);
    offline = true;
    requests.clear();
    final mixed = open();
    expect(await mixed.group(plan.id, 0), files[edit]);
    expect(await mixed.group(plan.id, 1), files[b]);
    expect(requests, isEmpty);
  });
  test('published playback survives a catalog gap without buying it again',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = _PlaybackCache(dir);
    final plan = AudioPlan([const Passage(Place('SN', 1), 'Evaṃ me sutaṃ.')]);
    final times = utf8.encode(jsonEncode(
        List.generate(plan.groups.single.text.length, (i) => i * .01)));
    final files = <String, Uint8List>{};
    String add(Uint8List bytes) {
      final digest = sha256.convert(bytes).toString();
      files[digest] = bytes;
      return digest;
    }

    String take(int sample) => add(Uint8List.fromList([
          ...(ByteData(4)..setUint32(0, times.length)).buffer.asUint8List(),
          ...times,
          ...List.filled(24000, sample),
        ]));
    final first = take(1), replacement = take(2), unsaved = take(3);
    String manifest(String? asset) => add(utf8.encode(jsonEncode({
          'version': 2,
          'edition': plan.id,
          'entries': [
            [
              if (asset != null) {'asset': asset}
            ]
          ]
        })));
    var selected = manifest(first);
    final gap = manifest(null);
    var offline = false;
    final admissions = <String>[];
    final client = MockClient((r) async {
      expect(offline, isFalse);
      if (r.method == 'POST') {
        if (r.url.query == 'check=1') return Response('', 204);
        admissions.add(r.url.path);
        return Response('', 503);
      }
      final id = r.url.pathSegments.last;
      if (id == plan.id) {
        return Response(jsonEncode({'manifest': selected}), 200);
      }
      return Response.bytes(files[id]!, 200);
    });
    NarrationStore restart() =>
        NarrationStore('https://test', client, () => offline,
            open: () async => cache);
    Future<int> play() async {
      final audio = CloudAudio('https://test', client, store: restart())
        ..beginPlayback();
      return (await audio.playFrom(plan, 0, () => true, prefetch: false))
          .pcm
          .bytes
          .first;
    }

    expect(await play(), 1);
    selected = gap;
    expect(await play(), 1);
    offline = true;
    expect(await play(), 1);
    expect(await restart().savedGroup('changed-edition', 0), isNull);
    offline = false;
    selected = manifest(replacement);
    expect(await play(), 2);
    selected = manifest(unsaved);
    cache.full = true;
    expect(await play(), 3);
    cache.full = false;
    selected = gap;
    expect(await play(), 2);
    expect(admissions, isEmpty);
    await cache.put('audio-$replacement', Uint8List(1));
    expect(await restart().savedGroup(plan.id, 0), isNull);
  });

  test('cache-only miss uses verified local groups before paid admission',
      () async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final cache = PackCache(dir);
    final plan = AudioPlan(
        [for (var i = 1; i <= 4; i++) Passage(Place('SN', i), 'dhamma ' * 40)]);
    final size = plan.groups.first.text.length;
    final header = utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
    Uint8List take(int sample) => Uint8List.fromList([
          ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
          ...header,
          ...List.filled(480 * size, sample)
        ]);
    final bytes = take(1), digest = sha256.convert(bytes).toString();
    await cache.put('audio-$digest', bytes);
    await cache.put(
        'audio-download-${plan.id}',
        utf8.encode(jsonEncode({
          'version': 2,
          'edition': plan.id,
          'entries': [
            [
              {'asset': digest}
            ],
            [],
            [],
            []
          ]
        })));
    await cache.put('audio-borrowed-${plan.id}-2', utf8.encode(digest));
    await cache.put('audio-played-${plan.id}-3', utf8.encode('a' * 64));
    await cache.put('audio-${'a' * 64}', take(3));
    final admissions = <String>[];
    var remote = false;
    final client = MockClient((r) async {
      if (r.method == 'GET') return Response('', 404);
      if (r.url.query == 'check=1') {
        return remote ? Response.bytes(take(5), 200) : Response('', 204);
      }
      admissions.add(r.url.pathSegments.last);
      return Response.bytes(take(4), 200);
    });
    final store = _TrackedStore(client, cache);
    addTearDown(() async {
      await Future.wait(store.writes);
    });
    await store.rememberPlayback(plan.id, 1, take(2));
    final audio = CloudAudio('https://test', client, store: store)
      ..beginPlayback();
    Future<int> play(int i) async =>
        (await audio.playFrom(plan, i * 2, () => true, prefetch: false))
            .pcm
            .bytes
            .first;
    expect(await play(0), 1);
    expect(await play(1), 2);
    expect(await play(2), 1);
    expect(admissions, isEmpty);
    expect(audio.cacheOnly, isFalse);
    expect(await play(3), 4);
    expect(admissions, ['3']);
    remote = true;
    audio.beginPlayback();
    expect(await play(0), 5);
    expect(admissions, ['3']);
  });

  for (final status in [404, 429, 500, 502, 503]) {
    test('HTTP $status preserves local audio beyond gaps without new paid work',
        () async {
      final dir = await Directory.systemTemp.createTemp();
      addTearDown(() => dir.delete(recursive: true));
      final cache = PackCache(dir);
      final plan = AudioPlan([
        for (var i = 1; i <= 4; i++) Passage(Place('SN', i), 'dhamma ' * 40)
      ]);
      final size = plan.groups.first.text.length;
      final header =
          utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
      Uint8List take(int sample) => Uint8List.fromList([
            ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
            ...header,
            ...List.filled(480 * size, sample)
          ]);
      final bytes = take(1), digest = sha256.convert(bytes).toString();
      await cache.put('audio-$digest', bytes);
      await cache.put(
          'audio-download-${plan.id}',
          utf8.encode(jsonEncode({
            'version': 2,
            'edition': plan.id,
            'entries': [
              [],
              [
                {'asset': digest}
              ],
              [
                {'asset': 'a' * 64}
              ],
              []
            ]
          })));
      await cache.put('audio-${'a' * 64}', take(3)); // Digest mismatch.
      var recovered = false;
      final calls = <String>[];
      final client = MockClient((r) async {
        if (r.method == 'GET') return Response('', 404);
        calls.add('${r.url.pathSegments.last}?${r.url.query}');
        if (recovered) return Response.bytes(take(4), 200);
        if (r.url.path.endsWith('/3')) return Response.bytes(take(5), 200);
        return Response('', status);
      });
      final store = _TrackedStore(client, cache);
      addTearDown(() async {
        await Future.wait(store.writes);
      });
      await store.rememberPlayback(plan.id, 2, take(2));
      final audio = CloudAudio('https://test', client, store: store)
        ..beginPlayback();
      Future<int> play(int index) async =>
          (await audio.playFrom(plan, index * 2, () => true, prefetch: false))
              .pcm
              .bytes
              .first;
      await expectLater(play(0), throwsA(isA<AudioGap>()));
      expect(audio.cacheOnly, isTrue);
      expect(await play(1), 1);
      expect(await play(2), 2);
      expect(await play(3), 5);
      expect(calls, ['0?check=1', '1?check=1', '2?check=1', '3?check=1']);
      recovered = true;
      audio.beginPlayback();
      expect(await play(1), 4);
      expect(audio.cacheOnly, isFalse);
    });
  }
  for (final stage in ['probe', 'admission', 'delay', 'transport']) {
    test('going offline at $stage stops demand until reconnect', () async {
      final dir = await Directory.systemTemp.createTemp();
      addTearDown(() => dir.delete(recursive: true));
      final cache = PackCache(dir);
      final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ me sutaṃ.')]);
      var offline = false, reconnected = false;
      final calls = <String>[];
      final client = MockClient((r) async {
        if (r.method == 'GET') {
          calls.add('lookup');
          return Response('', 404);
        }
        if (r.url.query == 'check=1') {
          calls.add('probe');
          if (reconnected) return Response('', 503);
          if (stage == 'probe' || stage == 'transport') offline = true;
          if (stage == 'transport') throw ClientException('disconnected');
          return Response('', 204);
        }
        if (r.url.path == '/v2/wait') {
          calls.add('poll');
          return Response('', 503);
        }
        calls.add('admission');
        if (stage == 'admission') offline = true;
        return Response(
            '{"state":"waiting","receipt":"shared","seconds":1}', 202);
      });
      final store = NarrationStore('https://test', client, () => offline,
          open: () async => cache);
      final audio = CloudAudio('https://test', client, store: store);
      audio.waiting.addListener(() {
        if (stage == 'delay' &&
            audio.waiting.value?.startsWith('In queue') == true) {
          offline = true;
        }
      });
      Future<void> play() async {
        audio.beginPlayback();
        await audio.playFrom(plan, 0, () => true, prefetch: false);
      }

      await expectLater(play(), throwsA(isA<OfflineAudioGap>()));
      expect(audio.generating.value, isFalse);
      expect(audio.waiting.value, isNull);
      expect(audio.cacheOnly, isTrue);
      expect(calls, [
        'lookup',
        'probe',
        if (stage == 'admission' || stage == 'delay') 'admission',
      ]);
      calls.clear();
      await expectLater(play(), throwsA(isA<OfflineAudioGap>()));
      expect(calls, isEmpty);
      offline = false;
      reconnected = true;
      await expectLater(play(), throwsA(isA<AudioGap>()));
      expect(calls, ['lookup', 'probe']);
    });
  }

  for (final failure in ['pointer', 'asset', 'cache probe', 'wait']) {
    test(
        'lost connection at $failure recovers saved takes and rechecks on demand',
        () async {
      final dir = await Directory.systemTemp.createTemp();
      addTearDown(() => dir.delete(recursive: true));
      final cache = PackCache(dir);
      final plan = AudioPlan([
        for (var i = 1; i <= 3; i++) Passage(Place('DN', i), 'dhamma ' * 40)
      ]);
      final size = plan.groups.first.text.length;
      final header =
          utf8.encode(jsonEncode(List.generate(size, (i) => i * .01)));
      final files = <String, List<int>>{};
      String put(List<int> bytes) {
        final id = sha256.convert(bytes).toString();
        files[id] = bytes;
        return id;
      }

      String take(int value) => put([
            ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
            ...header,
            ...List.filled(size * 480, value)
          ]);
      final original = take(1), replacement = take(2), end = take(3);
      String manifest(String? first) => put(utf8.encode(jsonEncode({
            'version': 2,
            'edition': plan.id,
            'entries': [
              [
                if (first != null) {'asset': first}
              ],
              [],
              [
                {'asset': end}
              ]
            ]
          })));
      var current = manifest(original);
      var clock = DateTime.utc(2026);
      var disconnected = false;
      final paths = <String>[];
      final client = MockClient((r) async {
        paths.add(r.url.path);
        final id = r.url.pathSegments.last;
        if (disconnected) {
          if (failure == 'pointer') throw ClientException('offline');
          if (failure == 'asset' && id == replacement) {
            throw TimeoutException('lost transfer');
          }
          if (r.url.path.startsWith('/v1/')) {
            if (failure == 'cache probe') throw ClientException('lost probe');
            if (r.url.query == 'check=1') return Response('', 204);
            return Response(
                '{"state":"waiting","receipt":"shared","seconds":1}', 202);
          }
          if (r.url.path == '/v2/wait') throw ClientException('lost poll');
        }
        if (id == plan.id) {
          return Response(jsonEncode({'manifest': current}), 200);
        }
        return Response.bytes(files[id]!, 200);
      });
      final store = NarrationStore('https://test', client, () => false,
          open: () async => cache, now: () => clock);
      expect(await store.download(plan.id), (2, 3));
      final audio = CloudAudio('https://test', client, store: store);
      Future<int> play(int pos) async =>
          (await audio.playFrom(plan, pos, () => true, prefetch: false))
              .pcm
              .bytes
              .first;
      current = manifest(failure == 'asset' ? replacement : null);
      disconnected = true;
      paths.clear();
      if (failure == 'wait') {
        // The downloaded group no longer needs admission. Lose the poll
        // on the missing middle group, then resume from local audio.
        await expectLater(play(2), throwsA(isA<OfflineAudioGap>()));
      }
      expect(await play(0), 1);
      expect(store.offline(), isTrue);
      expect(
          paths.last,
          switch (failure) {
            'pointer' => '/v2/documents/${plan.id}',
            'asset' => '/v2/assets/$replacement',
            'cache probe' => '/v1/${plan.id}/0',
            _ => '/v2/wait'
          });
      paths.clear();
      await expectLater(play(2), throwsA(isA<OfflineAudioGap>()));
      expect(await play(4), 3);
      expect(paths, isEmpty);
      current = manifest(replacement);
      disconnected = false;
      clock = clock.add(const Duration(seconds: 31));
      audio.beginPlayback();
      expect(await play(0), 2);
      expect(paths.first, '/v2/documents/${plan.id}');
      expect(paths.last, '/v2/assets/$replacement');
      expect(paths.where((path) => path.startsWith('/v1/')), isEmpty);
    });
  }
}
