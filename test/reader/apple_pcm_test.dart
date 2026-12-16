import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/clip_audio.dart';
import 'package:tipitaka_pali/reader/eleven.dart';
import 'package:tipitaka_pali/reader/eleven_native.dart';
import 'package:tipitaka_pali/reader/speech_pcm.dart';

void main() {
  final messenger =
      TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
  const channel = MethodChannel('tpr/system_audio');
  final pcm = SpeechPcm.range(Uint8List.fromList([0, 1, 255, 3]));
  for (final platform in [TargetPlatform.iOS, TargetPlatform.macOS]) {
    test('$platform streams raw audio and records one WAV per sentence',
        () async {
      debugDefaultTargetPlatformOverride = platform;
      final reader = createEleven();
      final output = reader.audio as PcmOutput;
      final calls = <MethodCall>[];
      final saved = <Uint8List>[];
      ClipAudio.failed = () => fail('clip failed');
      ClipAudio.write = (bytes, format, rate) async {
        expect(format, 'wav');
        expect(rate, 1.25);
        saved.add(bytes);
      };
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        return null;
      });
      addTearDown(() {
        reader.dispose();
        ClipAudio.clear();
        messenger.setMockMethodCallHandler(channel, null);
        debugDefaultTargetPlatformOverride = null;
      });
      for (final more in [true, false]) {
        await output.playPcm(pcm, 1.25, (_) {}, continues: more);
        expect(calls.last.arguments,
            {'rate': 1.25, 'audio': pcm.bytes, 'continues': more});
      }
      reader.stop();
      expect(calls.map((c) => c.method), ['playPcm', 'playPcm', 'stopPcm']);
      expect(saved, [pcm.wav(), pcm.wav()]);
    });
  }

  test('a late error from an interrupted sentence cannot stop its replacement',
      () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    final reader = createEleven();
    final output = reader.audio as PcmOutput;
    final first = Completer<void>();
    final next = Completer<void>();
    var stops = 0;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'stopPcm') {
        stops++;
        return null;
      }
      await (stops == 0 ? first : next).future;
      return null;
    });
    addTearDown(() {
      reader.dispose();
      messenger.setMockMethodCallHandler(channel, null);
      debugDefaultTargetPlatformOverride = null;
    });
    final old = output.playPcm(pcm, 1, (_) {}, continues: true);
    reader.stop();
    final replacement = output.playPcm(pcm, 1, (_) {}, continues: false);
    first.completeError(PlatformException(code: 'interrupted'));
    await old;
    next.complete();
    await replacement;
    expect(stops, 1);
  });
}
