import 'package:flutter/foundation.dart';

/// Speech backends return false when the device voice should handle the text.
/// Positions are UTF-16 offsets in the original Roman Pāḷi.
abstract class ReaderVoice extends ChangeNotifier {
  bool installed = false;
  bool previewing = false;
  double? progress;
  String? error;
  Future<void> download();
  Future<void> remove();
  Future<void> preview();
  Future<void> stop();
  Future<bool> speak(
      String text, double speed, void Function(int, int) highlight);
}
