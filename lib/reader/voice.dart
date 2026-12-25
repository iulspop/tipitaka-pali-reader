import 'package:flutter/foundation.dart';

export 'voice_pack.dart';

/// Speech backends return false when the device voice should handle the text.
/// Positions are UTF-16 offsets in the original text.
abstract class ReaderVoice extends ChangeNotifier {
  bool installed = false;
  bool previewing = false;
  double previewPosition = 0;
  double? progress;
  String? error;
  Future<void> download();
  Future<void> remove();
  Future<void> preview();
  Future<void> stop();
  Future<bool> prepare(String text, double speed) async => true;
  Future<bool> speak(
      String text, double speed, void Function(int, int) highlight);
}

class SpeechFailure implements Exception {
  final String message;
  const SpeechFailure(this.message);
}

abstract interface class SystemSpeech {
  Future<bool> prepare(String text, String locale);
  Future<bool> speak(String text, String locale, double speed,
      void Function(int, int) highlight, {String? document});
  void stop({bool clear = false});
}
