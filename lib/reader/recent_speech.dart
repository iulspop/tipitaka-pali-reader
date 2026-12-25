import 'dart:typed_data';
import 'speech_pcm.dart';

/// Retain only the last eight seconds of played narration in memory.
/// Never capture microphone input or queued, unheard speech.
class RecentSpeech {
  final _ring = Uint8List(SpeechPcm.hz * 2 * 8);
  int _write = 0, _size = 0;
  void append(Uint8List data, int start, int end) {
    if (end <= start) return;
    if (end - start > _ring.length) start = end - _ring.length;
    final count = end - start;
    final first = count.clamp(0, _ring.length - _write);
    _ring.setRange(_write, _write + first, data, start);
    _ring.setRange(0, count - first, data, start + first);
    _write = (_write + count) % _ring.length;
    _size = (_size + count).clamp(0, _ring.length);
  }

  Uint8List? get excerpt {
    if (_size == 0) return null;
    final out = Uint8List(_size);
    final tail = _size - _write;
    out.setRange(0, tail, _ring, _ring.length - tail);
    out.setRange(tail, _size, _ring);
    return SpeechPcm.range(out).wav();
  }
}
