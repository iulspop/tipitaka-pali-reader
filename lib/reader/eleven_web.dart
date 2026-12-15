import 'dart:async';
import 'dart:js_interop';
import 'package:http/http.dart' as http;
import 'package:web/web.dart' as web;
import 'eleven.dart';
import 'clip_audio.dart';

ElevenReader createEleven() => ElevenReader(_BrowserAudio(), http.Client());

class _BrowserAudio implements VoiceAudio {
  final _player = web.HTMLAudioElement();
  Completer<void>? _done;

  @override
  void stop() {
    ClipAudio.stop?.call();
    final done = _done;
    _done = null;
    if (done == null) return;
    _player.pause();
    _player.removeAttribute('src');
    _player.load();
    if (!done.isCompleted) done.complete();
  }

  @override
  Future<void> play(String url, double rate, void Function(double) tick) async {
    stop();
    final playClip = ClipAudio.play;
    if (playClip != null) {
      try {
        await playClip(UriData.parse(url).contentAsBytes(), rate, tick);
      } catch (_) {
        ClipAudio.failed?.call();
      }
      return;
    }
    final done = _done = Completer<void>();
    final ended = _player.onEnded.listen((_) {
      if (!done.isCompleted) done.complete();
    });
    final error = _player.onError.listen((_) {
      if (!done.isCompleted) {
        done.completeError(
            const ElevenError('Could not play audio. Try another voice.'));
      }
    });
    final timer = Timer.periodic(
        const Duration(milliseconds: 45), (_) => tick(_player.currentTime));
    try {
      _player.src = url;
      _player.playbackRate = rate;
      unawaited(_player.play().toDart.then<void>((_) {}, onError: (Object e) {
        if (!done.isCompleted) {
          done.completeError(
              const ElevenError('Allow audio in this browser and try again.'));
        }
      }));
      await done.future;
    } finally {
      timer.cancel();
      unawaited(ended.cancel());
      unawaited(error.cancel());
      if (identical(_done, done)) stop();
    }
  }
}
