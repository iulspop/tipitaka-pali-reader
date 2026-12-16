import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/clip_native.dart';
import 'package:tipitaka_pali/reader/speech_pcm.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('File encoder muxes changed frames and mixed-speed speech into MP4',
      () async {
    final encoder = FileClipEncoder();
    await encoder.begin();
    addTearDown(encoder.discard);
    final samples = Int16List.fromList(List.generate(
        24000, (i) => (8000 * math.sin(i * math.pi / 30)).round()));
    final audio = SpeechPcm.trim(samples.buffer.asUint8List()).wav();
    final clock = Stopwatch();
    for (final speed in [1.0, 1.75]) {
      final recorder = ui.PictureRecorder();
      ui.Canvas(recorder).drawColor(
          ui.Color(speed == 1 ? 0xff241710 : 0xffddccbb), ui.BlendMode.src);
      final picture = recorder.endRecording();
      final image = await picture.toImage(720, 1280);
      final frame = await image.toByteData(format: ui.ImageByteFormat.png);
      await encoder.frame(Uint8List.sublistView(frame!));
      image.dispose();
      picture.dispose();
      if (!clock.isRunning) {
        await Future<void>.delayed(const Duration(milliseconds: 500));
        clock.start();
      }
      await encoder.sound(audio, speed);
      await Future<void>.delayed(const Duration(milliseconds: 400));
    }
    // Only the final 200 ms of the initial wait belongs in the movie.
    final expected = clock.elapsedMicroseconds / 1000000 + .2;
    final file = await encoder.finish();
    final probe = await Process.run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name,width,height,duration',
      file
    ]);
    expect(probe.exitCode, 0);
    expect(probe.stdout, contains('codec_name=h264'));
    expect(probe.stdout, contains('width=720'));
    expect(probe.stdout, contains('height=1280'));
    expect(probe.stdout, contains('codec_name=aac'));
    final durations = RegExp(r'^duration=([0-9.]+)', multiLine: true)
        .allMatches(probe.stdout as String)
        .map((m) => double.parse(m[1]!));
    expect(durations, hasLength(2));
    expect(durations, everyElement(closeTo(expected, .08)));
  }, skip: !const bool.fromEnvironment('TPR_TEST_FFMPEG'));
}
