part of 'eleven.dart';

/// One Creative request, in playback order. Keep source offsets for the
/// reader's word highlights while omitting print-only notes and numbering.
class GeorgeBatch {
  static const limit = 10000;
  final _lines = <int, (int, List<(int, int, int)>)>{};
  final String text;
  GeorgeBatch._(this.text);

  factory GeorgeBatch(Iterable<(int, String)> rows,
      {Map<int, List<int>> displayOffsets = const {}}) {
    final buffer = StringBuffer();
    final lines = <int, (int, List<(int, int, int)>)>{};
    final omit = RegExp(
        r'^\s*\d+\.\s*|\s+(?=\.(?!\.))|\s*\[[^\]]*\]|… pe …|\.\.\.|‘‘ | ’’’| ’’|‘ | ’');
    final word = RegExp(r'[\p{L}\p{M}\p{N}]+', unicode: true);
    for (final (id, source) in rows) {
      final offsets = displayOffsets[id];
      final ranges = <(int, int, int)>[];
      final line = StringBuffer();
      var cursor = 0;
      void append(int end) {
        final span = source.substring(cursor, end);
        for (final w in word.allMatches(span)) {
          final start = cursor + w.start;
          final end = cursor + w.end;
          ranges.add((line.length + w.start, offsets?[start] ?? start,
              offsets == null ? end : offsets[end - 1] + 1));
        }
        line.write(span);
      }

      for (final m in omit.allMatches(source)) {
        append(m.start);
        line.write(switch (m[0]) {
          '… pe …' || '...' => '…',
          '‘‘ ' => '“',
          ' ’’' => '”',
          ' ’’’' => '”’',
          '‘ ' => '‘',
          ' ’' => '’',
          _ => '',
        });
        cursor = m.end;
        if (m[0]!.endsWith('’') && source.startsWith(' ti', cursor)) cursor++;
      }
      append(source.length);
      final cleaned = line.toString();
      if (ranges.isEmpty) continue;
      if (cleaned.length > limit && buffer.isEmpty) {
        throw const ElevenError('This passage is too long for George.');
      }
      if (buffer.isNotEmpty && buffer.length + 2 + cleaned.length > limit) {
        break;
      }
      if (buffer.isNotEmpty) buffer.write('\n\n');
      lines[id] = (buffer.length, ranges);
      buffer.write(cleaned);
    }
    return GeorgeBatch._(buffer.toString()).._lines.addAll(lines);
  }

  /// UTF-16 offsets in the exact provider input and original display text.
  Iterable<({int position, int start, List<(int, int, int)> words})>
      get alignment => _lines.entries.map((line) => (
            position: line.key,
            start: line.value.$1,
            words: List<(int, int, int)>.unmodifiable(line.value.$2),
          ));

  double estimatedSeconds(int position) =>
      (_lines[position]!.$2.length / (position.isEven ? 1.75 : 2.3)).clamp(1.0, double.infinity).toDouble();

  Iterable<int> get positions => _lines.keys;
  bool contains(int id) => _lines.containsKey(id);
  int get last => _lines.keys.last;
}

extension GeorgeNarration on ElevenReader {
  Future<GeorgeRecording?> generateGeorge(GeorgeBatch batch) async {
    if (!connected) throw const ElevenError('Enter an ElevenLabs key first.');
    if (batch.text.isEmpty) return null;
    final cancel = _cancel ??= Completer<void>();
    final key = (
      _custom[Narrator.george] ?? Narrator.george.id,
      'auto',
      false,
      batch.text
    );
    final session = _session;
    final clip = _clips[key] ??
        await _takes.putIfAbsent(
            key,
            () => _generate(key, session).whenComplete(() {
                  if (!session.isCompleted) _takes.remove(key);
                }));
    if (cancel.isCompleted || session.isCompleted || clip == null) return null;
    return GeorgeRecording._(batch, clip);
  }

  Future<int> playGeorge(GeorgeRecording recording, int id, int offset,
      double rate, void Function(int, int) highlight,
      {required bool continues, void Function()? progressed,
      void Function(double)? onPosition,
      Future<SpeechPcm?> Function()? next,
      void Function(Uint8List, int, int)? heard}) async {
    final cancel = _cancel ??= Completer<void>();
    final (base, words) = recording.batch._lines[id]!;
    final (left, right) = recording.bounds[id]!;
    final resume = words.indexWhere((w) => w.$3 > offset);
    final first = resume < 0 ? 0 : resume;
    final start = first == 0
        ? left
        : (recording.sample(base + words[first].$1) - 1200)
            .clamp(left, right - 1);
    final pcm = start == left
        ? recording.sentence(id)
        : recording.pcm.slice(start, right);
    var index = first;
    var lastByte = 0;
    var advanced = false;
    var lastReport = -1.0;
    final duration = (right - start) / SpeechPcm.hz;
    final heartbeat = onPosition == null ? null : (Stopwatch()..start());
    void tick(double time) {
      if (cancel.isCompleted) return;
      // Sample a stationary media clock too, even if it never recovers.
      if (onPosition != null &&
          (time - lastReport >= .5 || heartbeat!.elapsedMilliseconds >= 1000)) {
        heartbeat!.reset();
        lastReport = time.clamp(0.0, duration).toDouble();
        onPosition(lastReport);
      }
      if (!advanced && time >= .1) {
        advanced = true;
        progressed?.call();
      }
      if (heard != null) {
        final until = ((time * SpeechPcm.hz).floor() * 2)
            .clamp(lastByte, pcm.bytes.length);
        heard(pcm.bytes, lastByte, until);
        lastByte = until;
      }
      final position = start + time * SpeechPcm.hz;
      while (index < words.length &&
          recording.sample(base + words[index].$1) <= position) {
        final word = words[index++];
        highlight(word.$2, word.$3);
      }
    }

    if (audio case final QueuedAudio output
        when next != null && output.canQueue && rate == 1) {
      await output.playQueued(pcm, tick, next);
    } else if (audio case final PcmOutput output) {
      await output.playPcm(pcm, rate, tick, continues: continues);
    } else {
      await audio.play(
          'data:audio/wav;base64,${base64Encode(pcm.wav())}', rate, tick);
    }
    if (!cancel.isCompleted) {
      // Account for the tail between the last sampled tick and natural end.
      if (lastReport < duration) onPosition?.call(duration);
      heard?.call(pcm.bytes, lastByte, pcm.bytes.length);
    }
    return ((right - start) * 1000 / SpeechPcm.hz / rate).round();
  }
}

class GeorgeRecording {
  final GeorgeBatch batch;
  final SpeechPcm pcm;
  final bounds = <int, (int, int)>{};
  // Reuse the same byte view so a queued sentence can be claimed by identity.
  final _sentences = <int, SpeechPcm>{};
  SpeechPcm sentence(int id) => _sentences.putIfAbsent(id, () {
        final (start, end) = bounds[id]!;
        return pcm.slice(start, end);
      });
  final List<double> _times = [];
  int sample(int index) =>
      ((_times[index] - pcm.leadingSeconds) * SpeechPcm.hz).round();

  // Offsets are relative to this sentence's quiet cut. Retain the batch's
  // original text positions so highlights and mid-sentence seeks still match.
  GeorgeRecording.sentencePacket(
      this.batch, int id, Uint8List bytes, List<int> offsets)
      : pcm = SpeechPcm.range(bytes) {
    final (base, words) = batch._lines[id]!;
    if (offsets.length != words.length) throw const FormatException();
    bounds[id] = (0, bytes.length ~/ 2);
    _times.addAll(List.filled(base + words.last.$1 + 1, 0.0));
    for (var i = 0; i < words.length; i++) {
      if (i > 0 && offsets[i] < offsets[i - 1]) throw const FormatException();
      _times[base + words[i].$1] = offsets[i] / SpeechPcm.hz;
    }
  }

  // A filtered preview has no silence for omitted languages. Rebase word
  // times onto its audible timeline and preserve queued sentence identity.
  GeorgeRecording.join(this.batch, List<GeorgeRecording> lines)
      : pcm = SpeechPcm.range(_joinBytes(lines)) {
    _times.addAll(List.filled(batch.text.length, 0.0));
    var start = 0;
    for (final line in lines) {
      final id = line.bounds.keys.single;
      final end = start + line.pcm.bytes.length ~/ 2;
      bounds[id] = (start, end);
      _sentences[id] = line.sentence(id);
      final (base, words) = batch._lines[id]!;
      for (final word in words) {
        final index = base + word.$1;
        _times[index] = (start + line.sample(index)) / SpeechPcm.hz;
      }
      start = end;
    }
  }

  static Uint8List _joinBytes(List<GeorgeRecording> lines) {
    final data = BytesBuilder(copy: false);
    for (final line in lines) {
      data.add(line.pcm.bytes);
    }
    return data.takeBytes();
  }

  factory GeorgeRecording.cloud(
          GeorgeBatch batch, Uint8List bytes, List times) =>
      GeorgeRecording._(batch, {
        'pcm': SpeechPcm.range(bytes),
        'alignment': {
          'characters': batch.text.split(''),
          'character_start_times_seconds': times,
        },
      });

  factory GeorgeRecording.prefix(
          GeorgeBatch batch, Uint8List bytes, List times) =>
      GeorgeRecording._(
          batch,
          {
            'pcm': SpeechPcm.range(bytes),
            'alignment': {
              'characters': batch.text.substring(0, times.length).split(''),
              'character_start_times_seconds': times,
            },
          },
          partial: true);

  // Web Audio may already have queued a slice from the earlier snapshot.
  void retainQueued(GeorgeRecording previous) {
    for (final entry in previous._sentences.entries) {
      if (bounds[entry.key] == previous.bounds[entry.key] &&
          const ListEquality<int>()
              .equals(sentence(entry.key).bytes, entry.value.bytes)) {
        _sentences[entry.key] = entry.value;
      }
    }
  }

  GeorgeRecording._(this.batch, Map clip, {bool partial = false})
      : pcm = clip['pcm'] as SpeechPcm {
    const error = ElevenError(
        'George returned incomplete word timings. Try a shorter passage.');
    final alignment = clip['alignment'];
    final chars = alignment?['characters'];
    final times = alignment?['character_start_times_seconds'];
    if (chars is! List ||
        times is! List ||
        chars.length != times.length ||
        (partial
            ? !batch.text.startsWith(chars.join())
            : chars.join() != batch.text)) {
      throw error;
    }
    for (var i = 0; i < chars.length; i++) {
      for (var j = 0; j < (chars[i] as String).length; j++) {
        _times.add((times[i] as num).toDouble());
      }
    }
    final entries = batch._lines.entries.toList();
    final length = pcm.bytes.length ~/ 2;
    final samples = ByteData.sublistView(pcm.bytes);
    var left = 0;
    for (var i = 0; i < entries.length; i++) {
      if (partial) {
        if (i + 1 == entries.length) break;
        final next = entries[i + 1].value.$1;
        // Leave room for the full ±300 ms quiet-point search plus 10 ms.
        if (next >= _times.length || sample(next) + 7440 >= length) break;
      }
      var right = length;
      if (i + 1 < entries.length) {
        final at = entries[i + 1].value.$1;
        // Keep the whole take, including natural pauses. Place the boundary
        // inside the quietest nearby 20 ms so sentence stops sound clean.
        final mid = (sample(at - 2) + sample(at)) ~/ 2;
        var best = double.infinity;
        for (var k = mid - 7200; k <= mid + 7200; k += 120) {
          if (k <= left + 240 || k >= length - 240) continue;
          var energy = 0;
          for (var j = k - 240; j < k + 240; j += 4) {
            energy += samples.getInt16(j * 2, Endian.little).abs();
          }
          final score = energy + (mid - k).abs() * .15;
          if (score < best) {
            best = score;
            right = k;
          }
        }
      }
      if (right <= left || sample(entries[i].value.$1) >= right) throw error;
      bounds[entries[i].key] = (left, right);
      left = right;
    }
  }
}
