import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'speech_pcm.dart';
import 'dart:js_interop';
import 'package:http/http.dart' as http;
import 'package:web/web.dart' as web;
import 'eleven.dart';
import 'clip_audio.dart';
import '../observability/bridge.dart';

ElevenReader createEleven() => ElevenReader(_BrowserAudio(), http.Client());

class _Scheduled {
  final SpeechPcm clip;
  final web.AudioBufferSourceNode source;
  final double start, end;
  final done = Completer<void>();

  _Scheduled(this.clip, this.source, this.start, this.end) {
    source.onended = (() => finish()).toJS;
    source.start(start);
  }

  void finish() {
    source.onended = null;
    source.disconnect();
    if (!done.isCompleted) done.complete();
  }

  void cancel() {
    if (done.isCompleted) return;
    source.stop();
    finish();
  }
}

@JS('navigator.audioSession.type')
external set _sessionType(String type);

class _BrowserAudio
    implements VoiceAudio, GestureAudio, QueuedAudio, NowPlaying {
  // iPadOS may use the desktop UA. Keep one media element across sentences
  // so iOS has a real playback source when it suspends Web Audio.
  final _ios = Uri.base.queryParameters['audioEngine'] != 'web' &&
      (RegExp('iPhone|iPad|iPod').hasMatch(web.window.navigator.userAgent) ||
          (web.window.navigator.userAgent.contains('Macintosh') &&
              web.window.navigator.maxTouchPoints > 1));
  (String, String)? _metadata;
  final _actions = <String, void Function()>{};

  @override
  void announce(String title, String section, void Function() play,
      void Function() pause, void Function() previous, void Function() next) {
    if (ClipAudio.play != null) return;
    final info = (title, section);
    if (_metadata != info) {
      _metadata = info;
      try {
        web.window.navigator.mediaSession.metadata =
            web.MediaMetadata(web.MediaMetadataInit(
                title: title,
                artist: section.isEmpty ? 'Tipiṭaka Pāḷi Reader' : section,
                album: 'Tipiṭaka Pāḷi Reader',
                artwork: [
                  for (final size in [192, 512])
                    web.MediaImage(
                        src:
                            Uri.base.resolve('icons/Icon-$size.png').toString(),
                        sizes: '${size}x$size',
                        type: 'image/png')
                ].toJS));
      } catch (_) {}
    }
    if (_actions.isEmpty) {
      _actions.addAll({
        'play': play,
        'pause': pause,
        'previoustrack': previous,
        'nexttrack': next
      });
      for (final entry in _actions.entries) {
        try {
          web.window.navigator.mediaSession
              .setActionHandler(entry.key, entry.value.toJS);
        } catch (_) {}
      }
    }
    playbackState('playing');
  }

  @override
  void playbackState(String state) {
    if (_metadata == null) return;
    try {
      web.window.navigator.mediaSession.playbackState = state;
    } catch (_) {}
    if (state != 'none') return;
    for (final action in _actions.keys) {
      try {
        web.window.navigator.mediaSession.setActionHandler(action, null);
      } catch (_) {}
    }
    _actions.clear();
    _metadata = null;
    try {
      web.window.navigator.mediaSession.metadata = null;
    } catch (_) {}
    if (_ios) {
      _player.removeAttribute('src');
      _player.load();
      try {
        _sessionType = 'auto';
      } catch (_) {}
    }
  }

  web.AudioContext? _context;
  _Scheduled? _current, _next;

  @override
  bool get canQueue => _context?.state == 'running' && ClipAudio.play == null;

  _Scheduled schedule(SpeechPcm clip, double? after) {
    final context = _context!;
    final bytes = ByteData.sublistView(clip.bytes);
    final buffer =
        context.createBuffer(1, bytes.lengthInBytes ~/ 2, SpeechPcm.hz);
    final samples = buffer.getChannelData(0).toDart;
    for (var i = 0; i < samples.length; i++) {
      samples[i] = bytes.getInt16(i * 2, Endian.little) / 32768;
    }
    final source = context.createBufferSource()..buffer = buffer;
    source.connect(context.destination);
    final now = context.currentTime;
    final start = after != null && after > now ? after : now;
    return _Scheduled(clip, source, start, start + buffer.duration);
  }

  Future<void> queueAfter(
      _Scheduled current, Future<SpeechPcm?> Function() next) async {
    final clip = await next();
    if (clip == null || _current != current || current.done.isCompleted) return;
    _next = schedule(clip, current.end);
  }

  @override
  Future<void> playQueued(SpeechPcm clip, void Function(double) tick,
      Future<SpeechPcm?> Function() next) async {
    final queued = _next;
    _next = null;
    if (queued?.clip != clip) queued?.cancel();
    final current = _current =
        queued != null && queued.clip == clip ? queued : schedule(clip, null);
    unawaited(queueAfter(current, next));
    final context = _context!;
    var interrupted = false;
    final timer = Timer.periodic(const Duration(milliseconds: 40), (_) {
      if (_current != current) return;
      final suspended = context.state != 'running';
      if (suspended != interrupted) {
        interrupted = suspended;
        observe('media', suspended ? 'interrupted' : 'playing');
      }
      final elapsed = context.currentTime - current.start;
      if (elapsed >= 0) tick(elapsed);
    });
    try {
      await current.done.future;
    } finally {
      timer.cancel();
      if (interrupted && _current == current) observe('media', 'playing');
      if (_current == current) _current = null;
    }
  }

  @override
  void dispose() {
    stop();
    playbackState('none');
    _context?.close();
  }

  // Start the same element inside the mobile tap, before any network awaits.
  bool _unlocked = false;
  @override
  void unlock() {
    if (ClipAudio.play != null) return;
    if (_ios) {
      try {
        _sessionType = 'playback';
      } catch (_) {}
    } else {
      try {
        final context = _context ??= web.AudioContext();
        if (context.state != 'running') {
          unawaited(context
              .resume()
              .toDart
              .then<void>((_) {}, onError: (Object _) {}));
        }
      } catch (_) {
        // Older browsers can still use the unlocked media element.
      }
    }
    if (_unlocked || _done != null) return;
    _unlocked = true;
    final silence = SpeechPcm.trim(Uint8List(2400)).wav();
    _player.src = 'data:audio/wav;base64,${base64Encode(silence)}';
    unawaited(_player.play().toDart.then<void>((_) {}, onError: (Object _) {
      _unlocked = false;
    }));
  }

  final _player = web.HTMLAudioElement();
  Completer<void>? _done;

  @override
  void stop() {
    _current?.cancel();
    _next?.cancel();
    _current = _next = null;
    ClipAudio.stop?.call();
    final done = _done;
    _done = null;
    if (done == null) return;
    _player.pause();
    if (!_ios || _metadata == null) {
      _player.removeAttribute('src');
      _player.load();
    }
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
    // Programmatic stops clear _done first. Only unexpected media pauses
    // suspend the listening denominator until actual playback resumes.
    final paused = _player.onPause.listen((_) {
      if (identical(_done, done) && _player.paused && !_player.ended) {
        observe('media', 'interrupted');
      }
    });
    final resumed = _player.onPlaying.listen((_) {
      if (identical(_done, done)) observe('media', 'playing');
    });
    final ended = _player.onEnded.listen((_) {
      if (!done.isCompleted) done.complete();
    });
    final error = _player.onError.listen((_) {
      if (!done.isCompleted) {
        done.completeError(
            ElevenError('Could not play audio. Try another voice.',
                code: switch (_player.error?.code) {
                  1 => 'interrupted',
                  2 => 'network',
                  3 => 'decode',
                  _ => 'unavailable',
                }));
      }
    });
    final timer = Timer.periodic(
        const Duration(milliseconds: 45), (_) => tick(_player.currentTime));
    try {
      _player.src = url;
      _player.playbackRate = rate;
      unawaited(_player.play().toDart.then<void>((_) {}, onError: (Object e) {
        if (!done.isCompleted) {
          var code = 'unavailable';
          try {
            code = switch ((e as web.DOMException).name) {
              'NotAllowedError' => 'denied',
              'AbortError' => 'interrupted',
              'NotSupportedError' => 'decode',
              _ => 'unavailable',
            };
          } catch (_) {
            // A browser can reject play() with a non-DOM error.
          }
          done.completeError(ElevenError(
              'Allow audio in this browser and try again.', code: code));
        }
      }));
      await done.future;
    } finally {
      timer.cancel();
      unawaited(paused.cancel());
      unawaited(resumed.cancel());
      unawaited(ended.cancel());
      unawaited(error.cancel());
      if (identical(_done, done)) {
        if (_ios && _player.ended) {
          // Let the next source replace the finished clip directly. Clearing
          // and loading an empty source can tear down Now Playing on iOS.
          _done = null;
        } else {
          stop();
        }
      }
    }
  }
}
