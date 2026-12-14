import '../services/tts/tts_plan.dart';

/// The engine reports UTF-16 offsets in the *spoken* script. Keep each
/// source range so changing script or resuming mid-sentence cannot offset
/// the underline into a different word.
class SpeechMap {
  final StringBuffer _text = StringBuffer();
  final _ranges = <(int, int, int, int)>[];
  String get text => _text.toString();
  SpeechMap(String source,
      {int start = 0, required bool pali, String Function(String)? paliWord}) {
    final tail = source.substring(start);
    int cursor = 0;
    for (final m
        in RegExp(r'[\p{L}\p{M}\p{N}]+', unicode: true).allMatches(tail)) {
      final raw = m[0]!;
      final spoken = pali ? (paliWord ?? TtsPlan.speakablePali)(raw) : raw;
      if (spoken.isEmpty) continue;
      _text.write(tail.substring(cursor, m.start));
      final begin = _text.length;
      _text.write(spoken);
      _ranges.add((begin, _text.length, start + m.start, start + m.end));
      cursor = m.end;
    }
    _text.write(tail.substring(cursor));
  }
  (int, int)? sourceRange(int begin, int end) {
    for (final r in _ranges) {
      if (begin < r.$2 && end > r.$1) return (r.$3, r.$4);
    }
    return null;
  }
}
