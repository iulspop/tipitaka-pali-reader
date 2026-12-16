// Invoked by node tools/audio/check-clip.mjs --ffmpeg.
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/clip_native.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Replay cached narration through the file encoder', () async {
    final folder = Platform.environment['TPR_CLIP_DIR']!;
    final count = int.parse(Platform.environment['TPR_CLIP_COUNT']!);
    final encoder = FileClipEncoder();
    await encoder.begin();
    addTearDown(encoder.discard);
    Future<void> frame(int i) async {
      expect(
          await encoder.frame(await File('$folder/frame$i.png').readAsBytes()),
          isTrue);
    }

    await frame(0);
    await Future<void>.delayed(const Duration(milliseconds: 1200));
    for (var i = 0; i < count; i++) {
      final wav = await File('$folder/speech$i.wav').readAsBytes();
      // The recorder receives 24 kHz, mono, signed 16-bit PCM.
      final half =
          Duration(microseconds: ((wav.length - 44) * 1000000 / 96000).round());
      await encoder.sound(wav, 1);
      await Future<void>.delayed(half);
      await frame(i + 1);
      await Future<void>.delayed(half);
    }
    await frame(count + 1);
    await Future<void>.delayed(const Duration(milliseconds: 500));
    await File(await encoder.finish()).copy('$folder/file.mp4');
  });
}
