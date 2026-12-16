import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/eleven.dart';

void main() {
  final plan = AudioPlan([const Passage(Place('DN', 1), 'Evaṃ me sutaṃ.')]);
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
