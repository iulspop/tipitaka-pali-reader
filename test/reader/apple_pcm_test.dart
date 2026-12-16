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
      expect((reader.audio as QueuedAudio).canQueue, isFalse);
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

  group('Apple sentence queue', () {
    late ElevenReader reader;
    late QueuedAudio output;
    final second = SpeechPcm.range(Uint8List.fromList([2, 3]));
    final calls = <String>[];
    final gates = <Completer<void>>[];
    Future<void> flush() => Future<void>.delayed(Duration.zero);
    setUp(() {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      reader = createEleven();
      output = reader.audio as QueuedAudio;
      calls.clear();
      gates.clear();
      messenger.setMockMethodCallHandler(channel, (call) async {
        if (call.method == 'stopPcm') {
          calls.add('stop');
          for (final gate in gates) {
            if (!gate.isCompleted) gate.complete();
          }
          return null;
        }
        expect(call.method, 'queuePcm');
        calls.add(call.arguments['append'] == true ? 'append' : 'start');
        final gate = Completer<void>();
        gates.add(gate);
        await gate.future;
        return null;
      });
    });
    tearDown(() {
      reader.dispose();
      messenger.setMockMethodCallHandler(channel, null);
      debugDefaultTargetPlatformOverride = null;
    });

    for (final platform in [TargetPlatform.iOS, TargetPlatform.macOS]) {
      test('$platform schedules once and awaits each playback boundary',
          () async {
        debugDefaultTargetPlatformOverride = platform;
        expect(output.canQueue, isTrue);
        final first = output.playQueued(pcm, (_) {}, () async => second);
        await flush();
        expect(calls, ['start', 'append']);
        gates.first.complete();
        await first;
        var finished = false;
        final last =
            output.playQueued(second, (_) {}, () async => null).then((_) {
          finished = true;
        });
        await flush();
        expect(finished, isFalse);
        expect(calls, ['start', 'append']);
        gates.last.complete();
        await last;
        expect(finished, isTrue);
      });
    }

    test('stop discards late lookahead', () async {
      final delayed = Completer<SpeechPcm?>();
      final first = output.playQueued(pcm, (_) {}, () => delayed.future);
      reader.stop();
      delayed.complete(second);
      await first;
      await flush();
      expect(calls, ['start', 'stop']);
    });

    test('a seek cancels the pending successor before starting again',
        () async {
      final first = output.playQueued(pcm, (_) {}, () async => second);
      await flush();
      gates.first.complete();
      await first;
      final replay = output.playQueued(pcm, (_) {}, () async => null);
      await flush();
      expect(calls, ['start', 'append', 'stop', 'start']);
      gates.last.complete();
      await replay;
    });

    test('older shells fall back to ordinary PCM', () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call.method);
        if (call.method == 'queuePcm') throw MissingPluginException();
        return null;
      });
      await output.playQueued(pcm, (_) {}, () async => null);
      expect(calls, ['queuePcm', 'playPcm']);
      expect(output.canQueue, isFalse);
    });
  });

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
