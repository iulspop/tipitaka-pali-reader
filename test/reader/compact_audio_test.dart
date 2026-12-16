import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/compact_audio.dart';
import 'package:tipitaka_pali/reader/eleven.dart';

void main() {
  test('opening buffer reflects a late third line, speed and an upper bound',
      () {
    const following = [2.4, 9.28];
    expect(openingDelay(1.56, following, .2, 1), Duration.zero);
    expect(openingDelay(1.56, following, .6, 1).inMilliseconds,
        inInclusiveRange(3298, 3299));
    expect(openingDelay(1.56, following, .6, 2), const Duration(seconds: 5));
    expect(openingDelay(1.56, [], 10, 1), Duration.zero);
  });
  final group = GeorgeBatch([(0, 'Pāḷi'), (1, 'Two words.')]);
  Uint8List packet() {
    final data = ByteData(976);
    data.setUint32(0, 720, Endian.little);
    for (var i = 0; i < 480; i++) {
      data.setInt16(4 + i * 2, i < 240 ? 1000 : -1000, Endian.little);
    }
    data.setInt32(964, -30, Endian.little);
    data.setInt32(968, 511, Endian.little);
    data.setUint32(972, 0x4f676753);
    return data.buffer.asUint8List();
  }

  test('restores both edges, signed offsets and stable queue identity',
      () async {
    final recording =
        await decodeSentence(group, 1, packet(), 720, decoder: (ogg) async {
      expect(ogg, [79, 103, 103, 83]);
      return Float32List(720);
    });
    final line = group.alignment.last;
    expect(recording.sample(line.start), -30);
    expect(recording.sample(line.start + line.words.last.$1), 511);
    expect(recording.bounds, {1: (0, 720)});
    expect(identical(recording.sentence(1), recording.sentence(1)), isTrue);
    final data = ByteData.sublistView(recording.pcm.bytes);
    int sample(int i) => data.getInt16(i * 2, Endian.little);
    expect(sample(0), 1000);
    expect(sample(119), 1000);
    expect(sample(180), inInclusiveRange(470, 510));
    expect(sample(360), 0);
    expect(sample(539), inInclusiveRange(-510, -470));
    expect(sample(719), -1000);
  });
  test('refuses damaged headers and decoder padding', () async {
    for (final bytes in [
      packet()..[0] = 0,
      packet()..[972] = 0,
      packet().sublist(0, 950)
    ]) {
      await expectLater(
          decodeSentence(group, 1, bytes, 720,
              decoder: (_) async => fail('invalid packet reached decoder')),
          throwsFormatException);
    }
    await expectLater(
        decodeSentence(group, 1, packet(), 720,
            decoder: (_) async => Float32List(721)),
        throwsFormatException);
  });
}
