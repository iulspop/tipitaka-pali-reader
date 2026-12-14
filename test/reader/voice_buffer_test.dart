import 'dart:async';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/voice_buffer.dart';
import 'package:tipitaka_pali/reader/speech_pcm.dart';

void main() {
  const first = (text: 'Namo', locale: 'si-LK', speed: 1.0);
  const next = (text: 'Homage', locale: 'en-US', speed: 1.0);
  test('Local and system clip jobs are serialized, reused and evicted',
      () async {
    final gate = Completer<void>();
    final starts = <ClipRequest>[];
    final buffer = VoiceBuffer((request) async {
      starts.add(request);
      await gate.future;
      return (bytes: Uint8List(8), duration: 1000);
    }, limit: 12);
    final current = buffer.load(first);
    final queued = buffer.load(next);
    expect(buffer.load(next), same(queued));
    await Future<void>.delayed(Duration.zero);
    expect(starts, [first]);
    gate.complete();
    await current;
    await queued;
    await buffer.load(next);
    expect(starts, [first, next]);
    await buffer.load(first);
    expect(starts, [first, next, first]);
  });
  test('Cancelled synthesis cannot populate cache or start queued speech',
      () async {
    final gate = Completer<void>();
    final starts = <ClipRequest>[];
    final buffer = VoiceBuffer((request) async {
      starts.add(request);
      await gate.future;
      return (bytes: Uint8List(8), duration: 1000);
    });
    final current = buffer.load(first);
    final queued = buffer.load(next);
    await Future<void>.delayed(Duration.zero);
    buffer.cancel();
    gate.complete();
    expect(await current, isNull);
    expect(await queued, isNull);
    expect(await buffer.load(first), isNotNull);
    expect(starts, [first, first]);
  });
  test('Edge trimming retains internal silence, word timing and WAV length',
      () {
    final samples = Int16List(SpeechPcm.hz * 2);
    samples[12000] = -500;
    samples[35999] = 500;
    final clip = SpeechPcm.trim(samples.buffer.asUint8List());
    expect(clip.leadingSeconds, closeTo(.455, .0001));
    expect(clip.bytes.length, 55200);
    expect(ByteData.sublistView(clip.wav()).getUint32(40, Endian.little),
        clip.bytes.length);
    expect(Int16List.sublistView(clip.bytes)[1080], -500);
    expect(Int16List.sublistView(clip.bytes)[25079], 500);
  });
}
