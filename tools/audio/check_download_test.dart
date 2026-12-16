import 'dart:convert';
// Opt-in production smoke test. Restrict outbound HTTP to read-only V2 paths.
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:tipitaka_pali/reader/narration_store.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';

const _host = 'tpr-audio.polyanova.workers.dev';

class _ReadOnly extends http.BaseClient {
  final _client = http.Client();
  bool offline = false;
  int calls = 0;
  String? interrupt;
  final paths = <String>[];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    calls++;
    if (offline ||
        request.method != 'GET' ||
        request.url.origin != 'https://$_host' ||
        !RegExp(r'^/v2/(documents|reuse|assets)/').hasMatch(request.url.path)) {
      throw StateError('Unexpected network request');
    }
    paths.add(request.url.path);
    if (request.url.path == interrupt) {
      throw http.ClientException('Simulated interruption');
    }
    request.followRedirects = false;
    return _client.send(request);
  }

  @override
  void close() => _client.close();
}

void main() {
  test('download a shared passage then reopen without HTTP', () async {
    const plan =
        'f22ba65387407af730182e3f4280476475d3a87cb5cf55907f70514f671f1648';
    const asset =
        'b6e4cf0438d97916fbb849b364cde87bf298a192a3bb8dc47a65177408c43626';
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final client = _ReadOnly();
    addTearDown(client.close);
    NarrationStore open() =>
        NarrationStore('https://$_host', client, () => client.offline,
            open: () async => PackCache(dir));
    final (saved, total) = await open().download(plan, groupCount: 23);
    expect(total, 23);
    expect(saved, greaterThan(0));
    final onlineCalls = client.calls;
    client.offline = true;
    final bytes = await open().group(plan, 21);
    expect(sha256.convert(bytes!).toString(), asset);
    expect(client.calls, onlineCalls);
  });

  test('interrupted mixed edition retains each verified borrowed passage',
      () async {
    const plan =
        '37aff7bb71a7f8d3d3e962576e1c59aab4f03ec04d671a944bad6128217ee30e';
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final client = _ReadOnly();
    addTearDown(client.close);
    NarrationStore open() =>
        NarrationStore('https://$_host', client, () => client.offline,
            open: () async => PackCache(dir));
    final page = jsonDecode(
        (await client.get(Uri.https(_host, '/v2/reuse/$plan/0'))).body);
    final ids = page['assets'] as List;
    expect(ids, hasLength(8));
    final a = ids[5] as String, b = ids[6] as String;
    client.interrupt = '/v2/assets/$b';
    await expectLater(open().download(plan, groupCount: 8),
        throwsA(isA<http.ClientException>()));
    expect(client.paths, contains('/v2/assets/$a'));
    final count = client.calls;
    client.offline = true;
    final restart = open();
    final saved = await restart.group(plan, 5);
    expect(saved, isNotNull);
    expect(sha256.convert(saved!).toString(), a);
    expect(await restart.group(plan, 6), isNull);
    expect(client.calls, count);
    client.offline = false;
    client.interrupt = null;
    final (done, total) = await open().download(plan, groupCount: 8);
    expect(done, greaterThanOrEqualTo(6));
    expect(total, 8);
    expect(client.paths.where((path) => path == '/v2/assets/$a'), hasLength(1));
    client.offline = true;
    final retry = open();
    final before = client.calls;
    for (int i = 5; i < 8; i++) {
      expect(sha256.convert((await retry.group(plan, i))!).toString(), ids[i]);
    }
    expect(client.calls, before);
  });
}
