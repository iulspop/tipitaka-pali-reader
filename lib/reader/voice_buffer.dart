import 'dart:async';
import 'dart:typed_data';

typedef VoiceClip = ({Uint8List bytes, int? duration});
typedef ClipRequest = ({String text, String locale, double speed});

/// Serializes synthesis for engines that cannot process concurrent utterances.
/// A foreground request joins any matching work already in progress.
class VoiceBuffer {
  VoiceBuffer(this.render, {this.limit = 8 * 1024 * 1024});
  final Future<VoiceClip?> Function(ClipRequest) render;
  final int limit;
  final _cache = <ClipRequest, VoiceClip?>{};
  final _jobs = <ClipRequest, Future<VoiceClip?>>{};
  Future<void> _tail = Future.value();
  int _epoch = 0;
  int _size = 0;

  Future<VoiceClip?> load(ClipRequest request) {
    if (_cache.containsKey(request)) {
      final clip = _cache.remove(request);
      _cache[request] = clip;
      return Future.value(clip);
    }
    return _jobs.putIfAbsent(request, () {
      final ticket = _epoch;
      final job = _tail.then<VoiceClip?>((_) async {
        if (ticket != _epoch) return null;
        try {
          final clip = await render(request);
          if (ticket != _epoch) return null;
          final size = clip?.bytes.length ?? 0;
          if (size <= limit) {
            _cache[request] = clip;
            _size += size;
            while (_size > limit || _cache.length > 12) {
              _size -= _cache.remove(_cache.keys.first)?.bytes.length ?? 0;
            }
          }
          return clip;
        } finally {
          if (ticket == _epoch) _jobs.remove(request);
        }
      });
      _tail = job.then<void>((_) {}, onError: (Object _) {});
      return job;
    });
  }

  void cancel({bool clear = false}) {
    _epoch++;
    _jobs.clear();
    if (clear) {
      _cache.clear();
      _size = 0;
    }
  }
}
