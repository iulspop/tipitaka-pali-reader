import '../observability/operation.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:math' show Random;
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show ValueNotifier, listEquals;
import 'package:http/http.dart' as http;

import 'corpus.dart';
import 'compact_audio.dart';
import 'narration_boundaries.dart';
import 'narration_store.dart';
import 'eleven.dart';
import 'speech_pcm.dart';

/// Even positions are Pāḷi, odd positions English. These never change when
/// a listener mutes one language. The catalogue exporter uses this same plan.
class AudioPlan {
  final groups = <GeorgeBatch>[];
  final index = <int, int>{};
  late final _ordered = index.keys.toList(growable: false);
  late final _offsets = _ordered.asMap().map((i, pos) => MapEntry(pos, i));
  Iterable<int> following(int pos) => _ordered.skip(_offsets[pos]! + 1);
  late final String catalog = jsonEncode(groups.map((b) => b.text).toList());
  late final String id = sha256.convert(utf8.encode(catalog)).toString();

  // Reuse the previous edition's row boundaries only when every passage
  // address still matches. The text itself always determines the audio ID.
  static String layoutId(List<Passage> rows) => sha256
      .convert(utf8.encode(jsonEncode(rows.map((r) => r.place.key).toList())))
      .toString();

  static Set<int>? _boundaries(List<Passage> rows) {
    if (rows.isEmpty) return null;
    final layouts = narrationBoundaries[rows.first.place.key];
    final starts = layouts?[layoutId(rows)];
    return starts?.split(',').map(int.parse).toSet();
  }

  AudioPlan(List<Passage> rows,
      {Set<int>? boundaries, Set<int>? captureStarts}) {
    final starts = boundaries ?? _boundaries(rows);
    final pending = <(int, String)>[];
    final displayOffsets = <int, List<int>>{};
    var length = 0;
    void finish() {
      if (pending.isEmpty) return;
      final batch = GeorgeBatch(pending, displayOffsets: displayOffsets);
      if (batch.text.isNotEmpty) {
        for (final (position, _) in pending) {
          if (batch.contains(position)) index[position] = groups.length;
        }
        groups.add(batch);
      }
      pending.clear();
      displayOffsets.clear();
      length = 0;
    }

    for (var i = 0; i < rows.length; i++) {
      final pali = rows[i].speechText(true);
      // Match the catalog's variants-off whitespace before sizing groups.
      // Keep the original row for selection, resume and word highlighting.
      final standard = pali.contains('[') && !isChantingBook(rows[i].place.book)
          ? _withoutVariants(pali)
          : null;
      final pair = [
        (2 * i, standard?.$1 ?? pali),
        (2 * i + 1, rows[i].speechText(false))
      ];
      final size = pair[0].$2.length + pair[1].$2.length + 4;
      if (length + size > 380 || (starts?.contains(i) ?? false)) finish();
      if (pending.isEmpty) captureStarts?.add(i);
      for (final line in pair) {
        if (length + line.$2.length + 2 > GeorgeBatch.limit) finish();
        if (standard != null && line.$1 == 2 * i) {
          displayOffsets[line.$1] = standard.$2;
        }
        pending.add(line);
        length += line.$2.length + 2;
      }
    }
    finish();
  }

  static (String, List<int>) _withoutVariants(String source) {
    final text = StringBuffer();
    final offsets = <int>[];
    int? space;
    for (final m in RegExp(r'\[[^\]]*\]|\s+|[^\s\[]+|\[').allMatches(source)) {
      final token = m[0]!;
      if (token.startsWith('[') && token.length > 1) continue;
      if (token.trim().isEmpty) {
        if (offsets.isNotEmpty) space = m.start;
        continue;
      }
      if (space != null) {
        text.write(' ');
        offsets.add(space);
        space = null;
      }
      text.write(token);
      for (var i = m.start; i < m.end; i++) {
        offsets.add(i);
      }
    }
    return (text.toString(), offsets);
  }
}

class AudioGap extends ElevenError {
  const AudioGap(super.message, {super.code});
}

class CreditAudioGap extends AudioGap {
  const CreditAudioGap()
      : super('TPR has run out of narration credits. New recordings are paused.');
}

/// The scheduler declined just this passage. Other groups can still start.
class PassageAudioGap extends AudioGap {
  const PassageAudioGap(super.message);
}

class OfflineAudioGap extends AudioGap {
  const OfflineAudioGap() : super('Connect to the internet to listen with George.', code: 'offline');
}

// Only a verified reconstruction can replace the previous preview.
// A failed check disables deltas for the rest of this receipt.
Uint8List? _resumePreview(Uint8List packet, Uint8List? previous) {
  if (previous == null || packet.length < 37) return null;
  final end = 36 + ByteData.sublistView(packet).getUint32(32);
  if (end >= packet.length || (packet.length - end).isOdd) return null;
  final data = Uint8List(packet.length - 32 + previous.length);
  data.setRange(0, end - 32, packet, 32);
  data.setRange(end - 32, end - 32 + previous.length, previous);
  data.setRange(end - 32 + previous.length, data.length, packet, end);
  return listEquals(
          sha256.convert(data).bytes, Uint8List.sublistView(packet, 0, 32))
      ? data
      : null;
}

class _CloudClip {
  String? codec;
  String? mode;
  late final Future<GeorgeRecording> audio;
  GeorgeRecording? partial;
  ({String receipt, int offset, int through})? nextPreview;
  Completer<void> _changed = Completer<void>();
  bool finished = false;
  bool bufferingAfterPrefix = false;
  void notify(GeorgeRecording? value, {bool done = false}) {
    if (value != null && partial != null) value.retainQueued(partial!);
    partial = done ? null : value;
    finished = done;
    _changed.complete();
    _changed = Completer<void>();
  }

  bool started = false;
  Future<GeorgeRecording> at(int position,
      {bool Function(int)? audible, double rate = 1}) async {
    while (!finished) {
      final current = partial;
      if (current != null && current.bounds.containsKey(position)) {
        // A short Pali title can be followed by several seconds of muted
        // translation. Count only speech the listener will actually hear.
        var samples = 0, available = 0;
        for (final line in current.bounds.entries) {
          if (line.key >= position && (audible?.call(line.key) ?? true)) {
            available++;
            samples += line.value.$2 - line.value.$1;
          }
        }
        // Bilingual playback can continue straight into the translation.
        // Keep the larger cushion when skipping the other language.
        final seconds = mode == 'pi' || mode == 'en' ? 8 : 2.5;
        if (started ||
            (mode != null && available >= 2) ||
            samples >= SpeechPcm.hz * seconds * rate) {
          return current;
        }
      }
      await _changed.future;
    }
    return audio;
  }

  bool missed = false;
  bool queued = false;
  bool generating = false;
  bool ready = false;
  bool recovered = false;
  Object? selection;
  bool prefetched = false;
  String? waiting;
  late bool Function() current;
  final fallback = Completer<void>();
  bool promoted = false;
  Completer<void>? _sleeping;

  // Keep a single cancellable timer. Attaching a listener to the lifetime
  // fallback future on each poll would retain the entire polling history.
  Future<void> delay(Duration duration, {required bool wakeOnPromotion}) async {
    if (fallback.isCompleted || (wakeOnPromotion && promoted)) return;
    final wake = _sleeping = Completer<void>();
    final timer = Timer(duration, wake.complete);
    try {
      await wake.future;
    } finally {
      timer.cancel();
      _sleeping = null;
    }
  }

  void promote() {
    if (!prefetched || promoted || finished) return;
    promoted = true;
    wake();
  }

  void wake() {
    final pending = _sleeping;
    if (pending != null && !pending.isCompleted) pending.complete();
  }
}

class CloudAudio {
  ListeningWindow? window;
  void endWindow() {
    window?.close();
    window = null;
  }
  ReaderOperation? observation;
  // Associate decode work with the actual recording that wins the race.
  // A speculative prefetch must never annotate another listener attempt.
  final _decodeTimes = Expando<int>();
  final _localAudio = Expando<bool>();
  final _selectedSource = Expando<Map<String, String>>();
  PlaybackFetch _playbackFetch(bool Function() foreground) {
    final source = observation;
    return PlaybackFetch(() => _traceHeaders(store?.endpoint == endpoint &&
        source != null && identical(source, observation) && foreground()));
  }
  Stopwatch? _decodeTimer() => observation?.header.isNotEmpty == true
      ? (Stopwatch()..start()) : null;
  void _recordDecode(GeorgeRecording value, Stopwatch? timer) {
    if (timer != null) _decodeTimes[value] = timer.elapsedMilliseconds;
  }
  String observedCache = 'unknown';
  String? observedCodec;
  Map<String,String>? _traceHeaders(bool foreground) {
    const trustedEndpoint = String.fromEnvironment('TPR_AUDIO_URL',
        defaultValue: 'https://tpr-audio.polyanova.workers.dev');
    if (!foreground || endpoint != trustedEndpoint) {
      return null;
    }
    final value = observation?.header ?? '';
    return value.isEmpty ? null : {'traceparent':value};
  }
  final int Function(int) _jitter;
  final String endpoint;
  final http.Client client;
  final NarrationStore? store;
  final OpusDecoder? decoder;
  final Stopwatch Function() stopwatch;
  CloudAudio(this.endpoint, this.client,
      {this.store,
      this.decoder,
      this.stopwatch = Stopwatch.new,
      int Function(int)? jitter})
      : _jitter = jitter ?? Random().nextInt;
  final _clips = <(AudioPlan, int), _CloudClip>{};
  final generating = ValueNotifier(false);
  _CloudClip? _active;
  final waiting = ValueNotifier<String?>(null);
  double _networkSeconds = 2;
  bool _generationPaused = false;
  bool _creditsExhausted = false;
  AudioGap get _pausedGap => _creditsExhausted
      ? const CreditAudioGap()
      : const AudioGap('Generation is unavailable.');
  bool get cacheOnly => _generationPaused || (store?.offline() ?? false);

  final _sentences = <(AudioPlan, int), Future<GeorgeRecording?>>{};
  int _lookahead = 0, _session = 0;
  double _transfer = 0.0, _downloadRatio = 0.0;
  bool _starting = true;
  final _transfers = <Completer<void>>{};
  Completer<void>? _opening;

  void cancelPackets() {
    endWindow();
    _lookahead++;
    _session++;
    _sentences.clear();
    final opening = _opening;
    _opening = null;
    if (opening != null) opening.complete();
    for (final abort in _transfers) {
      if (!abort.isCompleted) abort.complete();
    }
    _transfers.clear();
  }

  Future<GeorgeRecording?> _compact(
      AudioPlan plan, int pos, bool Function() current, {bool foreground = false}) {
    final session = _session;
    final key = (plan, pos);
    if (_sentences.length >= 8 && !_sentences.containsKey(key)) {
      _sentences.remove(_sentences.keys.first);
    }
    return _sentences.putIfAbsent(key, () async {
      final read = _playbackFetch(() => foreground && session == _session && current());
      try {
        final group = plan.index[pos]!;
        final batch = plan.groups[group];
        final ordinal = batch.positions.toList().indexOf(pos);
        final entry = await store!.sentence(plan.id, group, ordinal, playback: read);
        if (entry == null || session != _session || !current()) return null;
        final timer = Stopwatch()..start();
        final abort = Completer<void>();
        _transfers.add(abort);
        final Uint8List data;
        try {
          data = await store!.packet(entry.$1, entry.$2, abort, playback: read);
        } finally {
          _transfers.remove(abort);
        }
        if (session != _session || !current()) return null;
        final decodeTimer = _decodeTimer();
        final recording =
            await decodeSentence(batch, pos, data, entry.$2, decoder: decoder);
        if (session != _session || !current()) return null;
        _recordDecode(recording, decodeTimer);
        if (read.local) _localAudio[recording] = true;
        _selectedSource[recording] = read.source;
        final elapsed = timer.elapsedMilliseconds / 1000;
        _transfer = .7 * _transfer + .3 * elapsed;
        _downloadRatio = elapsed * 24000 / entry.$2;
        return recording;
      } catch (_) {
        // Unknown format, unsupported codec or missing packet. The normal
        // master and offline recovery paths remain available.
        return null;
      }
    });
  }

  Future<void> _ahead(
      AudioPlan plan,
      int pos,
      bool Function() current,
      bool Function(int)? audible,
      bool Function(int)? within,
      double rate,
      int token) async {
    var seconds = 0.0, queued = 0;
    for (final next in plan.following(pos)) {
      if (!(audible?.call(next) ?? true)) continue;
      if (!current() || token != _lookahead || !(within?.call(next) ?? true)) {
        return;
      }
      final item = await _compact(plan, next, current);
      if (item == null) return;
      seconds += item.pcm.bytes.length / 48000 / rate;
      queued++;
      if (queued >= 3 ||
          queued >= 2 && seconds >= (_transfer * 3 + 2).clamp(4, 20)) {
        return;
      }
    }
  }

  void beginPlayback() {
    _starting = true;
    cancelPackets();
    _generationPaused = false;
    _creditsExhausted = false;
    final library = store;
    if (library == null) return;
    library.refreshOnStart();
    _clips.removeWhere((key, clip) =>
        clip.mode != null ||
        clip.ready &&
            (clip.selection == null ||
                !identical(clip.selection, library.selection(key.$1.id))));
  }

  void useDevice() {
    cancelPackets();
    final clip = _active;
    if (clip != null && !clip.fallback.isCompleted) {
      clip.fallback.complete();
      clip.wake();
    }
  }

  void _update(_CloudClip clip) {
    if (identical(_active, clip)) {
      if (clip.missed) {
        observation?.annotate({
          'cache_layer': 'miss',
          'state': clip.queued ? 'queued' : 'pending',
        });
      }
      generating.value = clip.generating;
      waiting.value = clip.waiting;
    }
  }

  String _queueEstimate(int seconds) {
    final time = seconds < 60 ? '${seconds}s' : '${(seconds / 60).round()} min';
    return 'In queue · about $time';
  }

  Future<GeorgeRecording> _load(
      AudioPlan plan, int group, _CloudClip clip, Uint8List? verified) async {
    final batch = plan.groups[group];
    final positions = batch.positions
        .where((p) => switch (clip.mode) {
              'pi' => p.isEven,
              'en' => p.isOdd,
              _ => true,
            })
        .toList();
    var compact = clip.mode != null;
    GeorgeRecording decode(Uint8List data) {
      final timer = _decodeTimer();
      final end = 4 + ByteData.sublistView(data).getUint32(0);
      final times = jsonDecode(utf8.decode(data.sublist(4, end))) as List;
      final recording = GeorgeRecording.cloud(
          plan.groups[group], data.sublist(end), times);
      _recordDecode(recording, timer);
      return recording;
    }

    // Give the catalog and compatibility cache one shared head start.
    // Only read-only lookups may race local playback. A late probe must
    // never advance admission or replace the take already playing.
    final probing = Stopwatch()..start();
    Future<GeorgeRecording?> recover({Future<Object?>? before}) async {
      final library = store;
      bool eligible() =>
          !clip.started &&
          clip.partial == null &&
          clip.current() &&
          !clip.fallback.isCompleted;
      if (library == null || !eligible()) return null;

      Future<GeorgeRecording?> local() async {
        try {
          final saved = await library.savedGroup(plan.id, group);
          if (saved != null && eligible()) return decode(saved);
        } catch (_) {
          // Missing, corrupt or evicted local recording.
        }
        return null;
      }

      final GeorgeRecording? recording;
      if (before == null) {
        recording = await local();
      } else {
        if (library.offline()) return null;
        final finished = before.then<GeorgeRecording?>((_) => null);
        final remaining = const Duration(milliseconds: 500) - probing.elapsed;
        recording = await finished.timeout(
            remaining.isNegative ? Duration.zero : remaining,
            onTimeout: () =>
                eligible() ? Future.any([finished, local()]) : null);
      }
      if (recording == null || !eligible()) return null;
      clip.recovered = true;
      clip.codec = 'pcm';
      clip.missed = false;
      return recording;
    }

    try {
      if (verified != null) return decode(verified);
      Future<GeorgeRecording?> published() async {
        final library = store;
        if (library == null) return null;
        try {
          if (compact) {
            final lines = <GeorgeRecording>[];
            GeorgeRecording joinLines() {
              final joined = GeorgeRecording.join(batch, lines);
              final source = _selectedSource[lines.first];
              if (source != null && lines.every((line) =>
                  identical(_selectedSource[line], source))) {
                _selectedSource[joined] = source;
              }
              return joined;
            }
            for (final pos in positions) {
              if (!clip.current() || clip.fallback.isCompleted) return null;
              final line = await _compact(plan, pos, clip.current);
              if (line == null) break;
              clip.codec = 'opus';
              lines.add(line);
              if (lines.length == positions.length) {
                return joinLines();
              }
              if (lines.length <= 2) {
                clip.notify(joinLines());
              }
            }
          }
          final read = _playbackFetch(() => identical(clip, _active) &&
              clip.current() && !clip.fallback.isCompleted && !clip.recovered);
          final bytes = await library.group(plan.id, group, playback: read);
          if (bytes != null) {
            final recording = decode(bytes);
            if (read.local) _localAudio[recording] = true;
            _selectedSource[recording] = read.source;
            if (!clip.recovered) clip.codec = 'pcm';
            return recording;
          }
        } on http.ClientException {
          rethrow;
        } on TimeoutException {
          rethrow;
        } catch (_) {
          // A failed immutable fetch can still use the legacy cache.
        }
        if (library.offline()) throw const OfflineAudioGap();
        return null;
      }

      final lookup = published();
      final cached = await recover(before: lookup) ?? await lookup;
      if (cached != null) return cached;
      var missed = store?.selection(plan.id);
      final uri = Uri.parse('$endpoint/v1/${plan.id}/$group');
      final check = uri.replace(queryParameters: {'check': '1'});
      final elapsed = stopwatch()..start();
      String? receipt, part;
      var through = group;
      var needsProbe = true;
      // A completed preview can point to the next passage of this exact
      // performance. Always consult local and published audio first.
      final prior = _clips[(plan, group - 1)];
      final next = prior?.nextPreview;
      if (!_generationPaused && next != null && !prior!.fallback.isCompleted) {
        receipt = next.receipt;
        part = '${next.offset}-${plan.groups[group].text.length}';
        through = next.through;
        clip.missed = true;
        clip.generating = true;
        _update(clip);
      }
      var preview = OpusPreview(batch, positions);
      var received = 0;
      Uint8List? previous;
      var resume = true;
      var retried = false;
      var unknownWaits = 0;
      while (true) {
        if (!clip.current() || clip.fallback.isCompleted) {
          throw const ElevenError('Playback stopped.');
        }
        // Connectivity may change during a cache probe or a queue delay.
        // Never start a purchase or renew a receipt while local-only.
        if (store?.offline() ?? false) throw const OfflineAudioGap();
        if ((!needsProbe || receipt != null) && _generationPaused) {
          throw _pausedGap;
        }
        final foreground = identical(clip, _active);
        final canPromote = !foreground && !clip.promoted;
        // After ten minutes only a foreground listener can keep a live
        // receipt. On release, check the cache without creating another job.
        final overdue = elapsed.elapsed.inMinutes >= 10;
        if (overdue && !foreground) {
          throw const ElevenError('Prefetch timed out.');
        }
        // A scheduled next sentence can expedite an existing receipt.
        // Keep new admissions and timeouts on background rules until audible.
        final intent = foreground || (receipt != null && clip.promoted)
            ? (clip.prefetched ? 'stall' : 'start')
            : 'prefetch';
        final target = intent == 'start'
            ? uri
            : uri.replace(queryParameters: {'intent': intent});
        final ticket = receipt;
        final http.Response response;
        if (ticket == null) {
          // Never replay an admission on an ambiguous network failure.
          final request = client
              .post(needsProbe || overdue ? check : target, headers:_traceHeaders(foreground))
              .timeout(const Duration(minutes: 2));
          if (needsProbe) {
            final saved = await recover(before: request);
            if (saved != null) return saved;
          }
          response = await request;
        } else {
          final poll = Uri.parse('$endpoint/v2/wait').replace(queryParameters: {
            'intent': intent,
            if (part != null) 'part': part,
            if (compact && part != null && previous == null) ...{
              'opus': clip.mode!,
              'cursor': preview.cursor.toString(),
            },
            // Only request partial audio on a live, imminent first group.
            // A speculative prefetch waits for a complete group.
            if (part != null &&
                part.startsWith('0-') &&
                (!clip.prefetched || clip.promoted))
              'after': received.toString(),
            if (previous != null && resume) 'pcm': previous.length.toString(),
          });
          try {
            response = await client
                .post(poll, body: ticket, headers:_traceHeaders(foreground))
                .timeout(Duration(seconds: compact && part != null ? 45 : 12));
            if (!retried &&
                const {408, 500, 502, 504, 520, 522, 524}
                    .contains(response.statusCode)) {
              throw http.ClientException('Narration status unavailable', poll);
            }
          } catch (error) {
            if (retried ||
                (error is! TimeoutException &&
                    error is! http.ClientException) ||
                !clip.current() ||
                clip.fallback.isCompleted ||
                (store?.offline() ?? false)) {
              rethrow;
            }
            // One recovery per receipt. Recheck cancellation, promotion
            // and the prefetch deadline before sending the same handle.
            retried = true;
            await clip.delay(Duration(milliseconds: 300 + _jitter(400)),
                wakeOnPromotion: canPromote);
            continue;
          }
        }
        if (clip.queued && response.statusCode != 202) {
          clip.queued = false;
          _update(clip);
        }
        final held = response.statusCode == 503 || response.statusCode == 429;
        if (held && clip.current()) {
          try {
            if (jsonDecode(response.body) case {'state': 'paused', 'reason': 'credits'}) {
              _creditsExhausted = true;
            }
          } on FormatException {
            // A proxy error is not evidence that TPR ran out of credits.
          }
        }
        if (ticket != null &&
            (response.statusCode == 204 ||
                response.statusCode == 404 ||
                (needsProbe && held))) {
          // Even when an inherited job is paused, the legacy cache may
          // have this passage. Probe it without opening paid admission.
          if (held && clip.current()) _generationPaused = true;
          // Completed, expired or rolled back to a server without receipts.
          // Resolve the passage again, including any remaining split pieces.
          receipt = null;
          retried = false;
          unknownWaits = 0;
          part = null;
          through = group;
          // An inherited receipt can expire before the next passage.
          // Keep its original cache-only probe and cancellation boundary.
          if (needsProbe) {
            clip.missed = false;
            clip.generating = false;
            clip.waiting = null;
            _update(clip);
          }
          preview = OpusPreview(batch, positions);
          _sentences.removeWhere((key, _) =>
              identical(key.$1, plan) && plan.index[key.$2] == group);
          received = 0;
          previous = null;
          resume = true;
          if (response.statusCode == 204 && store != null) {
            if (!clip.current() || clip.fallback.isCompleted) {
              throw const ElevenError('Playback stopped.');
            }
            clip.generating = false;
            clip.waiting = null;
            _update(clip);
            store!.refreshAfterWait(plan.id, missed);
            final ready = await published();
            if (ready != null) return ready;
            missed = store!.selection(plan.id);
          }
          continue;
        }
        if (held) {
          // Only explicit, pre-admission holds are scoped to one passage.
          // A transport failure or ambiguous response still pauses generation.
          if (response.statusCode == 503 && ticket == null && !needsProbe) {
            try {
              final status = jsonDecode(response.body);
              if (status case {'state': 'publishing'}) {
                throw const PassageAudioGap(
                    'George’s recording is being published.');
              }
              if (status case {'state': 'uncertain'}) {
                throw const PassageAudioGap(
                    'George is unavailable for this passage.');
              }
            } on FormatException {
              // A proxy may return a non-JSON 503.
            }
          }
          // Keep V2 and legacy cache hits playable through provider holds.
          if (clip.current()) _generationPaused = true;
          if (_creditsExhausted) throw const CreditAudioGap();
          throw AudioGap('Generation is unavailable.',
              code: response.statusCode == 429 ? 'capacity' : 'unavailable');
        }
        if (overdue && ticket == null && response.statusCode != 200) {
          if (clip.current()) _generationPaused = true;
          throw const AudioGap('The wait for George ended.', code: 'timeout');
        }
        if (ticket == null && needsProbe && response.statusCode == 204) {
          // Both public lookups missed. A partial publication or a missing
          // catalog entry must not trigger a second purchase of local audio.
          final saved = await recover();
          if (saved != null) return saved;
          needsProbe = false;
          if (_generationPaused) {
            throw _pausedGap;
          }
          clip.missed = true;
          clip.generating = true;
          clip.waiting = 'Requesting George…';
          _update(clip);
          continue;
        }
        if (response.statusCode == 202) {
          if (store?.offline() ?? false) throw const OfflineAudioGap();
          clip.generating = true;
          final status =
              response.bodyBytes.isEmpty ? {} : jsonDecode(response.body);
          receipt = status['receipt'] as String?;
          if (ticket == null) {
            part = status['part'] as String?;
            final end = status['previewThrough'];
            if (end is int && end > group && end < plan.groups.length - 1) {
              through = end;
            }
          }
          final queued =
              status['state'] == 'waiting' || status['state'] == 'offered';
          final seconds = status['seconds'];
          clip.queued = queued;
          clip.waiting = queued
              ? (seconds is int && seconds > 0
                  ? _queueEstimate(seconds)
                  : 'Waiting for George…')
              : null;
          _update(clip);
          // A deep queue has no reliable ETA. Back off only on repeated
          // waits, never while offered or streaming. Spread long polls
          // across a second while staying inside the 30 s demand lease.
          if (status['state'] == 'waiting' &&
              receipt != null &&
              seconds == null) {
            unknownWaits++;
          } else {
            unknownWaits = 0;
          }
          final delay = switch (seconds) {
            _ when !queued => 1,
            int eta => (eta ~/ 4).clamp(1, 8),
            _ when unknownWaits >= 3 => 8,
            _ when unknownWaits == 2 => 5,
            _ => 3,
          };
          // Listeners joining the same job can receive identical estimates.
          // Stagger the first status check, then keep the one-second stream
          // cadence. Long waits keep their existing per-poll jitter.
          final spread = switch (receipt) {
            null => 0,
            _ when delay == 8 || unknownWaits > 0 => _jitter(1000),
            _ when ticket == null => _jitter(delay == 1 ? 500 : 1000),
            _ => 0,
          };
          await clip.delay(Duration(milliseconds: delay * 1000 - spread),
              wakeOnPromotion: canPromote && queued && receipt != null);
          continue;
        }
        if (response.statusCode != 200) {
          // An ambiguous failure must not lead to another admission. Still
          // allow saved playback and cache probes for subsequent passages.
          if (clip.current()) _generationPaused = true;
          throw const AudioGap('George is temporarily unavailable.');
        }
        var data = response.bodyBytes;
        final type = response.headers['content-type'];
        GeorgeRecording? decoded;
        clip.codec = type == 'application/x-tpr-opus' ? 'opus' : 'pcm';
        if (type == 'application/x-tpr-opus') {
          if (ticket == null || !compact || part == null) {
            throw const FormatException();
          }
          try {
            final timer = _decodeTimer();
            final (recording, after, done) =
                await preview.read(data, decoder: decoder);
            _recordDecode(recording, timer);
            if (!done) {
              received = after;
              clip.notify(recording);
              continue;
            }
            decoded = recording;
          } catch (_) {
            // Unsupported codec or invalid delta. Poll the same receipt for
            // PCM without a cursor. Never submit a replacement generation.
            compact = false;
            received = 0;
            previous = null;
            continue;
          }
        }
        if (type == 'application/x-tpr-group-delta' ||
            type == 'application/x-tpr-prefix-delta') {
          if (ticket == null || !resume) {
            throw const FormatException('Unexpected narration delta');
          }
          final restored = _resumePreview(data, previous);
          if (restored == null) {
            resume = false;
            previous = null;
            // Same receipt, same job. Request a complete copy on the next poll.
            continue;
          }
          data = restored;
        }
        if (ticket != null &&
            (type == 'application/x-tpr-prefix' ||
                type == 'application/x-tpr-prefix-delta')) {
          if (data.length <= received) {
            throw const FormatException('Repeated audio prefix');
          }
          received = data.length;
          final end = 4 + ByteData.sublistView(data).getUint32(0);
          final times = jsonDecode(utf8.decode(data.sublist(4, end))) as List;
          previous = Uint8List.sublistView(data, end);
          final partial =
              GeorgeRecording.prefix(plan.groups[group], previous, times);
          if (partial.bounds.isNotEmpty) clip.notify(partial);
          continue;
        }
        final recording = decoded ?? decode(data);
        if (ticket != null && part != null && group < through) {
          final offset = int.tryParse(part.split('-').first);
          if (offset != null &&
              offset >= 0 &&
              part == '$offset-${plan.groups[group].text.length}') {
            clip.nextPreview = (
              receipt: ticket,
              offset: offset + plan.groups[group].text.length + 2,
              through: through
            );
          }
        }
        // Receipt audio is provisional until the full take validates.
        if (ticket == null) {
          unawaited(store?.rememberPlayback(plan.id, group, data));
        }
        return recording;
      }
    } catch (error) {
      if (error is ElevenError && error is! AudioGap) rethrow;
      if (!clip.current() || clip.fallback.isCompleted) {
        throw const ElevenError('Playback stopped.');
      }
      final library = store;
      final lost = library?.disconnected(error) ?? false;
      if (!lost && error is! AudioGap) _generationPaused = true;
      // Never splice a different performance into a playing prefix. Keep
      // explicit downloads separate from the current online selection.
      final saved = await recover();
      if (saved != null) return saved;
      if (lost) throw const OfflineAudioGap();
      if (error is AudioGap) rethrow;
      throw AudioGap('George is temporarily unavailable.',
          code: switch (error) {
            TimeoutException() => 'timeout',
            http.ClientException() => 'network',
            FormatException() => 'decode',
            _ => 'unavailable',
          });
    }
  }

  _CloudClip _get(AudioPlan plan, int group, bool Function() current,
      {Uint8List? verified,
      bool prefetch = false,
      bool Function(int)? audible}) {
    final key = (plan, group);
    final existing = _clips[key];
    String? mode;
    if (store?.compact == true && verified == null) {
      final selected = plan.groups[group].positions
          .where((p) => audible?.call(p) ?? true)
          .toList();
      mode = selected.every((p) => p.isEven)
          ? 'pi'
          : selected.every((p) => p.isOdd)
              ? 'en'
              : 'both';
    }
    if (existing != null &&
        (existing.mode == null || existing.mode == mode) &&
        !existing.fallback.isCompleted) {
      existing.current = current;
      return existing;
    }
    while (_clips.length >= 5) {
      _clips.remove(_clips.keys.first);
    }
    final clip = _clips[key] = _CloudClip()
      ..mode = mode
      ..current = current
      ..prefetched = prefetch;
    final timer = Stopwatch()..start();
    clip.audio = _load(plan, group, clip, verified);
    unawaited(clip.audio.then<void>((result) {
      clip.notify(result, done: true);
      if (!clip.generating && verified == null) {
        _networkSeconds =
            .7 * _networkSeconds + .3 * timer.elapsedMilliseconds / 1000;
      }
      clip.waiting = null;
      clip.selection = clip.recovered ? null : store?.selection(plan.id);
      clip.ready = true;
      clip.generating = false;
    }, onError: (Object error) {
      clip.notify(null, done: true);
      if (identical(_clips[key], clip)) _clips.remove(key);
    }));
    return clip;
  }

  // Only use the current or already-prefetching group. Looking ahead must
  // never trigger another synthesis request or change the loading indicator.
  Future<SpeechPcm?> bufferedSentence(AudioPlan plan, int position,
      {bool imminent = false, bool Function(int)? audible}) async {
    final pending = _sentences[(plan, position)];
    if (pending != null) {
      final sentence = await pending;
      if (sentence != null &&
          identical(_sentences[(plan, position)], pending)) {
        return sentence.sentence(position);
      }
    }
    final key = (plan, plan.index[position]);
    final clip = _clips[key];
    if (clip == null) return null;
    try {
      // Web Audio asks once, at the start of the preceding sentence.
      // Let an in-flight prefetch join the schedule while it still can.
      if (imminent && clip.current()) clip.promote();
      final recording = await clip.at(position, audible: audible);
      if (!identical(_clips[key], clip) ||
          clip.fallback.isCompleted ||
          !clip.current()) {
        return null;
      }
      return recording.bounds.containsKey(position)
          ? recording.sentence(position)
          : null;
    } on ElevenError {
      return null; // Foreground playback handles retries and device fallback.
    }
  }

  Future<GeorgeRecording> playFrom(
      AudioPlan plan, int position, bool Function() current,
      {bool Function(int)? audible,
      bool Function(int)? withinPlayback,
      double rate = 1,
      PlaybackTotals? totals,
      bool prefetch = true}) async {
    observedCache = 'unknown';
    observedCodec = null;
    final loading = Stopwatch()..start();
    final i = plan.index[position]!;
    if (store?.compact == true && !_clips.containsKey((plan, i))) {
      final token = ++_lookahead;
      final opening = _opening = Completer<void>();
      bool valid() => token == _lookahead && current();
      try {
        final compact = await Future.any<GeorgeRecording?>([
          _compact(plan, position, valid, foreground: true),
          opening.future.then<GeorgeRecording?>((_) => null),
        ]);
        if (!valid()) throw const ElevenError('Skipped the wait.', code: 'interrupted');
        if (compact != null) {
          observedCodec = 'opus';
          observedCache = _localAudio[compact] == true ? 'local' : 'hit';
          observation?.annotate(
              {'state': 'ready', 'cache_layer': observedCache, 'codec': 'opus',
                ...?_selectedSource[compact],
                if (_decodeTimes[compact] case final int ms) 'decode_ms': ms});
          if (prefetch) {
            // Estimate whether either of the next two responses will arrive
            // late. Start those requests immediately and wait only for the
            // projected deficit. Never wait for a missing or muted line.
            var delay = Duration.zero;
            if (_starting && _downloadRatio > 0.05) {
              final seconds = <double>[];
              for (final next in plan.following(position)) {
                if (!(audible?.call(next) ?? true)) continue;
                if (!(withinPlayback?.call(next) ?? true)) break;
                final group = plan.index[next]!;
                final entry = await store!.sentence(plan.id, group,
                    plan.groups[group].positions.toList().indexOf(next));
                if (entry == null) break;
                seconds.add(entry.$2 / 24000);
                if (seconds.length == 2) break;
              }
              delay = openingDelay(compact.pcm.bytes.length / 48000, seconds,
                  _downloadRatio, rate);
            }
            if (!valid()) throw const ElevenError('Skipped the wait.', code: 'interrupted');
            final ahead = _ahead(
                plan, position, current, audible, withinPlayback, rate, token);
            if (delay > Duration.zero) {
              await Future.any([ahead, opening.future])
                  .timeout(delay, onTimeout: () {});
            } else {
              unawaited(ahead);
            }
            if (!valid()) throw const ElevenError('Skipped the wait.', code: 'interrupted');
            _starting = false;
            totals?.ready(cached: true, waitMs: loading.elapsedMilliseconds);
          }
          if (current()) unawaited(store?.listened(plan.id, i));
          return compact;
        }
      } finally {
        if (identical(_opening, opening)) _opening = null;
      }
    }
    // A prefetch may already be generating when playback catches up.
    final clip = _active = _get(plan, i, current, audible: audible);
    clip.promote();
    _update(clip);
    try {
      final recording = await Future.any<GeorgeRecording>([
        clip.at(position,
            audible: (pos) =>
                (audible?.call(pos) ?? true) &&
                (withinPlayback?.call(pos) ?? true),
            rate: rate),
        clip.fallback.future.then<GeorgeRecording>(
            (_) => throw const ElevenError('Skipped the wait.', code: 'interrupted'))
      ]);
      if (current()) {
        observedCache = clip.recovered || _localAudio[recording] == true
            ? 'local' : clip.missed ? 'miss' : 'hit';
        observedCodec = clip.codec;
        observation?.annotate({
          'state': 'ready',
          'cache_layer': observedCache,
          ...?_selectedSource[recording],
          if (_decodeTimes[recording] case final int ms) 'decode_ms': ms,
          if (observedCodec != null) 'codec': observedCodec!,
        });
      }
      clip.started = true;
      if (current()) unawaited(store?.listened(plan.id, i));
      if (current() && prefetch) {
        // Finishing a cold prefetch early avoids a stall, but its first
        // play still needed generation. Only later plays reuse those bytes.
        totals?.ready(
            cached: !clip.missed, waitMs: loading.elapsedMilliseconds);
        if (clip.finished) {
          clip.missed = false;
          unawaited(_buffer(plan, i, position, recording, current, audible,
              withinPlayback, rate));
        } else if (!clip.bufferingAfterPrefix) {
          clip.bufferingAfterPrefix = true;
          unawaited(clip.audio.then<void>((full) {
            if (current() && !clip.fallback.isCompleted) {
              unawaited(_buffer(plan, i, position, full, current, audible,
                  withinPlayback, rate));
            }
          }, onError: (Object _) {}));
        }
      }
      return recording;
    } finally {
      if (identical(_active, clip)) {
        _active = null;
        generating.value = false;
        waiting.value = null;
      }
    }
  }

  // Only the next audible group may create demand. Additional groups
  // may come from verified recordings only, up to the playback time target.
  Future<void> _buffer(
      AudioPlan plan,
      int i,
      int position,
      GeorgeRecording first,
      bool Function() current,
      bool Function(int)? audible,
      bool Function(int)? withinPlayback,
      double rate) async {
    final target = (_networkSeconds * 4 + 8).clamp(12, 50);
    var buffered = 0.0;
    void count(GeorgeRecording item) {
      for (final entry in item.bounds.entries) {
        if (entry.key >= position && (audible?.call(entry.key) ?? true)) {
          buffered += (entry.value.$2 - entry.value.$1) / SpeechPcm.hz / rate;
        }
      }
    }

    count(first);
    var ahead = 0;
    for (var j = i + 1; j < plan.groups.length && ahead < 3 && current(); j++) {
      if (ahead > 0 && (buffered >= target || store == null)) return;
      final next = plan.groups[j].positions
          .where((pos) => audible?.call(pos) ?? true)
          .firstOrNull;
      if (next == null) continue;
      // The reader can enable a section loop while a cache probe or queue
      // wait is pending. Recheck before submitting or renewing demand.
      bool wanted() => current() && (withinPlayback?.call(next) ?? true);
      if (!wanted()) return;
      Uint8List? verified;
      if (ahead > 0) {
        final existing = _clips[(plan, j)];
        if (existing != null && !existing.fallback.isCompleted) {
          try {
            count(await existing.audio);
            ahead++;
            continue;
          } on ElevenError {
            return;
          }
        }
        try {
          if (store!.compact && await store!.sentence(plan.id, j, 0) != null) {
            await _compact(plan, next, wanted);
            return;
          }
          verified = await store!.group(plan.id, j);
          if (verified == null || !wanted()) return;
        } catch (_) {
          return;
        }
      }
      try {
        final item = await _get(plan, j, wanted,
                audible: audible, verified: verified, prefetch: true)
            .audio;
        count(item);
        ahead++;
      } on ElevenError {
        return;
      }
    }
  }
}

/// One play invocation. Only aggregate counters leave this instance, never
/// edition keys, passage addresses, positions, language or a listener ID.
class PlaybackTotals {
  final CloudAudio audio;
  final bool Function() enabled;
  PlaybackTotals(this.audio, this.enabled);
  final _values = List<int>.filled(8, 0);
  bool _started = false;
  bool _cached = false;
  void ready({required bool cached, required int waitMs}) {
    _cached = cached;
    if (!_started) {
      _values[2] = 1;
      _values[3] = waitMs.clamp(0, 600000);
      _started = true;
    } else {
      _values[4]++;
      if (waitMs > 250) {
        _values[5]++;
        _values[6] = (_values[6] + waitMs).clamp(0, 600000);
      }
    }
    if (_values[4] >= 256) flush();
  }

  // A loop within the same group never calls ready() again. If the loop
  // changes groups, ready() supplies the new group's actual cache status.
  void replay() => _cached = true;

  void completed(int ms) {
    _values[0] += ms;
    if (_cached) _values[1] += ms;
    if (_values[0] >= 60000) flush();
  }

  void fallback() {
    _values[7] = 1;
    flush();
  }

  void flush() {
    if (_values.every((x) => x == 0)) return;
    final payload = jsonEncode(_values);
    _values.fillRange(0, 8, 0);
    if (enabled() && audio.store?.offline() == false) unawaited(_send(payload));
  }

  Future<void> _send(String payload) async {
    try {
      await audio.client
          .post(Uri.parse('${audio.endpoint}/v2/metrics'), body: payload)
          .timeout(const Duration(seconds: 5));
    } catch (_) {
      // No persistent outbox or retries for optional reports.
    }
  }
}

/// A playback lease is independent of analytics and has no stable user ID.
class ListeningWindow {
  final CloudAudio audio;
  final AudioPlan plan;
  final String session;
  ListeningWindow(this.audio, this.plan)
      : session = base64Url.encode(List.generate(18, (_) => _random.nextInt(256)));
  static final _random = Random.secure();
  int _sequence = 0;
  double elapsed = 0, _last = -15;
  int? _group;
  bool _closed = false;

  static int horizon(double seconds) =>
      seconds >= 600 ? 300 : seconds >= 120 ? 180 : seconds >= 30 ? 120 : 60;

  void advance(int position, double delta, double into, GeorgeRecording recording,
      double? pali, double? english, int? boundary) {
    if (_closed || audio.cacheOnly || delta <= 0) return;
    final group = plan.index[position]!;
    final old = horizon(elapsed);
    elapsed += delta;
    final target = horizon(elapsed);
    if (_group == group && elapsed - _last < 15 && old == target) return;
    _group = group;
    _last = elapsed;
    final ahead = <List<int>>[];
    double seconds = 0;
    // Use known sentence timings, then estimate from text for missing audio.
    for (int i=group; i<plan.groups.length && i<group+96 && seconds<target; i++) {
      final batch = plan.groups[i];
      bool included = false;
      for (final pos in batch.positions) {
        if (pos < position || boundary != null && pos >= boundary) continue;
        final speed = pos.isEven ? pali : english;
        if (speed == null || speed <= 0) continue;
        if (!included) ahead.add([i, seconds.floor()]);
        included = true;
        final bounds = recording.batch == batch ? recording.bounds[pos] : null;
        final duration = bounds == null ? batch.estimatedSeconds(pos) :
            (bounds.$2 - bounds.$1) / SpeechPcm.hz;
        seconds += (duration - (pos == position ? into : 0)).clamp(0, double.infinity) / speed;
      }
      if (boundary != null && batch.last >= boundary) break;
    }
    if (ahead.isEmpty) return;
    unawaited(_send({'groups':ahead,'elapsed':elapsed.floor(),
      'script':audio._selectedSource[recording]?['script']}));
  }

  void close() {
    if (!_closed && _sequence > 0) unawaited(_send({'stop':true}));
    _closed = true;
  }

  Future<void> _send(Map<String,dynamic> payload) async {
    try {
      await audio.client.post(Uri.parse('${audio.endpoint}/v2/window/${plan.id}'),
        body: jsonEncode({'session':session,'seq':++_sequence,...payload}))
        .timeout(const Duration(seconds: 8));
    } catch (_) { /* Interactive playback works without speculation. */ }
  }
}
