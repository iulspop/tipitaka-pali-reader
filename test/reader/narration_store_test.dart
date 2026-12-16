import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/narration_store.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';

void main() {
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
    var clock = DateTime.utc(2026);
    var offline = false;
    final requests = <String>[];
    final client = MockClient((r) async {
      requests.add(r.method);
      final key = r.url.pathSegments.last;
      if (key == plan.id) {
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
      '/v2/reuse/book/1',
      '/v2/assets/$id'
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
}
