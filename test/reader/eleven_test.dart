import 'dart:async';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/eleven.dart';

class Audio implements VoiceAudio {
  final rates = <double>[];
  @override
  Future<void> play(String url, double rate, void Function(double) tick) async {
    rates.add(rate);
    tick(100);
  }

  @override
  void stop() {}
}

class HeldAudio extends Audio {
  final release = Completer<void>();
  @override
  Future<void> play(String url, double rate, void Function(double) tick) async {
    await super.play(url, rate, tick);
    await release.future;
  }
}

void main() {
  test('playback prepares two clips ahead and shares pending synthesis',
      () async {
    final audio = HeldAudio();
    final second = Completer<http.Response>();
    final calls = <String>[];
    http.Response clip() => http.Response('{"audio_base64":"YQA="}', 200);
    final reader = ElevenReader(audio, MockClient((request) async {
      final body = jsonDecode(request.body);
      if (body['language_code'] == null) {
        expect(request.url.path, contains(Narrator.bengaliMale.id));
      }
      calls.add(body['language_code'] ?? 'en');
      if (calls.length == 2) return second.future;
      return clip();
    }))
      ..connect('test');
    addTearDown(reader.dispose);
    const next = [
      (text: 'Homage', pali: false, voice: Narrator.bengaliMale),
      (text: 'Buddha', pali: true, voice: Narrator.sinhalaMale),
      (text: 'Awakened', pali: false, voice: Narrator.bengaliMale)
    ];
    final first = reader.speak(Narrator.sinhalaMale, 'Namo',
        pali: true,
        chanting: false,
        rate: 3,
        upcoming: next,
        highlight: (_, __) {});
    await Future<void>.delayed(Duration.zero);
    expect(calls, ['si', 'en']);
    expect(audio.rates, [3]);
    audio.release.complete();
    await first;
    final english = reader.speak(Narrator.bengaliMale, 'Homage',
        pali: false,
        chanting: false,
        rate: 2,
        upcoming: next.skip(1),
        highlight: (_, __) {});
    await Future<void>.delayed(Duration.zero);
    expect(calls, ['si', 'en']);
    second.complete(clip());
    await english;
    await Future<void>.delayed(Duration.zero);
    expect(calls, ['si', 'en', 'si', 'en']);
    await reader.speak(Narrator.sinhalaMale, 'Buddha',
        pali: true, chanting: false, rate: 3, highlight: (_, __) {});
    expect(calls, hasLength(4));
    expect(audio.rates, [3, 2, 3]);
  });

  test('stopping cancels lookahead before the next paid request', () async {
    final pending = Completer<http.Response>();
    var count = 0;
    final reader = ElevenReader(Audio(), MockClient((request) async {
      if (++count == 2) return pending.future;
      return http.Response('{"audio_base64":"YQA="}', 200);
    }))
      ..connect('test');
    addTearDown(reader.dispose);
    await reader.speak(Narrator.thaiFemale, 'Namo',
        pali: true,
        chanting: false,
        rate: 1,
        upcoming: const [
          (text: 'Homage', pali: false, voice: Narrator.bengaliMale),
          (text: 'Buddha', pali: true, voice: Narrator.sinhalaMale)
        ],
        highlight: (_, __) {});
    await Future<void>.delayed(Duration.zero);
    expect(count, 2);
    reader.stop();
    pending.complete(http.Response('{"audio_base64":"YQA="}', 200));
    await Future<void>.delayed(Duration.zero);
    expect(count, 2);
  });

  test('public demos, private synthesis, word timing, replay and disconnect',
      () async {
    final audio = Audio();
    var posts = 0;
    final engine = ElevenReader(audio, MockClient((r) async {
      expect(r.url.host, 'api.elevenlabs.io');
      if (r.method == 'GET') {
        expect(r.headers.containsKey('xi-api-key'), isFalse);
        return http.Response(
            jsonEncode({
              'voices': [
                {
                  'voice_id': Narrator.bengaliMale.id,
                  'preview_url': 'https://example.org/demo.mp3'
                }
              ]
            }),
            200);
      }
      posts++;
      expect(r.headers['xi-api-key'], 'test-only');
      expect(r.url.path, '/v1/text-to-dialogue/with-timestamps');
      final body = jsonDecode(r.body);
      final text = body['inputs'].single['text'] as String;
      expect(body['language_code'], 'bn');
      expect(body['model_id'], 'eleven_v4');
      expect(text, 'নমো তস্স ভগবতো বুদ্ধং');
      expect(body['settings']['stability'], 1);
      return http.Response.bytes(
          utf8.encode(jsonEncode({
            'audio_base64': 'YQA=',
            'alignment': {
              'characters': text.split(''),
              'character_start_times_seconds':
                  List.generate(text.length, (i) => i / 100)
            }
          })),
          200);
    }));
    await engine.demo(Narrator.bengaliMale);
    engine.connect(' test-only ');
    final words = <(int, int)>[];
    Future<void> read(double rate) =>
        engine.speak(Narrator.bengaliMale, 'Namo tassa bhagavato Buddhaṁ',
            pali: true,
            chanting: true,
            rate: rate,
            highlight: (a, b) => words.add((a, b)));
    await read(1);
    expect(words, [(0, 4), (5, 10), (11, 20), (21, 28)]);
    await read(1.25);
    expect(posts, 1);
    expect(audio.rates, [1, .81, .81 * 1.25]);
    engine.disconnect();
    await expectLater(read(1), throwsA(isA<ElevenError>()));
    engine.connect('test-only');
    await read(1);
    expect(posts, 2);
    engine.dispose();
  });
  test('reading uses Bengali for Pāḷi and keeps English unchanged', () async {
    final sent = <Map>[];
    final reader = ElevenReader(Audio(), MockClient((request) async {
      sent.add(jsonDecode(request.body) as Map);
      return http.Response('{"audio_base64":"YQA="}', 200);
    }))
      ..connect('test-only');
    addTearDown(reader.dispose);
    for (final pali in [true, false]) {
      await reader.speak(
          Narrator.bengaliFemale, pali ? 'Dhammaṃ' : 'The teaching.',
          pali: pali, chanting: false, rate: 1, highlight: (_, __) {});
    }
    expect(sent.first['model_id'], 'eleven_v4');
    expect(sent.first['language_code'], 'bn');
    expect(sent.first['inputs'].single['text'], 'ধম্মং');
    expect(sent.last['model_id'], 'eleven_multilingual_v2');
    expect(sent.last.containsKey('language_code'), isFalse);
    expect(sent.last['text'], 'The teaching.');
  });

  test('each preset uses the same voice for both languages in both modes',
      () async {
    final ids = <String>[];
    final reader = ElevenReader(Audio(), MockClient((request) async {
      final body = jsonDecode(request.body);
      if (body['inputs'] != null) {
        ids.add(body['inputs'].single['voice_id']);
      } else {
        ids.add(request.url.pathSegments[2]);
      }
      return http.Response('{"audio_base64":"YQA="}', 200);
    }))
      ..connect('test-only');
    addTearDown(reader.dispose);
    for (final voice in Narrator.values) {
      for (final chant in [true, false]) {
        for (final pali in [true, false]) {
          await reader.speak(voice, pali ? 'Namo' : 'Homage',
              pali: pali, chanting: chant, rate: 1, highlight: (_, __) {});
        }
      }
      expect(ids, List.filled(voice == Narrator.george ? 2 : 4, voice.id));
      ids.clear();
    }
  });

  test('all six chanting presets pair the right script and narrator', () async {
    final sent = <Map>[];
    final reader = ElevenReader(Audio(), MockClient((request) async {
      expect(request.url.path, '/v1/text-to-dialogue/with-timestamps');
      sent.add(jsonDecode(request.body) as Map);
      return http.Response('{"audio_base64":"YQA="}', 200);
    }))
      ..connect('test-only');
    addTearDown(reader.dispose);
    final options = Narrator.values.where((v) => v != Narrator.george);
    expect(options.map((v) => v.label),
        ['Anirban', 'Mitali', 'Nuwan', 'Dilani', 'Somchai', 'Mali']);
    expect(options, hasLength(6));
    for (final voice in options) {
      await reader.speak(voice, 'Namo tassa',
          pali: true, chanting: true, rate: 1, highlight: (_, __) {});
      expect(sent.last['inputs'].single['voice_id'], voice.id);
    }
    expect(sent.map((r) => r['language_code']),
        ['bn', 'bn', 'si', 'si', 'th', 'th']);
    expect(sent.map((r) => r['inputs'].single['text']), [
      'নমো তস্স',
      'নমো তস্স',
      'නමො තස්ස',
      'නමො තස්ස',
      'นโม ตสฺส',
      'นโม ตสฺส'
    ]);
  });

  test(
      'sample upload requires consent, and overrides are scoped to the session',
      () async {
    var posts = 0;
    final reader = ElevenReader(Audio(), MockClient((request) async {
      posts++;
      expect(request.headers['xi-api-key'], 'test-only');
      if (request.url.path == '/v1/voices/add') {
        expect(
            request.headers['content-type'], startsWith('multipart/form-data'));
        expect(request.body, contains('chant.wav'));
        return http.Response(
            '{"voice_id":"mockvoiceid","requires_verification":true}', 200);
      }
      final input = jsonDecode(request.body)['inputs'].single;
      expect(input['voice_id'], 'mockvoiceid');
      return http.Response('{"audio_base64":"YQA="}', 200);
    }))
      ..connect('test-only');
    addTearDown(reader.dispose);
    await expectLater(reader.createVoice('Test', 'wav', [1], consent: false),
        throwsA(isA<ElevenError>()));
    expect(posts, 0);
    final created = await reader.createVoice('Test', 'wav', [1], consent: true);
    expect(created.verify, isTrue);
    expect(reader.custom(Narrator.thaiFemale), isNull);
    reader.assign(Narrator.thaiFemale, created.id);
    expect(reader.custom(Narrator.thaiMale), isNull);
    await reader.speak(Narrator.thaiFemale, 'Namo',
        pali: true, chanting: true, rate: 1, highlight: (_, __) {});
    expect(posts, 2);
    reader.disconnect();
    expect(reader.custom(Narrator.thaiFemale), isNull);
  });
  test('George resumes an in-flight paid take without a second request',
      () async {
    final response = Completer<http.Response>();
    var calls = 0;
    final engine = ElevenReader(Audio(), MockClient((_) {
      calls++;
      return response.future;
    }))
      ..connect('test');
    addTearDown(engine.dispose);
    final batch = GeorgeBatch([(0, 'Dhamma'), (1, 'Truth')]);
    final first = engine.generateGeorge(batch);
    engine.stop();
    final resumed = engine.generateGeorge(batch);
    response.complete(http.Response(
        jsonEncode({
          'audio_base64': base64Encode(List.filled(48000, 0)),
          'alignment': {
            'characters': batch.text.split(''),
            'character_start_times_seconds':
                List.generate(batch.text.length, (i) => i * .06)
          }
        }),
        200));
    expect(await first, isNull);
    expect((await resumed)?.bounds.length, 2);
    expect(calls, 1);
  });

  test('stopping discards late audio', () async {
    final audio = Audio();
    final pending = Completer<http.Response>();
    final engine = ElevenReader(audio, MockClient((r) => pending.future));
    engine.connect('sample');
    final job = engine.speak(Narrator.thaiFemale, 'Thus have I heard.',
        pali: false, chanting: false, rate: 1, highlight: (_, __) {});
    engine.stop();
    pending.complete(http.Response('{"audio_base64":"YQA="}', 200));
    await job;
    expect(audio.rates, isEmpty);
    engine.dispose();
  });
}
