import 'dart:async';
import 'dart:convert';
import 'dart:math' show Random, max;
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show debugPrint;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/eleven.dart';
import 'package:tipitaka_pali/reader/narration_store.dart';

void main() {
  test(
      "optional reports contain only bounded totals, skip offline and never retry",
      () async {
    final sent = <String>[];
    final client = MockClient((r) async {
      expect(r.url.path, '/v2/metrics');
      sent.add(r.body);
      return Response('', 503);
    });
    var offline = false, enabled = true;
    final audio = CloudAudio('https://audio.test', client,
        store: NarrationStore('https://audio.test', client, () => offline));
    final stats = PlaybackTotals(audio, () => enabled);
    stats.ready(cached: true, waitMs: 910);
    stats.completed(25000);
    stats.ready(cached: false, waitMs: 1500);
    stats.completed(35000);
    stats.flush();
    offline = true;
    stats.completed(60000);
    offline = false;
    enabled = false;
    stats.fallback();
    await Future<void>.delayed(Duration.zero);
    expect(sent, ['[60000,25000,1,910,1,1,1500,0]']);
  });
  AudioPlan twoGroups() => AudioPlan([
        Passage(const Place('DN', 1), 'dhamma ' * 40),
        Passage(const Place('DN', 2), 'bhikkhu ' * 40)
      ]);

  Response recording(String text, {int scale = 1}) {
    final header = utf8
        .encode(jsonEncode(List.generate(text.length, (i) => i * .01 * scale)));
    return Response.bytes([
      ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
      ...header,
      ...Uint8List(text.length * 480 * scale)
    ], 200);
  }

  for (final scenario in ['both', 'en', 'corrupt']) {
    test('compact preview retains timing and same receipt ($scenario)',
        () async {
      final both = scenario == 'both';
      final corrupt = scenario == 'corrupt';
      final opening = both ? 1 : 2;
      final plan = AudioPlan([
        for (var i = 0; i < (both ? 1 : 3); i++)
          Passage(Place('DN', i + 1), 'Evaṃ.', translation: 'Thus.')
      ]);
      final packet = ByteData(972)
        ..setUint32(0, 72000, Endian.little)
        ..setUint32(968, 0x4f676753);
      final bytes = packet.buffer.asUint8List();
      final digest = sha256.convert(bytes).toString();
      var admissions = 0, polls = 0;
      final finish = Completer<void>();
      final client = MockClient((r) async {
        if (r.url.path == '/v2/wait') {
          expect(r.body, 'shared');
          polls++;
          final q = r.url.queryParameters;
          if (polls == 3) {
            expect(q['opus'], isNull);
            expect(q['after'], '0');
            return recording(plan.groups.first.text, scale: 10);
          }
          expect(q['opus'], both ? 'both' : 'en');
          expect(q['cursor'], polls == 1 ? '0' : '$opening');
          if (polls == 2) await finish.future;
          final count = polls == 1 ? opening : 1;
          final header = utf8.encode(jsonEncode({
            'previous': polls == 1 ? [] : List.filled(opening, digest),
            'packets': List.filled(
                count, [polls == 2 && corrupt ? 'bad' : digest, bytes.length]),
            'after': 0,
            'done': polls == 2,
          }));
          return Response.bytes(
              [
                ...(ByteData(4)..setUint32(0, header.length))
                    .buffer
                    .asUint8List(),
                ...header,
                for (var i = 0; i < count; i++) ...bytes
              ],
              200,
              headers: {'content-type': 'application/x-tpr-opus'});
        }
        if (!r.url.path.startsWith('/v1/')) return Response('', 404);
        if (r.url.queryParameters.containsKey('check')) {
          return Response('', 204);
        }
        admissions++;
        return Response(
            '{"receipt":"shared","part":"0-${plan.groups.single.text.length}","state":"running"}', 202);
      });
      final audio = CloudAudio('https://audio.test', client,
          store: NarrationStore('https://audio.test', client, () => false,
              compact: true),
          decoder: (_) async => Float32List(72000))
        ..beginPlayback();
      Future<GeorgeRecording> play(int p) =>
          audio.playFrom(plan, p, () => true, audible: (p) => both || p.isOdd);
      // A three-second opening line should start while the translation is pending.
      final start = both ? 0 : 1;
      final end = both ? 1 : 5;
      final first = await play(start).timeout(const Duration(seconds: 3));
      expect(first.bounds.keys, both ? [0] : [1, 3]);
      expect(first.bounds[start], (0, 72000));
      if (!both) expect(first.bounds[3], (72000, 144000));
      finish.complete();
      final last = await play(end);
      if (!corrupt) {
        expect(last.sentence(start), same(first.sentence(start)));
        expect(last.bounds[end], (opening * 72000, (opening + 1) * 72000));
      }
      expect(last.bounds.containsKey(end), isTrue);
      expect(admissions, 1);
      expect(polls, corrupt ? 3 : 2);
    });
  }

  for (final status in [200, 204, 404, 429, 503]) {
    test('adjacent preview reuses only its own run and recovers on $status',
        () async {
      final plan = AudioPlan([
        for (var i = 1; i <= 3; i++) Passage(Place('DN', i), 'dhamma ' * 40)
      ]);
      final probes = <int>[];
      final parts = <String?>[];
      var admissions = 0;
      final client = MockClient((r) async {
        if (r.url.path == '/v2/wait') {
          expect(r.body, 'shared');
          parts.add(r.url.queryParameters['part']);
          if (parts.length == 2 && status != 200) return Response('', status);
          return recording(plan.groups[parts.length - 1].text);
        }
        final i = int.parse(r.url.pathSegments.last);
        if (r.url.query == 'check=1') {
          probes.add(i);
          if (i > 0) return recording(plan.groups[i].text);
          return Response('', 204);
        }
        admissions++;
        return Response(
            '{"state":"running","receipt":"shared","part":"0-280","previewThrough":1}',
            202);
      });
      final audio = CloudAudio('https://audio.test', client);
      for (final pos in [0, 2, 4]) {
        await audio.playFrom(plan, pos, () => true, prefetch: false);
      }
      expect(parts, ['0-280', '282-280']);
      expect(probes, status == 200 ? [0, 2] : [0, 1, 2]);
      expect(admissions, 1);
    });
  }

  test('a running receipt can play its passage before publication', () async {
    final plan = twoGroups();
    var polls = 0, admissions = 0;
    final client = MockClient((r) async {
      if (r.url.path == '/v2/wait') {
        expect(r.body, 'shared');
        expect(r.url.queryParameters['part'], '0-280');
        if (++polls == 2) return recording(plan.groups.first.text);
        return Response('{"state":"running","receipt":"shared"}', 202);
      }
      if (r.url.query == 'check=1') return Response('', 204);
      admissions++;
      return Response(
          '{"state":"running","receipt":"shared","part":"0-280"}', 202);
    });
    final audio = CloudAudio('https://audio.test', client);
    final result = await audio.playFrom(plan, 0, () => true, prefetch: false);
    expect(result.batch.text, plan.groups.first.text);
    expect(audio.generating.value, isFalse);
    expect(admissions, 1);
    expect(polls, 2);
  });

  test(
      'play a complete sentence while its bilingual group is still being generated',
      () async {
    final plan = AudioPlan([
      Passage(const Place('DN', 1), 'dhamma ' * 10,
          translation: 'teaching ' * 10),
      Passage(const Place('DN', 2), 'sati ' * 10,
          translation: 'mindfulness ' * 5),
    ]);
    final full = plan.groups.single.text;
    final prefix = recording(full.substring(0, 130), scale: 4);
    final complete = Completer<Response>();
    final polled = Completer<void>();
    var enters = 0;
    final client = MockClient((r) async {
      if (r.url.path == '/v2/wait') {
        if (r.url.queryParameters['after'] == '0') {
          return Response.bytes(prefix.bodyBytes, 200,
              headers: {'content-type': 'application/x-tpr-prefix'});
        }
        expect(
            r.url.queryParameters['after'], prefix.bodyBytes.length.toString());
        polled.complete();
        return complete.future;
      }
      if (r.url.query == 'check=1') return Response('', 204);
      enters++;
      return Response(
          '{"state":"running","receipt":"shared","part":"0-${full.length}"}',
          202);
    });
    final audio = CloudAudio('https://audio.test', client);
    final first = await audio.playFrom(plan, 0, () => true);
    await polled.future;
    expect(first.bounds.keys, [0]);
    final queued = await audio.bufferedSentence(plan, 0);
    final english = audio.bufferedSentence(plan, 1);
    expect(queued, isNotNull);
    complete.complete(recording(full, scale: 4));
    final second = await audio.playFrom(plan, 1, () => true);
    expect(second.bounds.keys, [0, 1, 2, 3]);
    expect(second.bounds[0], first.bounds[0]);
    expect(identical(queued, second.sentence(0)), isTrue);
    expect(identical(await english, second.sentence(1)), isTrue);
    expect(enters, 1);
  });

  for (final corrupt in [false, true]) {
    test('resume two previews on the same receipt, wrong prefix = $corrupt',
        () async {
      final plan = AudioPlan([
        Passage(const Place('DN', 1), 'dhamma ' * 10,
            translation: 'teaching ' * 10),
        Passage(const Place('DN', 2), 'sati ' * 10,
            translation: 'mindfulness ' * 5)
      ]);
      final text = plan.groups.single.text;
      final first = recording(text.substring(0, 120), scale: 4).bodyBytes;
      final second = recording(text.substring(0, 190), scale: 4).bodyBytes;
      final full = recording(text, scale: 4).bodyBytes;
      int end(Uint8List data) => 4 + ByteData.sublistView(data).getUint32(0);
      int length(Uint8List data) => data.length - end(data);
      if (corrupt) first[end(first) + 2] = 3;
      var polls = 0, admissions = 0;
      final client = MockClient((r) async {
        if (r.url.path != '/v2/wait') {
          if (r.url.query == 'check=1') return Response('', 204);
          admissions++;
          return Response(
              '{"state":"running","receipt":"shared","part":"0-${text.length}"}',
              202);
        }
        expect(r.body, 'shared');
        polls++;
        if (polls == 1) {
          return Response.bytes(first, 200,
              headers: {'content-type': 'application/x-tpr-prefix'});
        }
        final previous = polls == 2 ? first : second;
        final next = polls == 2 ? second : full;
        final q = r.url.queryParameters;
        if (corrupt && polls == 3) {
          expect(q.containsKey('pcm'), isFalse);
          expect(q['after'], first.length.toString());
          return Response.bytes(full, 200);
        }
        expect(q['pcm'], length(previous).toString());
        expect(q['after'], previous.length.toString());
        return Response.bytes(
            [
              ...sha256.convert(next).bytes,
              ...next.sublist(0, end(next)),
              ...next.sublist(end(next) + length(previous))
            ],
            200,
            headers: {
              'content-type': polls == 2
                  ? 'application/x-tpr-prefix-delta'
                  : 'application/x-tpr-group-delta'
            });
      });
      final audio = CloudAudio('https://audio.test', client);
      final result = await audio.playFrom(plan, 3, () => true);
      expect(result.pcm.bytes, full.sublist(end(full)));
      expect(polls, 3);
      expect(admissions, 1);
    });
  }

  test('muted translation cannot satisfy opening buffer', () async {
    final plan = AudioPlan([
      Passage(const Place('DN', 1), 'title', translation: 'teaching ' * 10),
      Passage(const Place('DN', 2), 'sati ' * 20)
    ]);
    final full = plan.groups.single.text;
    final partial = recording(full.substring(0, 130), scale: 4);
    final complete = Completer<Response>();
    final polling = Completer<void>();
    final client = MockClient((r) async {
      if (r.url.path == '/v2/wait') {
        if (r.url.queryParameters['after'] == '0') {
          return Response.bytes(partial.bodyBytes, 200,
              headers: {'content-type': 'application/x-tpr-prefix'});
        }
        polling.complete();
        return complete.future;
      }
      if (r.url.query == 'check=1') return Response('', 204);
      return Response(
          '{"state":"running","receipt":"shared","part":"0-${full.length}"}',
          202);
    });
    final audio = CloudAudio('https://audio.test', client);
    final ready = audio.playFrom(plan, 0, () => true, audible: (i) => i.isEven);
    await polling.future;
    await Future<void>.delayed(Duration.zero);
    expect(audio.generating.value, isTrue);
    complete.complete(recording(full, scale: 4));
    expect((await ready).bounds.keys, [0, 1, 2]);
  });

  for (final warm in [true, false]) {
    test('first listen preserves prefetch cache status, warm=$warm', () async {
      final plan = twoGroups();
      final reports = <List>[];
      var paid = 0;
      final client = MockClient((r) async {
        if (r.url.path == '/v2/metrics') {
          reports.add(jsonDecode(r.body));
          return Response('', 204);
        }
        if (r.method == 'GET') return Response('', 404);
        final i = int.parse(r.url.pathSegments.last);
        if (i == 1 && !warm) {
          if (r.url.query == 'check=1') return Response('', 204);
          paid++;
        }
        return recording(plan.groups[i].text);
      });
      const endpoint = 'https://audio.test';
      final store = NarrationStore(endpoint, client, () => false,
          open: () async => throw StateError('no disk'));
      final audio = CloudAudio(endpoint, client, store: store);
      final stats = PlaybackTotals(audio, () => true);
      await audio.playFrom(plan, 0, () => true, totals: stats);
      stats.completed(7000);
      // Finish the prefetch before playback reaches the second passage.
      expect(await audio.bufferedSentence(plan, 2), isNotNull);
      await audio.playFrom(plan, 2, () => true, totals: stats);
      stats.completed(11000);
      stats.replay();
      stats.completed(1000);
      await audio.playFrom(plan, 2, () => true, totals: stats);
      stats.completed(2000);
      stats.flush();
      await Future<void>.delayed(Duration.zero);
      expect(paid, warm ? 0 : 1);
      expect(reports.single.take(2), [21000, warm ? 21000 : 10000]);
    });
  }

  testWidgets(
      'shared completions refresh one edition and use only published GETs',
      (tester) async {
    final plan = twoGroups();
    final assets = <String, Uint8List>{};
    String asset(Uint8List bytes) {
      final id = sha256.convert(bytes).toString();
      assets[id] = bytes;
      return id;
    }

    final entries = [
      for (final group in plan.groups)
        [
          {'asset': asset(recording(group.text).bodyBytes)}
        ]
    ];
    final manifest = asset(utf8.encode(jsonEncode({
      'version': 2,
      'edition': plan.id,
      'entries': entries,
    })));
    var lookups = 0, admissions = 0, polls = 0;
    final reads = <String>[];
    final gate = Completer<void>();
    final client = MockClient((r) async {
      if (r.url.path.startsWith('/v2/documents/')) {
        lookups++;
        if (lookups == 1) return Response('', 404);
        await gate.future;
        return Response(jsonEncode({'manifest': manifest}), 200);
      }
      if (r.url.path.startsWith('/v2/assets/')) {
        final id = r.url.pathSegments.last;
        reads.add(r.method + id);
        return Response.bytes(assets[id]!, 200);
      }
      if (r.url.path == '/v2/wait') {
        polls++;
        return Response('', 204);
      }
      if (r.url.query == 'check=1') return Response('', 204);
      admissions++;
      return Response(
          '{"state":"running","receipt":"ticket${r.url.pathSegments.last}"}',
          202);
    });
    const endpoint = 'https://audio.test';
    final store = NarrationStore(endpoint, client, () => false,
        open: () async => throw StateError('no disk'));
    final players =
        List.generate(2, (_) => CloudAudio(endpoint, client, store: store));
    final ready = Future.wait([
      for (var i = 0; i < 2; i++)
        players[i].playFrom(plan, 2 * i, () => true, prefetch: false)
    ]);
    await tester.pump();
    expect(players.every((p) => p.generating.value), isTrue);
    await tester.pump(const Duration(seconds: 1));
    expect(players.every((p) => !p.generating.value), isTrue);
    gate.complete();
    await tester.pump();
    expect(lookups, 2);
    expect(admissions, 2);
    expect(polls, 2);
    expect(reads, unorderedEquals(assets.keys.map((id) => "GET$id")));
    expect((await ready).length, 2);
  });

  for (final pali in [true, false]) {
    test('buffer skips muted groups to reach the next audible line, pali=$pali',
        () async {
      final plan = AudioPlan([
        for (var i = 0; i < 7; i++)
          Passage(
              Place('DN', i + 1), (i % 5 == 0) == pali ? 'dhamma ' * 40 : '',
              translation: (i % 5 == 0) == pali ? '' : 'teaching ' * 32),
      ]);
      expect(plan.groups, hasLength(7));
      final requests = <String>[];
      final gate = Completer<void>();
      final audio = CloudAudio('https://test', MockClient((r) async {
        final i = int.parse(r.url.pathSegments.last);
        requests.add('$i:${r.url.query}');
        if (i != 0 && r.url.query == 'check=1') return Response('', 204);
        if (i != 0) await gate.future;
        return recording(plan.groups[i].text);
      }));
      await audio.playFrom(plan, pali ? 0 : 1, () => true,
          audible: (pos) => pos.isEven == pali);
      final next = audio.bufferedSentence(plan, pali ? 10 : 11);
      await Future<void>.delayed(Duration.zero);
      gate.complete();
      expect(await next, isNotNull);
      expect(requests, ['0:check=1', '5:check=1', '5:intent=prefetch']);
    });
  }

  for (final changeDuringProbe in [false, true]) {
    test(
        'section repeat blocks later demand, switch during probe=$changeDuringProbe',
        () async {
      final plan = twoGroups();
      var repeat = !changeDuringProbe;
      final probe = Completer<void>();
      final requests = <String>[];
      final audio = CloudAudio('https://test', MockClient((r) async {
        requests.add(r.url.query);
        if (r.url.path.endsWith('/0')) return recording(plan.groups.first.text);
        await probe.future;
        return Response('', 204);
      }));
      await audio.playFrom(plan, 0, () => true,
          withinPlayback: (pos) => !repeat || pos < 2);
      final next = audio.bufferedSentence(plan, 2);
      await Future<void>.delayed(Duration.zero);
      repeat = true;
      probe.complete();
      expect(await next, isNull);
      expect(requests, ['check=1', if (changeDuringProbe) 'check=1']);
    });
  }
  for (final paliOnly in [true, false]) {
    testWidgets(
        'imminent preview counts only audible speech, paliOnly=$paliOnly',
        (tester) async {
      final plan = AudioPlan([
        Passage(const Place('DN', 1), 'dhamma ' * 50),
        Passage(const Place('DN', 2), 'sati ' * 4,
            translation: 'mindfulness ' * 8),
        Passage(const Place('DN', 3), 'sati ' * 8),
      ]);
      expect(plan.groups, hasLength(2));
      final full = plan.groups.last.text;
      final preview = recording(full.substring(0, full.length - 10), scale: 4);
      final finish = Completer<Response>();
      final requests = <String>[];
      var polls = 0;
      final audio = CloudAudio('https://test', MockClient((r) async {
        if (r.url.path.endsWith('/0')) return recording(plan.groups.first.text);
        if (r.url.query == 'check=1') return Response('', 204);
        if (r.url.path == '/v2/wait') {
          polls++;
          final params = r.url.queryParameters;
          requests.add("${r.body} ${params['intent']} ${params['after']}");
          if (polls == 1) {
            return Response.bytes(preview.bodyBytes, 200,
                headers: {'content-type': 'application/x-tpr-prefix'});
          }
          return finish.future;
        }
        requests.add(r.url.query);
        return Response(
            '{"state":"waiting","seconds":40,"receipt":"shared","part":"0-${full.length}"}',
            202);
      }));
      final start = audio.playFrom(plan, 0, () => true);
      await tester.pump();
      await start;
      var scheduled = false;
      final next = audio
          .bufferedSentence(plan, 2,
              imminent: true, audible: (p) => !paliOnly || p.isEven)
          .then((value) {
        scheduled = value != null;
        return value;
      });
      await tester.pump();
      expect(polls, 2);
      expect(scheduled, !paliOnly);
      finish.complete(recording(full, scale: 4));
      await tester.pump();
      final ready = await audio.playFrom(plan, 2, () => true);
      expect(await next, same(ready.sentence(2)));
      expect(requests, [
        'intent=prefetch',
        'shared stall 0',
        'shared stall ${preview.bodyBytes.length}'
      ]);
    });
  }
  testWidgets('last playing line expedites only the existing next receipt',
      (tester) async {
    final plan = twoGroups();
    final requests = <String>[];
    final audio = CloudAudio('https://test', MockClient((r) async {
      if (r.url.path.endsWith('/0')) return recording(plan.groups.first.text);
      requests.add('${r.url.query} ${r.body}');
      if (r.url.query == 'check=1') return Response('', 204);
      if (r.url.path.endsWith('/wait')) return recording(plan.groups.last.text);
      return Response(
          '{"state":"waiting","seconds":40,"receipt":"shared"}', 202);
    }));
    final start = audio.playFrom(plan, 0, () => true);
    await tester.pump();
    await start;
    expect(requests, ['check=1 ', 'intent=prefetch ']);
    final next = audio.bufferedSentence(plan, 2, imminent: true);
    await tester.pump();
    expect(requests, ['check=1 ', 'intent=prefetch ', 'intent=stall shared']);
    expect(await next, isNotNull);
  });
  for (final delayed in [false, true]) {
    testWidgets(
        'foreground promotes existing receipt immediately, delayed=$delayed',
        (tester) async {
      final plan = twoGroups();
      final gate = Completer<void>();
      final requests = <String>[];
      final audio = CloudAudio('https://test', MockClient((r) async {
        if (r.url.path.endsWith('/0')) {
          return recording(plan.groups.first.text);
        }
        requests.add('${r.url.query} ${r.body}');
        if (r.url.query == 'check=1') return Response('', 204);
        if (delayed) await gate.future;
        return Response(
            '{"state":"waiting","seconds":40,"receipt":"shared"}', 202);
      }));
      final start = audio.playFrom(plan, 0, () => true);
      await tester.pump();
      await start;
      expect(requests, ['check=1 ', 'intent=prefetch ']);
      final stalled = audio.playFrom(plan, 2, () => true);
      gate.complete();
      await tester.pump();
      expect(requests, ['check=1 ', 'intent=prefetch ', 'intent=stall shared']);
      await tester.pump(const Duration(seconds: 7));
      expect(requests, hasLength(3));
      final stopped = expectLater(stalled, throwsA(isA<ElevenError>()));
      audio.useDevice();
      await tester.pump();
      await stopped;
      await tester.pump(const Duration(seconds: 10));
      expect(requests, hasLength(3));
    });
  }
  for (final cancel in [false, true]) {
    test('join an existing late prefetch without new demand, cancel=$cancel',
        () async {
      final plan = twoGroups();
      expect(plan.groups, hasLength(2));
      final gate = Completer<void>();
      final calls = <int>[];
      var current = true;
      final audio = CloudAudio('https://test', MockClient((r) async {
        final index = int.parse(r.url.pathSegments.last);
        calls.add(index);
        if (index == 1) await gate.future;
        return recording(plan.groups[index].text);
      }));
      await audio.playFrom(plan, 0, () => current);
      final next = audio.bufferedSentence(plan, 2);
      await Future<void>.delayed(Duration.zero);
      expect(calls, [0, 1]);
      current = !cancel;
      gate.complete();
      final queued = await next;
      if (cancel) {
        expect(queued, isNull);
      } else {
        final foreground = await audio.playFrom(plan, 2, () => current);
        expect(queued, same(foreground.sentence(2)));
      }
      expect(calls, [0, 1]);
    });
  }
  final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ me sutaṃ.')]);
  for (final failure in [
    'timeout',
    'disconnect',
    'gateway',
    'twice',
    'skip',
    'seek'
  ]) {
    testWidgets('status recovery preserves the original receipt, $failure',
        (tester) async {
      var polls = 0, admissions = 0, current = true;
      final receipts = <(String, String?)>{};
      final audio = CloudAudio('https://test', MockClient((request) async {
        if (request.url.query == 'check=1') return Response('', 204);
        if (request.url.path != '/v2/wait') {
          admissions++;
          return Response(
              '{"state":"running","receipt":"live","part":"0-14"}', 202);
        }
        polls++;
        receipts.add((request.body, request.url.queryParameters['part']));
        if (polls == 1) {
          if (failure == 'timeout') return Completer<Response>().future;
          if (failure == 'gateway') return Response('', 502);
          throw ClientException('offline');
        }
        if (failure == 'twice') throw ClientException('offline');
        return recording(plan.groups.single.text);
      }), jitter: (_) => 0);
      final playback = audio.playFrom(plan, 0, () => current);
      final fails = ['twice', 'skip', 'seek'].contains(failure);
      final done = expectLater(
          playback, fails ? throwsA(isA<ElevenError>()) : completes);
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      if (failure == 'timeout') await tester.pump(const Duration(seconds: 12));
      expect(polls, 1);
      if (failure == 'skip') audio.useDevice();
      if (failure == 'seek') current = false;
      await tester.pump(const Duration(milliseconds: 299));
      expect(polls, 1);
      await tester.pump(const Duration(milliseconds: 401));
      await done;
      await tester.pump(const Duration(seconds: 60));
      expect(receipts, {('live', '0-14')});
      expect(polls, failure == 'skip' || failure == 'seek' ? 1 : 2);
      expect(admissions, 1);
    });
  }

  test('a lost admission never gets replayed', () async {
    var attempts = 0;
    final audio = CloudAudio('https://test', MockClient((r) async {
      if (r.url.query == 'check=1') return Response('', 204);
      attempts++;
      throw ClientException('lost response');
    }));
    await expectLater(
        audio.playFrom(plan, 0, () => true), throwsA(isA<ElevenError>()));
    expect(attempts, 1);
  });

  testWidgets(
      '1000 synchronized unknown waits spread polls and release on fallback',
      (tester) async {
    final clock = tester.binding.clock.stopwatch()..start();
    final random = Random(42);
    final bins = <int, int>{};
    final listeners = <CloudAudio>[];
    var polls = 0, admissions = 0;
    for (var i = 0; i < 1000; i++) {
      final audio = CloudAudio('https://test', MockClient((r) async {
        if (r.url.query == 'check=1') return Response('', 204);
        if (r.url.path == '/v2/wait') {
          polls++;
          bins.update(clock.elapsedMilliseconds ~/ 100, (value) => value + 1,
              ifAbsent: () => 1);
        } else {
          admissions++;
        }
        return Response('{"state":"waiting","receipt":"shared"}', 202);
      }), stopwatch: tester.binding.clock.stopwatch, jitter: random.nextInt);
      listeners.add(audio);
    }
    final results = listeners
        .map((audio) => expectLater(
            audio.playFrom(plan, 0, () => true), throwsA(isA<ElevenError>())))
        .toList();
    await tester.pump();
    await tester.pump(const Duration(minutes: 1));
    final peak = bins.values.reduce(max);
    debugPrint(
        '1000 listeners, 60s: $admissions admissions, $polls polls, peak $peak per 100ms');
    expect(admissions, 1000);
    expect(polls, inInclusiveRange(8000, 10000));
    expect(peak, lessThan(160));
    for (final audio in listeners) {
      audio.useDevice();
    }
    await tester.pump();
    await Future.wait(results);
    final atStop = polls;
    await tester.pump(const Duration(seconds: 30));
    expect(polls, atStop);
  });

  for (final state in ['running', 'waiting', 'offered']) {
    testWidgets('1000 simultaneous $state listeners stagger the first poll',
        (tester) async {
      final clock = tester.binding.clock.stopwatch()..start();
      final random = Random(43);
      final bins = <int, int>{};
      final admissions = <int, int>{};
      final receipts = <String>{};
      final clients = <CloudAudio>[];
      final results = <Future<void>>[];
      for (var i = 0; i < 1000; i++) {
        final id = i;
        final audio = CloudAudio('https://test', MockClient((r) async {
          if (r.url.query == 'check=1') return Response('', 204);
          if (r.url.path == '/v2/wait') {
            receipts.add(r.body);
            bins.update(clock.elapsedMilliseconds ~/ 100, (n) => n + 1,
                ifAbsent: () => 1);
            return Response('{"state":"running","receipt":"shared"}', 202);
          }
          admissions.update(id, (n) => n + 1, ifAbsent: () => 1);
          return Response(
              jsonEncode({
                'state': state,
                'receipt': 'shared',
                if (state == 'waiting') 'seconds': 8
              }),
              202);
        }), stopwatch: tester.binding.clock.stopwatch, jitter: random.nextInt);
        clients.add(audio);
        results.add(expectLater(
            audio.playFrom(plan, 0, () => true), throwsA(isA<ElevenError>())));
      }
      await tester.pump();
      await tester.pump(const Duration(seconds: 6));
      for (final client in clients) {
        client.useDevice();
      }
      await tester.pump();
      await Future.wait(results);
      expect(receipts, {'shared'});
      final peak = bins.values.reduce(max);
      final total = bins.values.reduce((a, b) => a + b);
      debugPrint('$state peak $peak per 100ms, $total polls in 6s');
      expect(admissions.length, 1000);
      expect(admissions.values, everyElement(1));
      expect(total, {'waiting': 5000, 'offered': 4000, 'running': 6000}[state]);
      expect(peak, lessThan(260));
    });
  }

  testWidgets('unknown estimates back off until a job starts', (tester) async {
    var polls = 0;
    final audio = CloudAudio('https://test', MockClient((r) async {
      if (r.url.query == 'check=1') return Response('', 204);
      if (r.url.path == '/v2/wait') polls++;
      if (polls == 4) return recording(plan.groups.single.text);
      final state = polls == 3 ? 'running' : 'waiting';
      return Response('{"state":"$state","receipt":"same"}', 202);
    }), jitter: (_) => 0);
    final playing = audio.playFrom(plan, 0, () => true);
    await tester.pump();
    for (final (before, after) in [(2, 1), (4, 1), (7, 1), (0, 1)].indexed) {
      final (lower, upper) = after;
      await tester.pump(Duration(seconds: lower));
      expect(polls, before);
      await tester.pump(Duration(seconds: upper));
      expect(polls, before + 1);
    }
    await playing;
  });

  testWidgets(
      'waiting has a separate estimate and device fallback stops polling immediately',
      (tester) async {
    var requests = 0;
    final audio = CloudAudio('https://test', MockClient((r) async {
      requests++;
      if (r.url.query == 'check=1') return Response('', 204);
      return Response('{"state":"waiting","seconds":20}', 202);
    }));
    final result = audio.playFrom(plan, 0, () => true);
    await tester.pump();
    expect(audio.waiting.value, contains('20s'));
    final fallback = expectLater(result, throwsA(isA<ElevenError>()));
    audio.useDevice();
    await tester.pump();
    await fallback;
    expect(audio.waiting.value, isNull);
    await tester.pump(const Duration(seconds: 10));
    expect(requests, 2);
  });
  testWidgets(
      'a paused receipt exits to device fallback without another admission',
      (tester) async {
    final paths = <String>[];
    final audio = CloudAudio('https://test', MockClient((r) async {
      paths.add(r.url.path);
      if (r.url.query == 'check=1') return Response('', 204);
      if (r.url.path == '/v2/wait') return Response('{"state":"paused"}', 503);
      return Response(
          '{"state":"waiting","receipt":"shared","seconds":1}', 202);
    }));
    final playback = audio.playFrom(plan, 0, () => true);
    final fallback = expectLater(playback, throwsA(isA<ElevenError>()));
    await tester.pump();
    expect(audio.waiting.value, isNotNull);
    await tester.pump(const Duration(seconds: 1));
    await fallback;
    expect(audio.waiting.value, isNull);
    expect(audio.generating.value, isFalse);
    await tester.pump(const Duration(minutes: 6));
    expect(paths, ['/v1/${plan.id}/0', '/v1/${plan.id}/0', '/v2/wait']);
  });
  for (final poll in [false, true]) {
    testWidgets('credit exhaustion during ${poll ? "poll" : "admission"} is explicit',
        (tester) async {
      final audio = CloudAudio('https://test', MockClient((r) async {
        if (r.url.query == 'check=1') return Response('', 204);
        if (poll && r.url.path != '/v2/wait') {
          return Response('{"state":"waiting","receipt":"shared","seconds":1}', 202);
        }
        return Response('{"state":"paused","reason":"credits"}', 503);
      }));
      final fallback = expectLater(audio.playFrom(plan, 0, () => true),
          throwsA(isA<CreditAudioGap>()));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      await fallback;
      expect(audio.cacheOnly, isTrue);
      audio.beginPlayback();
      expect(audio.cacheOnly, isFalse);
      await tester.pump(const Duration(minutes: 6));
    });
  }
  test(
      'an ambiguous admission never resubmits and a later cache hit still plays',
      () async {
    final plan = twoGroups();
    var admissions = 0, probes = 0;
    final audio = CloudAudio('https://test', MockClient((request) async {
      if (request.url.query == 'check=1') {
        probes++;
        if (probes == 3) return recording(plan.groups.last.text);
        return Response('', 204);
      }
      admissions++;
      return Response('', 502);
    }));
    for (final pos in [0, 2]) {
      await expectLater(audio.playFrom(plan, pos, () => true, prefetch: false),
          throwsA(isA<AudioGap>()));
      expect(audio.cacheOnly, isTrue);
    }
    final ready = await audio.playFrom(plan, 2, () => true, prefetch: false);
    expect(ready.batch, same(plan.groups.last));
    expect(admissions, 1);
    expect(probes, 3);
  });

  for (final state in ['publishing', 'uncertain', 'paused', 'malformed']) {
    test('503 $state scopes fallback without retrying the held group',
        () async {
      final plan = twoGroups();
      final limited = state == 'publishing' || state == 'uncertain';
      final admissions = <int>[];
      final audio = CloudAudio('https://test', MockClient((r) async {
        final group = int.parse(r.url.pathSegments.last);
        if (r.url.query == 'check=1') return Response('', 204);
        admissions.add(group);
        if (group == 1) return recording(plan.groups[group].text);
        return Response(
            state == 'malformed' ? '<html>' : jsonEncode({'state': state}),
            503);
      }));
      await expectLater(audio.playFrom(plan, 0, () => true, prefetch: false),
          throwsA(limited ? isA<PassageAudioGap>() : isA<AudioGap>()));
      expect(audio.cacheOnly, !limited);
      expect(audio.generating.value, isFalse);
      expect(audio.waiting.value, isNull);
      final next = audio.playFrom(plan, 2, () => true, prefetch: false);
      if (limited) {
        expect((await next).batch, same(plan.groups.last));
        expect(admissions, [0, 1]);
      } else {
        await expectLater(next, throwsA(isA<AudioGap>()));
        expect(admissions, [0]);
      }
    });
  }
  for (final status in [429, 503]) {
    test(
        'a $status hold permits later cache hits and suppresses new admissions until restart',
        () async {
      final plan = twoGroups();
      final calls = <String>[];
      final audio = CloudAudio('https://test', MockClient((r) async {
        final id = int.parse(r.url.pathSegments.last);
        calls.add('$id?${r.url.query}');
        if (id == 1) return recording(plan.groups[id].text);
        if (r.url.query == 'check=1') return Response('', 204);
        return Response('', status);
      }));
      Future<void> miss() => expectLater(
          audio.playFrom(plan, 0, () => true, prefetch: false),
          throwsA(isA<AudioGap>()));
      audio.beginPlayback();
      await miss();
      await miss();
      final saved = await audio.playFrom(plan, 2, () => true, prefetch: false);
      expect(saved.batch, same(plan.groups.last));
      expect(calls, ['0?check=1', '0?', '0?check=1', '1?check=1']);
      audio.beginPlayback();
      await miss();
      expect(calls.skip(4), ['0?check=1', '0?']);
    });
  }
  for (final outcome in ['ready', 'expired', 'skip', 'seek']) {
    testWidgets('long foreground wait keeps one receipt and handles $outcome',
        (tester) async {
      var attempts = 0, checks = 0, polls = 0;
      final receipts = <String>{};
      var current = true;
      final audio = CloudAudio('https://test', MockClient((request) async {
        if (request.url.path == '/v2/wait') {
          receipts.add(request.body);
          polls++;
          if (polls == 77) return Response('', 204);
          if (polls == 76) {
            return Response('{"state":"running","receipt":"shared"}', 202);
          }
        } else if (request.url.query == 'check=1') {
          checks++;
          if (checks > 1 && outcome == 'ready') {
            return recording(plan.groups.single.text);
          }
          return Response('', 204);
        } else {
          attempts++;
        }
        return Response(
            '{"state":"waiting","seconds":720,"receipt":"shared"}', 202);
      }), stopwatch: tester.binding.clock.stopwatch, jitter: (_) => 0);
      final playback = audio.playFrom(plan, 0, () => current);
      final done = outcome == 'ready'
          ? expectLater(playback, completes)
          : expectLater(
              playback,
              throwsA(
                  outcome == 'expired' ? isA<AudioGap>() : isA<ElevenError>()));
      await tester.pump();
      expect(audio.waiting.value, contains('In queue · about 12 min'));
      for (int i = 0; i < 75; i++) {
        await tester.pump(const Duration(seconds: 8));
      }
      expect(polls, 75);
      expect(audio.waiting.value, isNotNull);
      if (outcome == 'skip') {
        audio.useDevice();
        await tester.pump();
      } else if (outcome == 'seek') {
        current = false;
      }
      await tester.pump(const Duration(seconds: 8));
      if (outcome == 'ready' || outcome == 'expired') {
        expect(audio.generating.value, isTrue);
        expect(audio.waiting.value, isNull);
        await tester.pump(const Duration(seconds: 1));
        expect(checks, 2);
        expect(polls, 77);
      } else {
        expect(checks, 1);
        expect(polls, 75);
      }
      await done;
      expect(receipts, {'shared'});
      expect(attempts, 1);
      expect(audio.cacheOnly, outcome == 'expired');
      expect(audio.waiting.value, isNull);
      expect(audio.generating.value, isFalse);
    });
  }

  testWidgets('a legacy response without a receipt cannot extend the wait',
      (tester) async {
    final queries = <String>[];
    final audio = CloudAudio('https://test', MockClient((request) async {
      queries.add(request.url.query);
      if (request.url.query == 'check=1') return Response('', 204);
      return Response('{"state":"waiting","seconds":720}', 202);
    }), stopwatch: tester.binding.clock.stopwatch, jitter: (_) => 0);
    final done = expectLater(
        audio.playFrom(plan, 0, () => true), throwsA(isA<AudioGap>()));
    await tester.pump();
    for (int i = 0; i < 75; i++) {
      await tester.pump(const Duration(seconds: 8));
    }
    await done;
    expect(queries.last, 'check=1');
    expect(queries, hasLength(77));
    await tester.pump(const Duration(minutes: 1));
    expect(queries, hasLength(77));
  });

  testWidgets('an unpromoted prefetch does not renew after ten minutes',
      (tester) async {
    final plan = twoGroups();
    int polls = 0;
    final intents = <String>{};
    final audio = CloudAudio('https://test', MockClient((request) async {
      if (request.url.path.endsWith('/0')) {
        return recording(plan.groups.first.text);
      }
      if (request.url.query == 'check=1') return Response('', 204);
      if (request.url.path == '/v2/wait') polls++;
      intents.add(request.url.query);
      return Response(
          '{"state":"waiting","seconds":720,"receipt":"shared"}', 202);
    }), stopwatch: tester.binding.clock.stopwatch, jitter: (_) => 0);
    await audio.playFrom(plan, 0, () => true);
    final next = audio.bufferedSentence(plan, 2);
    for (int i = 0; i < 77; i++) {
      await tester.pump(const Duration(seconds: 8));
    }
    expect(await next, isNull);
    expect(polls, 74);
    expect(intents, {'intent=prefetch'});
    expect(audio.cacheOnly, isFalse);
  });
  for (final complete in [204, 404]) {
    testWidgets(
        'wait receipt stays separate from catalog and resumes on $complete',
        (tester) async {
      var probes = 0, polls = 0;
      final requests = <Request>[];
      final text = plan.groups.single.text;
      final header =
          utf8.encode(jsonEncode(List.generate(text.length, (i) => i * .01)));
      final audio = CloudAudio('https://test', MockClient((r) async {
        requests.add(r);
        if (r.url.path == '/v2/wait') {
          polls++;
          if (polls == 1) {
            return Response('{"state":"running","receipt":"anonymous"}', 202);
          }
          return Response('', complete);
        }

        if (r.url.query == 'check=1') return Response('', 204);
        probes++;
        if (probes == 1) {
          return Response(
              '{"state":"waiting","receipt":"anonymous","seconds":8}', 202);
        }
        return Response.bytes([
          ...(ByteData(4)..setUint32(0, header.length)).buffer.asUint8List(),
          ...header,
          ...Uint8List(text.length * 480)
        ], 200);
      }));
      final result = audio.playFrom(plan, 0, () => true);
      await tester.pump();
      expect(audio.waiting.value, contains('In queue · about 8s'));
      await tester.pump(const Duration(seconds: 2));
      expect(audio.waiting.value, isNull);
      expect(audio.generating.value, isTrue);
      await tester.pump(const Duration(seconds: 1));
      expect((await result).bounds, isNotEmpty);
      expect(probes, 2);
      expect(polls, 2);
      expect(
          requests.map((r) => r.body), ['', '', 'anonymous', 'anonymous', '']);
      for (final r in requests) {
        expect(r.url.toString(), isNot(contains('anonymous')));
        if (r.body.isNotEmpty) expect(r.url.queryParameters['intent'], 'start');
      }
      expect(audio.generating.value, isFalse);
    });
  }
  testWidgets('a seek during a cache probe never asks for synthesis',
      (tester) async {
    var requests = 0;
    var current = true;
    final audio = CloudAudio('https://test', MockClient((r) async {
      requests++;
      current = false;
      return Response('', 204);
    }));
    await expectLater(
        audio.playFrom(plan, 0, () => current), throwsA(isA<ElevenError>()));
    expect(requests, 1);
  });
}
