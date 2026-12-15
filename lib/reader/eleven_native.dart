import 'clip_audio.dart';
import 'dart:async';
import 'dart:io';
import 'package:audioplayers/audioplayers.dart';
import 'package:http/http.dart' as http;
import 'eleven.dart';
import 'speech_pcm.dart';
import 'package:flutter/services.dart';

ElevenReader createEleven() => ElevenReader(_NativeAudio(), http.Client());

class _NativeAudio implements VoiceAudio, PcmOutput {
  static const channel = MethodChannel('tpr/system_audio');
  bool _streaming = false;
  @override
  Future<void> playPcm(SpeechPcm clip, double rate, void Function(double) tick,
      {required bool continues}) async {
    if (!Platform.isMacOS) {
      await play(
          Uri.dataFromBytes(clip.wav(), mimeType: 'audio/wav').toString(),
          rate,
          tick);
      return;
    }
    _streaming = true;
    if (ClipAudio.failed != null) {
      unawaited(ClipAudio.append(clip.wav(), 'wav', rate));
    }
    final clock = Stopwatch()..start();
    final timer = Timer.periodic(const Duration(milliseconds: 35),
        (_) => tick(clock.elapsedMicroseconds * rate / 1000000));
    try {
      await channel.invokeMethod<void>('playPcm', {
        'audio': clip.bytes,
        'rate': rate,
        'continues': continues
      }).timeout(Duration(
          seconds: (clip.bytes.length / 2 / SpeechPcm.hz / rate).ceil() + 10));
    } catch (_) {
      stop();
      throw const ElevenError('Could not play the voice on this device.');
    } finally {
      timer.cancel();
    }
  }

  Completer<void>? _done;
  @override
  void stop() {
    if (_streaming) {
      _streaming = false;
      unawaited(channel.invokeMethod<void>('stopPcm'));
    }
    final done = _done;
    _done = null;
    if (done != null && !done.isCompleted) done.complete();
  }

  @override
  Future<void> play(String url, double rate, void Function(double) tick) async {
    stop();
    final done = _done = Completer<void>();
    final player = AudioPlayer();
    Directory? folder;
    final position = player.onPositionChanged.listen((value) {
      if (!done.isCompleted) tick(value.inMilliseconds / 1000);
    });
    final complete = player.onPlayerComplete.listen((_) {
      if (!done.isCompleted) done.complete();
    });
    try {
      final Source source;
      if (url.startsWith('data:')) {
        // A local file also works on platforms without a byte-source backend.
        folder = await Directory.systemTemp.createTemp('tpr-audio-');
        final file = File('${folder.path}/speech.wav');
        await file.writeAsBytes(UriData.parse(url).contentAsBytes());
        source = DeviceFileSource(file.path);
      } else {
        source = UrlSource(url);
      }
      if (done.isCompleted) return;
      await player.setSource(source).timeout(const Duration(seconds: 20));
      if (done.isCompleted) return;
      await player.resume();
      if (!done.isCompleted &&
          ClipAudio.failed != null &&
          url.startsWith('data:')) {
        unawaited(
            ClipAudio.append(UriData.parse(url).contentAsBytes(), 'wav', rate));
      }
      if (rate != 1 && !done.isCompleted) await player.setPlaybackRate(rate);
      await done.future.timeout(const Duration(minutes: 20));
    } catch (_) {
      if (!done.isCompleted) {
        throw const ElevenError(
            'Could not play audio. Check the connection and try again.');
      }
    } finally {
      await position.cancel();
      await complete.cancel();
      try {
        await player.dispose();
      } finally {
        await folder?.delete(recursive: true);
        if (identical(_done, done)) _done = null;
      }
    }
  }
}
