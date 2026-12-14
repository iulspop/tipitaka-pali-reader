import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/speech_map.dart';
import 'package:tipitaka_pali/services/tts/tts_plan.dart';

void main() {
  const phrase = 'Kathañca pana, bhikkhave';
  for (final voice in TtsPlan.paliVoices.keys) {
    test('track the spoken word in $voice across pause and resume', () {
      TtsPlan.paliVoiceKey = voice;
      final map = SpeechMap(phrase, pali: true);
      final begin = map.text.indexOf(' ') + 1;
      expect(map.sourceRange(begin, begin + 1), (9, 13));
      final resumed = SpeechMap(phrase, start: 9, pali: true);
      expect(resumed.sourceRange(0, 1), (9, 13));
      expect(resumed.sourceRange(resumed.text.length - 1, resumed.text.length),
          (15, 24));
    });
  }
  test('translation offsets match the original', () {
    final map = SpeechMap('pleasant feeling', pali: false);
    expect(map.text, 'pleasant feeling');
    expect(map.sourceRange(10, 12), (9, 16));
  });
}
