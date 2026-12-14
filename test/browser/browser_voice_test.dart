@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/browser_voice.dart';
import 'package:tipitaka_pali/reader/voice.dart';
import 'package:web/web.dart' as web;

void main() {
  late BrowserSpeech speech;
  late web.SpeechSynthesisUtterance current;
  setUp(() {
    final engine = JSObject()
      ..['paused'] = false.toJS
      ..['getVoices'] = (() => <web.SpeechSynthesisVoice>[].toJS).toJS
      ..['speak'] = ((web.SpeechSynthesisUtterance u) {
        current = u;
      }).toJS
      ..['cancel'] = (() {}).toJS;
    speech = BrowserSpeech(engine: engine as web.SpeechSynthesis);
  });

  test('normal browser completion advances each language', () async {
    for (final locale in ['kn-IN', 'en-US', 'kn-IN']) {
      int? offset;
      final done =
          speech.speak('one two', locale, 1.25, (start, end) => offset = start);
      expect(current.lang, locale);
      expect(current.rate, 1.25);
      current.dispatchEvent(web.SpeechSynthesisEvent(
          'boundary',
          web.SpeechSynthesisEventInit(
              utterance: current, charIndex: 4, name: 'word')));
      expect(offset, 4);
      current.dispatchEvent(web.Event('end'));
      expect(await done, true);
    }
  });

  test('cancel resolves and late events cannot complete the next line',
      () async {
    final first = speech.speak('one', 'en-US', 1, (_, __) {});
    final old = current;
    speech.stop();
    expect(await first, true);
    final second = speech.speak('two', 'en-US', 1, (_, __) {});
    old.dispatchEvent(web.Event('end'));
    current.dispatchEvent(web.SpeechSynthesisErrorEvent(
        'error',
        web.SpeechSynthesisErrorEventInit(
            utterance: current, error: 'voice-unavailable')));
    await expectLater(
        second,
        throwsA(isA<SpeechFailure>()
            .having((e) => e.message, 'message', contains('en-US'))));
    final retry = speech.speak('three', 'en-US', 1, (_, __) {});
    current.dispatchEvent(web.Event('end'));
    expect(await retry, true);
  });
}
