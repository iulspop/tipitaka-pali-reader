import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/recent_speech.dart';
import 'package:tipitaka_pali/reader/speech_pcm.dart';

void main() {
  test('Only played audio is included and snapshots do not change', () {
    final recent = RecentSpeech();
    expect(recent.excerpt, isNull);
    final pcm = Uint8List.fromList([1, 2, 3, 4, 5, 6]);
    recent.append(pcm, 0, 2);
    final snapshot = recent.excerpt!;
    recent.append(pcm, 2, 4);
    expect(snapshot.skip(44), [1, 2]);
    expect(recent.excerpt!.skip(44), [1, 2, 3, 4]);
    expect(ByteData.sublistView(snapshot).getUint32(40, Endian.little), 2);
  });
  test('Last eight seconds survive wrap and large playback jumps', () {
    const cap = SpeechPcm.hz * 2 * 8;
    final recent = RecentSpeech();
    final bytes = Uint8List(cap + 16)
      ..[10] = 42
      ..[cap + 9] = 93;
    recent.append(bytes, 0, cap - 2);
    recent.append(bytes, cap - 2, cap + 10);
    expect(recent.excerpt!.length, cap + 44);
    expect(recent.excerpt![44], 42);
    expect(recent.excerpt!.last, 93);
    recent.append(bytes, 0, cap + 10);
    expect(recent.excerpt![44], 42);
    expect(recent.excerpt!.last, 93);
  });
}
