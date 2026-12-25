import 'dart:async';
import 'dart:js_interop';

import 'package:flutter_tts/flutter_tts.dart';
import 'package:web/web.dart' as web;

import 'voice.dart';
import '../observability/bridge.dart';

ReaderVoice? createLocalVoice(VoicePack pack) => null;

SystemSpeech createSystemSpeech(FlutterTts speech) => BrowserSpeech();

/// flutter_tts on web returns null on success and drops the pending completer
/// on error. Give each utterance its own completion and cancellation instead.
class BrowserSpeech implements SystemSpeech {
  BrowserSpeech({web.SpeechSynthesis? engine}) : _engine = engine;

  final web.SpeechSynthesis? _engine;
  web.SpeechSynthesis get _synth => _engine ?? web.window.speechSynthesis;
  Completer<bool>? _active;

  @override
  Future<bool> prepare(String text, String locale) async => false;

  @override
  void stop({bool clear = false}) {
    final active = _active;
    if (active == null) return;
    _active = null;
    observe('device', 'stop');
    active.complete(true);
    _synth.cancel();
  }

  @override
  Future<bool> speak(String text, String locale, double speed,
      void Function(int, int) highlight, {String? document}) async {
    stop();
    final done = Completer<bool>();
    try {
      final synth = _synth;
      final utterance = web.SpeechSynthesisUtterance(text)
        ..lang = locale
        ..rate = speed;
      final language = locale.split('-').first.toLowerCase();
      final candidates = synth.getVoices().toDart.where((voice) =>
          voice.lang.toLowerCase().split(RegExp('[-_]')).first == language);
      // Some browsers populate voices asynchronously. Let the browser
      // resolve the locale if the list isn't ready yet.
      final voice = candidates
              .where((v) => v.lang.toLowerCase() == locale.toLowerCase())
              .firstOrNull ??
          candidates.firstOrNull;
      if (voice != null) utterance.voice = voice;
      if (document != null) {
        utterance.onstart = ((web.Event _) {
          if (_active == done) observe('device', 'start', {'document': document});
        }).toJS;
        utterance.onpause = ((web.Event _) {
          if (_active == done) observe('device', 'pause');
        }).toJS;
        utterance.onresume = ((web.Event _) {
          if (_active == done) observe('device', 'start', {'document': document});
        }).toJS;
      }
      utterance.onboundary = ((web.SpeechSynthesisEvent event) {
        if (_active != done || event.name == 'sentence') return;
        final start = event.charIndex;
        if (start < 0 || start >= text.length) return;
        highlight(start, start + 1);
      }).toJS;
      utterance.onend = ((web.Event _) {
        if (_active != done) return;
        observe('device', 'end');
        _active = null;
        done.complete(true);
      }).toJS;
      utterance.onerror = ((web.SpeechSynthesisErrorEvent event) {
        if (_active != done) return;
        observe('device', 'end');
        _active = null;
        final message = switch (event.error) {
          'not-allowed' => 'Allow sound in this browser, then press Play.',
          'language-unavailable' ||
          'voice-unavailable' =>
            'No browser voice for $locale. Choose another voice in Voice and speed.',
          'network' =>
            'The browser voice needs a network connection. Press Play to retry.',
          'interrupted' ||
          'canceled' =>
            'Speech interrupted. Press Play to resume.',
          _ =>
            'Browser speech failed for $locale (${event.error}). Try another voice.',
        };
        done.completeError(SpeechFailure(message));
      }).toJS;
      _active = done;
      if (synth.paused) synth.resume();
      synth.speak(utterance);
    } catch (_) {
      if (_active == done) _active = null;
      throw const SpeechFailure(
          'This browser could not start speech. Try another voice in Voice and speed.');
    }
    return done.future;
  }
}
