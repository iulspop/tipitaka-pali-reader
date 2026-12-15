import 'package:flutter/services.dart';

export 'clip_native.dart' if (dart.library.js_interop) 'clip_web.dart';

/// Only the active player may supply audio. Never record speculative synthesis.
class ClipAudio {
  static void Function()? failed;
  static Future<void> Function(Uint8List, String, double)? write;
  static Future<void> Function(Uint8List, double, void Function(double))? play;
  static void Function()? stop;

  static void clear() {
    failed = null;
    write = null;
    play = null;
    stop?.call();
    stop = null;
  }

  static Future<void> append(Uint8List data, String format, double rate) async {
    final handler = failed;
    if (handler == null) return;
    try {
      await write?.call(data, format, rate);
    } catch (_) {
      if (identical(handler, failed)) handler();
    }
  }
}
