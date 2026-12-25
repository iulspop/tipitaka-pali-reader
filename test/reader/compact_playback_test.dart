import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/eleven.dart';
import 'package:tipitaka_pali/reader/narration_store.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';

class _Delayed extends BaseClient {
  final started = Completer<void>();
  final aborted = Completer<void>();
  int requests = 0;
  @override
  Future<StreamedResponse> send(BaseRequest request) async {
    requests++;
    expect(request, isA<AbortableRequest>());
    started.complete();
    await (request as AbortableRequest).abortTrigger!;
    aborted.complete();
    throw RequestAbortedException(request.url);
  }
}

class _Store extends NarrationStore {
  _Store(Client client, PackCache cache, this.hold)
      : super('https://test', client, () => false,
            compact: true, open: () async => cache);
  final int hold;
  final calls = <int>[];
  final downloads = <int>[];
  @override
  Future<(String, int)?> sentence(String plan, int group, int ordinal,
      {PlaybackFetch? playback}) async {
    calls.add(ordinal);
    return (ordinal.toString().padLeft(64, '0'), 24000);
  }

  @override
  Future<Uint8List> packet(String digest, int samples, Completer<void> abort,
      {PlaybackFetch? playback}) async {
    final pos = int.parse(digest);
    downloads.add(pos);
    if (pos == hold)
      return super.packet(digest, samples, abort, playback: playback);
    final packet = ByteData(972);
    packet.setUint32(0, samples, Endian.little);
    packet.setUint32(968, 0x4f676753);
    return packet.buffer.asUint8List();
  }
}

void main() {
  final plan = AudioPlan([
    for (var i = 0; i < 6; i++)
      Passage(Place('DN', i + 1), 'Evaṃ.', translation: 'Thus.')
  ]);
  late _Delayed client;
  late PackCache cache;
  setUp(() async {
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    cache = PackCache(dir);
    client = _Delayed();
  });
  CloudAudio engine(_Store store) => CloudAudio('https://test', client,
      store: store, decoder: (_) async => Float32List(24000));
  test('only the next three audible lines are fetched and reused', () async {
    final store = _Store(client, cache, 6);
    final audio = engine(store)..beginPlayback();
    final first =
        await audio.playFrom(plan, 0, () => true, audible: (p) => p.isEven);
    expect(first.bounds.keys, [0]);
    await client.started.future;
    expect(store.downloads, [0, 2, 4, 6]);
    expect(await audio.bufferedSentence(plan, 2), isNotNull);
    final pending = audio.bufferedSentence(plan, 6);
    audio.beginPlayback();
    await client.aborted.future;
    expect(await pending, isNull);
    await audio.playFrom(plan, 8, () => true, withinPlayback: (p) => p < 9);
    expect(store.downloads, [0, 2, 4, 6, 8]);
    expect(client.requests, 1);
  });
  test('device switch aborts the foreground packet without trying a master',
      () async {
    final audio = engine(_Store(client, cache, 0))..beginPlayback();
    final result = expectLater(
        audio.playFrom(plan, 0, () => true), throwsA(isA<ElevenError>()));
    await client.started.future;
    audio.useDevice();
    await result;
    await client.aborted.future;
    expect(client.requests, 1);
  });
  test('corrupt cached bytes do not bypass verification after a seek',
      () async {
    final digest = sha256.convert([1, 2, 3]).toString();
    await cache.put('audio-$digest', Uint8List.fromList([1, 2, 4]));
    final store = NarrationStore('https://test', client, () => false,
        compact: true, open: () async => cache);
    final abort = Completer<void>();
    final result = expectLater(store.packet(digest, 24000, abort),
        throwsA(isA<RequestAbortedException>()));
    await client.started.future;
    abort.complete();
    await result;
    await cache.put('audio-$digest', Uint8List.fromList([1, 2, 3]));
    expect(await store.packet(digest, 24000, Completer<void>()), [1, 2, 3]);
    expect(client.requests, 1);
  });
}
