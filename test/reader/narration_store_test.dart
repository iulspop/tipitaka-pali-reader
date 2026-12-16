import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/narration_store.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';

void main() {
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
}
