// @dart=3.4
import 'dart:js_interop';
import 'clip_audio.dart' show ClipAudio;
import 'package:flutter/services.dart';

@JS('TprReadingClip')
extension type _BrowserClip._(JSObject _) implements JSObject {
  external _BrowserClip();
  external JSPromise<JSAny?> begin();
  external bool frame(JSUint8Array rgba);
  external JSPromise<JSAny?> play(
      JSUint8Array wav, double rate, JSFunction tick);
  external void stop();
  external JSPromise<JSAny?> finish();
  external void save();
  external void discard();
}

class ClipRecorder {
  final _clip = _BrowserClip();
  bool get png => false;

  Future<void> begin() async {
    try {
      await _clip.begin().toDart;
    } catch (_) {
      throw PlatformException(
          code: 'mp4',
          message: 'MP4 recording is unavailable. Try Chrome or Safari.');
    }
  }

  void listen() {
    ClipAudio.stop = () => _clip.stop();
    ClipAudio.play = (audio, rate, tick) async {
      await _clip.play(audio.toJS, rate, tick.toJS).toDart;
    };
  }

  Future<bool> frame(Uint8List bytes) async => _clip.frame(bytes.toJS);

  Future<void> finish() async {
    try {
      await _clip.finish().toDart;
    } catch (_) {
      throw PlatformException(
          code: 'mp4',
          message:
              'Could not record narration. Check your voice and try again.');
    }
  }

  Future<bool> save() async {
    _clip.save();
    return true;
  }

  Future<void> discard() async => _clip.discard();
}
