import 'clip_audio.dart';
import 'dart:async';
import 'dart:io';
import 'package:audioplayers/audioplayers.dart';
import 'package:http/http.dart' as http;
import 'eleven.dart';
import 'speech_pcm.dart';
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, TargetPlatform;

ElevenReader createEleven() => ElevenReader(_NativeAudio(), http.Client());

enum _Result { played, unsupported, failed }

class _NativeAudio implements VoiceAudio, PcmOutput, QueuedAudio {
  static const channel = MethodChannel('tpr/system_audio');
  bool _streaming = false;
  bool _hasChannel = true;
  int _epoch = 0;
  bool _queueSupported = true;
  ({SpeechPcm clip, Future<_Result> done})? _queued;

  @override
  bool get canQueue =>
      _queueSupported &&
      _hasChannel &&
      ClipAudio.failed == null &&
      (defaultTargetPlatform == TargetPlatform.macOS ||
          defaultTargetPlatform == TargetPlatform.iOS);

  // The successor can fail before Flutter asks to play it. Keep the outcome
  // on the queued clip and only surface an error when that clip is needed.
  Future<_Result> _schedule(SpeechPcm clip, bool append) async {
    try {
      await channel.invokeMethod<void>('queuePcm', {
        'audio': clip.bytes,
        'rate': 1.0,
        'append': append,
      });
      return _Result.played;
    } on MissingPluginException {
      _queueSupported = false;
      return _Result.unsupported;
    } catch (_) {
      return _Result.failed;
    }
  }

  @override
  Future<void> playQueued(SpeechPcm clip, void Function(double) tick,
      Future<SpeechPcm?> Function() next) async {
    final queued = _queued;
    _queued = null;
    final reuse = identical(queued?.clip, clip);
    if (queued != null && !reuse) stop();
    final epoch = ++_epoch;
    _streaming = true;
    final done = reuse ? queued!.done : _schedule(clip, false);
    final clock = Stopwatch()..start();
    final timer = Timer.periodic(const Duration(milliseconds: 35), (_) {
      if (epoch == _epoch) tick(clock.elapsedMicroseconds / 1000000);
    });
    var active = true;
    Future<void> buffer() async {
      try {
        final successor = await next();
        if (successor != null && active && epoch == _epoch && canQueue) {
          _queued = (clip: successor, done: _schedule(successor, true));
        }
      } catch (_) {
        // The next reader iteration can still fetch the missing sentence.
      }
    }

    unawaited(buffer());
    final _Result result;
    try {
      result = await done.timeout(
          Duration(seconds: (clip.bytes.length / 2 / SpeechPcm.hz).ceil() + 10),
          onTimeout: () => _Result.failed);
    } finally {
      active = false;
      timer.cancel();
    }
    if (epoch != _epoch || result == _Result.played) return;
    if (result == _Result.unsupported) {
      _queued = null;
      _streaming = false;
      return playPcm(clip, 1, tick, continues: false);
    }
    stop();
    throw const ElevenError('Could not play the voice on this device.');
  }

  @override
  void dispose() => stop();

  @override
  Future<void> playPcm(SpeechPcm clip, double rate, void Function(double) tick,
      {required bool continues}) async {
    if (_queued != null) stop();
    if (!_hasChannel ||
        (defaultTargetPlatform != TargetPlatform.macOS &&
            defaultTargetPlatform != TargetPlatform.iOS)) {
      await _playFile(null, clip.wav(), rate, tick);
      return;
    }
    final epoch = ++_epoch;
    _streaming = true;
    if (ClipAudio.failed != null) {
      unawaited(ClipAudio.append(clip.wav(), 'wav', rate));
    }
    final clock = Stopwatch()..start();
    final timer = Timer.periodic(const Duration(milliseconds: 35), (_) {
      if (epoch == _epoch) tick(clock.elapsedMicroseconds * rate / 1000000);
    });
    try {
      await channel.invokeMethod<void>('playPcm', {
        'audio': clip.bytes,
        'rate': rate,
        'continues': continues
      }).timeout(Duration(
          seconds: (clip.bytes.length / 2 / SpeechPcm.hz / rate).ceil() + 10));
    } on MissingPluginException {
      // An older native shell may still use the file player. The clip
      // recorder already received this sentence before the channel call.
      _hasChannel = false;
      if (epoch != _epoch) return;
      _streaming = false;
      timer.cancel();
      await _playFile(null, clip.wav(), rate, tick, record: false);
    } catch (_) {
      if (epoch != _epoch) return;
      stop();
      throw const ElevenError('Could not play the voice on this device.');
    } finally {
      timer.cancel();
    }
  }

  Completer<void>? _done;
  @override
  void stop() {
    _epoch++;
    _queued = null;
    if (_streaming) {
      _streaming = false;
      unawaited(channel
          .invokeMethod<void>('stopPcm')
          .onError<MissingPluginException>((_, __) {}));
    }
    final done = _done;
    _done = null;
    if (done != null && !done.isCompleted) done.complete();
  }

  @override
  Future<void> play(String url, double rate, void Function(double) tick) =>
      _playFile(
          url,
          url.startsWith('data:') ? UriData.parse(url).contentAsBytes() : null,
          rate,
          tick);

  Future<void> _playFile(
      String? url, Uint8List? wav, double rate, void Function(double) tick,
      {bool record = true}) async {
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
      if (wav != null) {
        // A local file also works on platforms without a byte-source backend.
        folder = await Directory.systemTemp.createTemp('tpr-audio-');
        final file = File('${folder.path}/speech.wav');
        await file.writeAsBytes(wav);
        source = DeviceFileSource(file.path);
      } else {
        source = UrlSource(url!);
      }
      if (done.isCompleted) return;
      await player.setSource(source).timeout(const Duration(seconds: 20));
      if (done.isCompleted) return;
      await player.resume();
      if (!done.isCompleted &&
          ClipAudio.failed != null &&
          record &&
          wav != null) {
        unawaited(ClipAudio.append(wav, 'wav', rate));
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
