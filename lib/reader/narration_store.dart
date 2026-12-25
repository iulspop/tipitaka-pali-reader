import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;

import 'compact_audio.dart';
import 'eleven.dart' show GeorgeBatch;
import 'pack_cache_io.dart' if (dart.library.js_interop) 'pack_cache_web.dart';

typedef _Asset = ({Uint8List bytes, bool saved, bool local});

/// One playback read. Resolve the trace after local lookup so a cancelled
/// play or revoked preference cannot attach a stale header to a later GET.
class PlaybackFetch {
  PlaybackFetch([this.trace]);
  final Map<String, String>? Function()? trace;
  bool local = false;
  Map<String, String>? source;
}

/// Resolves catalog assets and local copies of previous playback. Only explicit playback feedback can schedule an upgrade.
class NarrationStore {
  final String endpoint;
  final http.Client client;
  final bool compact;
  final bool Function() _offline;
  DateTime? _retryAt;
  final Future<PackCache> Function()? open;
  final DateTime Function() now;
  final _plans =
      <String, ({DateTime checked, bool offline, Future<List?> rows})>{};
  final _pending = <String, Future<_Asset>>{};
  NarrationStore(this.endpoint, this.client, this._offline,
      {this.compact = false,
      this.open = PackCache.open,
      this.now = DateTime.now});

  bool offline() => _offline() || (_retryAt?.isAfter(now()) ?? false);

  // The OS may lose connectivity without a change to the reader preference.
  // Resolve the saved edition for a short interval, then probe on demand.
  bool disconnected(Object error) {
    if (error is! http.ClientException && error is! TimeoutException) {
      return false;
    }
    // When the browser already reports an outage, a subsequent online
    // signal should enable the next playback immediately.
    _retryAt = _offline() ? null : now().add(const Duration(seconds: 30));
    return true;
  }

  Future<Uint8List?> _read(String key) async {
    final open = this.open;
    if (open == null) return null;
    try {
      return await (await open()).read('audio-$key');
    } catch (_) {
      return null;
    }
  }

  Future<bool> _save(String key, Uint8List bytes,
      {bool required = false}) async {
    final open = this.open;
    if (open == null) {
      if (required) throw StateError('Offline audio is disabled');
      return false;
    }
    try {
      await (await open()).put('audio-$key', bytes);
      return true;
    } catch (_) {
      if (required) rethrow;
      return false;
    }
  }

  static final _digest = RegExp(r'^[a-f0-9]{64}$');

  Future<Uint8List?> _verifiedCopy(String digest) async {
    if (!_digest.hasMatch(digest)) {
      throw const FormatException();
    }
    final data = await _read(digest);
    return data != null && sha256.convert(data).toString() == digest
        ? data
        : null;
  }

  Future<_Asset> _fetch(String digest,
      {Completer<void>? abort,
      int samples = 0,
      PlaybackFetch? playback}) async {
    final data = await _verifiedCopy(digest);
    if (data != null) return (bytes: data, saved: true, local: true);
    if (offline()) throw StateError('Audio not downloaded');
    final uri = Uri.parse('$endpoint/v2/assets/$digest');
    Future<http.StreamedResponse> send(Map<String, String>? headers) {
      if (abort?.isCompleted == true) throw http.RequestAbortedException(uri);
      final request = abort == null
          ? http.Request('GET', uri)
          : http.AbortableRequest('GET', uri, abortTrigger: abort.future);
      if (headers != null) request.headers.addAll(headers);
      return client.send(request);
    }

    Future<http.StreamedResponse> receive() async {
      final headers = playback?.trace?.call();
      try {
        return await send(headers);
      } on http.RequestAbortedException {
        rethrow;
      } on http.ClientException {
        // Some browsers reject a cross-origin tracing preflight. Only an
        // immutable read can retry without the header, within the same timeout.
        if (headers == null || offline()) rethrow;
        return send(null);
      }
    }

    // Allow a long sentence to arrive at roughly real time plus jitter.
    final r = await receive()
        .then(http.Response.fromStream)
        .timeout(Duration(seconds: 15 + (samples ~/ 24000).clamp(0, 105)),
            onTimeout: () {
      if (abort != null && !abort.isCompleted) abort.complete();
      throw TimeoutException('Audio transfer timed out');
    });
    if (r.statusCode != 200 ||
        sha256.convert(r.bodyBytes).toString() != digest) {
      throw const FormatException();
    }
    return (
      bytes: r.bodyBytes,
      saved: await _save(digest, r.bodyBytes),
      local: false
    );
  }

  Future<_Asset> _asset(String id, [PlaybackFetch? playback]) =>
      _pending.putIfAbsent(
          id,
          () => _fetch(id, playback: playback).whenComplete(() {
                _pending.remove(id);
              }));

  // Only the explicit cloud player calls this with a starting position.
  // Status reads are side-effect free and stop when the details view closes.
  Future<String?> completion(String id, {int? start}) async {
    for (int attempt = 0; attempt < (start == null ? 1 : 3); attempt++) {
      if (offline()) return null;
      try {
        final path = '$endpoint/v2/completion/$id';
        final response = await (start == null
                ? client.get(Uri.parse(path))
                : client.post(Uri.parse('$path/$start')))
            .timeout(const Duration(seconds: 5));
        if (response.statusCode == 429) return 'Recording request deferred';
        if (response.statusCode >= 500) throw const FormatException();
        if (response.statusCode != 200) return null;
        final data = jsonDecode(response.body) as Map;
        return switch (data['state']) {
          'ready' => 'Ready · All passages recorded',
          'queued' => 'Preparing upcoming passages',
          'blocked' || 'paused' || 'waiting' => 'Recording waiting to resume',
          'encoding' ||
          'verifying' =>
            'Preparing audio · ${data['verified']} of ${data['total']} verified',
          'recording' =>
            "${data['upgrade'] == true ? 'Updating' : 'Recording'} · ${data['published']} of ${data['total']} passages.",
          _ => null
        };
      } catch (_) {
        if (start != null && attempt < 2) {
          await Future<void>.delayed(Duration(seconds: 1 << attempt));
        }
      }
    }
    return start == null ? null : 'Recording request unconfirmed';
  }

  // Key by the selected row itself. Pinned rows keep their origin across
  // refreshes. Offline indexes without a live version check stay unclassified.
  final _sources = Expando<Map<String, String>>();
  final _legacy = Expando<Set<int>>();
  final _heard = <(String, int)>{};
  final _pinned = <String, List>{};

  // Called only after a foreground play request has obtained playable audio.
  // Fetching a manifest, downloading, or prefetching cannot enqueue upgrades.
  Future<void> listened(String plan, int group) async {
    if (offline()) return;
    final selected = _plans[plan];
    if (selected == null) return;
    final rows = await selected.rows;
    if (rows == null || selected != _plans[plan] || offline()) return;
    _pinned[plan] = rows;
    if (_legacy[rows]?.contains(group) != true || !_heard.add((plan, group))) {
      return;
    }
    try {
      await client
          .post(Uri.parse('$endpoint/v2/listened/$plan/$group'))
          .timeout(const Duration(seconds: 3));
    } catch (_) {
      // Background demand must never disrupt playback.
    }
  }

  Future<List?> _resolve(String plan) async {
    final key = 'plan-$plan';
    if (!offline()) {
      try {
        final r = await client
            .get(Uri.parse(
                '$endpoint/v2/documents/$plan?layers=1${compact ? '&audio=opus' : ''}'))
            .timeout(const Duration(seconds: 3));
        if (r.statusCode == 404) return null;
        if (r.statusCode == 200) {
          final response = jsonDecode(r.body) as Map;
          final ids = [
            response['manifest'] as String,
            ...?response['fallbacks'] as List?
          ];
          final scripts = response['scripts'];
          List? rows;
          final legacy = <int>{};
          for (var n = 0; n < ids.length; n++) {
            if (rows != null && rows.every((row) => row.isNotEmpty)) break;
            try {
              final bytes = (await _asset(ids[n] as String)).bytes;
              final map = jsonDecode(utf8.decode(bytes));
              if (map['version'] != 2 || map['edition'] != plan) continue;
              final next = map['entries'] as List;
              if (next.any((r) => r is! List)) continue;
              rows ??= List.generate(next.length, (_) => []);
              if (next.length != rows.length) continue;
              final older = n > 0 || response['legacy'] == true;
              final source = {
                'freshness': older ? 'legacy' : 'current',
                if (scripts is List && scripts.length == ids.length &&
                    (scripts[n] == 'kannada' || scripts[n] == 'roman'))
                  'script': scripts[n] as String,
              };
              for (var i = 0; i < next.length; i++) {
                if (rows[i].isNotEmpty || next[i].isEmpty) continue;
                rows[i] = next[i];
                _sources[next[i]] = source;
                if (older) legacy.add(i);
              }
            } catch (_) {
              if (n + 1 == ids.length && rows == null) rethrow;
            }
          }
          if (rows == null) throw const FormatException();
          final pinned = _pinned[plan];
          if (pinned != null && pinned.length == rows.length) {
            for (var i = 0; i < rows.length; i++) {
              if (pinned[i].isEmpty) continue;
              if (_legacy[pinned]?.contains(i) == true && rows[i].isNotEmpty && !legacy.contains(i)) continue;
              rows[i] = pinned[i];
              if (_legacy[pinned]?.contains(i) == true) {
                legacy.add(i);
              } else {
                legacy.remove(i);
              }
            }
          }
          _legacy[rows] = legacy;
          await _save(
              key,
              utf8.encode(jsonEncode(
                  {'version': 2, 'edition': plan, 'entries': rows})));
          return rows;
        }
      } catch (error) {
        disconnected(error);
      }
    }
    return await _localEntries(plan, 'download-$plan') ??
        await _localEntries(plan, key);
  }

  Future<List?> _localEntries(String plan, String key) async {
    final bytes = await _read(key);
    if (bytes == null) return null;
    try {
      final map = jsonDecode(utf8.decode(bytes));
      if (map
          case {
            'version': 2,
            'edition': String edition,
            'entries': List entries
          } when edition == plan) {
        return entries;
      }
    } on FormatException {
      // An unreadable local index can be replaced by a fresh download.
    }
    return null;
  }

  // Leave the current take alone while the reader is playing. At the
  // next start, recheck old pointers and retain immutable assets on disk.
  static const _maxAge = Duration(seconds: 30);
  void refreshOnStart() {
    for (final plan in _pinned.keys) {
      if (_legacy[_pinned[plan]!]?.isNotEmpty == true) _plans.remove(plan);
    }
    _pinned.clear();
    _heard.clear();
    final time = now();
    final local = offline();
    _plans.removeWhere((_, plan) =>
        plan.offline != local ||
        (!local && time.difference(plan.checked) >= _maxAge));
  }

  // Download, eviction and a refreshed gap can also replace the plan.
  Object? selection(String plan) => _plans[plan]?.rows;

  // A completed receipt can publish several groups at once. Only invalidate
  // the selection that missed, so concurrent completions share the new lookup.
  void refreshAfterWait(String plan, Object? missed) {
    if (missed != null && identical(selection(plan), missed)) {
      _plans.remove(plan);
    }
  }

  Future<List?> _entries(String plan, {int? index}) async {
    final prior = _plans[plan];
    if (prior != null && prior.offline != offline()) {
      _plans.remove(plan);
    } else if (prior != null) {
      final rows = await prior.rows;
      final available = index != null &&
          rows != null &&
          index < rows.length &&
          rows[index].isNotEmpty;
      // A publication can complete while this document is still open.
      // Recheck gaps on demand, sharing the refresh across concurrent reads.
      if (offline() ||
          (available && _legacy[rows]?.contains(index) != true) ||
          (!prior.offline && now().difference(prior.checked) < _maxAge)) {
        return rows;
      }
      if (_plans[plan] == prior) _plans.remove(plan);
    }
    if (_plans.length >= 8 && !_plans.containsKey(plan)) {
      _plans.remove(_plans.keys.first);
    }
    return _plans
        .putIfAbsent(plan,
            () => (checked: now(), offline: offline(), rows: _resolve(plan)))
        .rows;
  }

  // Playback can arrive before publication. Commit the pointer last and
  // keep it separate from approved manifests and explicit downloads.
  Future<void> rememberPlayback(String plan, int index, Uint8List bytes) async {
    if (open == null) return;
    try {
      final id = sha256.convert(bytes).toString();
      await _save(id, bytes, required: true);
      await _save('played-$plan-$index', utf8.encode(id));
    } catch (_) {
      // Storage pressure must never interrupt playback.
    }
  }

  Future<Uint8List?> _fromPointer(String key) async {
    final pointer = await _read(key);
    if (pointer == null || pointer.length != 64) return null;
    final id = String.fromCharCodes(pointer);
    return _digest.hasMatch(id) ? _verifiedCopy(id) : null;
  }

  // An interrupted download may have fetched a reusable take that isn't
  // listed in either local manifest. Prefer the listener's last played take.
  Future<Uint8List?> _fallback(String plan, int index) async =>
      await _fromPointer('played-$plan-$index') ??
      await _fromPointer('borrowed-$plan-$index');

  Future<Uint8List?> _indexedGroup(String plan, int index, String key) async {
    final rows = await _localEntries(plan, key);
    if (rows != null && index < rows.length) {
      if (rows[index] case [{'asset': String id}, ...]) {
        if (_digest.hasMatch(id)) return _verifiedCopy(id);
      }
    }
    return null;
  }

  Future<Uint8List?> downloadedGroup(String plan, int index) =>
      _indexedGroup(plan, index, 'download-$plan');

  // Recovery is local only. A broken download must not hide a later
  // verified playback of this exact edition and group.
  Future<Uint8List?> savedGroup(String plan, int index) async =>
      await downloadedGroup(plan, index) ??
      await _indexedGroup(plan, index, 'plan-$plan') ??
      await _fallback(plan, index);

  Future<(String, int)?> sentence(String plan, int group, int ordinal,
      {PlaybackFetch? playback}) async {
    if (!compact) return null;
    final rows = await _entries(plan, index: group);
    if (rows == null || group >= rows.length) return null;
    if (rows[group] case [{'opus': List packets}, ...]) {
      if (ordinal < 0 || ordinal >= packets.length) return null;
      if (packets[ordinal] case [String digest, int count]) {
        if (_digest.hasMatch(digest) && count >= 480) {
          playback?.source = _sources[rows[group]];
          return (digest, count);
        }
      }
    }
    return null;
  }

  // CloudAudio coalesces these within a playback session. Never share a
  // cancelled HTTP future with the next seek or an explicit download.
  Future<Uint8List> packet(String digest, int samples, Completer<void> abort,
      {PlaybackFetch? playback}) async {
    final asset = await _fetch(digest,
        abort: abort, samples: samples, playback: playback);
    playback?.local = asset.local;
    return asset.bytes;
  }

  Future<Uint8List?> group(String plan, int index,
      {PlaybackFetch? playback}) async {
    final rows = await _entries(plan, index: index);
    if (rows == null || index >= rows.length || rows[index].isEmpty) {
      playback?.local = offline();
      // A newer listening session may have cached a passage after a partial
      // download. Only consult those local bytes while disconnected.
      if (offline() && rows != null && index < rows.length) {
        final recent = await _localEntries(plan, 'plan-$plan');
        if (recent != null && recent.length == rows.length) {
          if (recent[index] case [{'asset': String id}, ...]) {
            if (_digest.hasMatch(id)) {
              final bytes = await _verifiedCopy(id);
              if (bytes != null) return bytes;
            }
          }
        }
      }
      return offline() ? _fallback(plan, index) : null;
    }
    final id = rows[index].first['asset'] as String;
    final asset = await _asset(id, playback);
    playback?.source = _sources[rows[index]];
    playback?.local = asset.local;
    // The next catalog refresh can replace this row with a gap. Retain
    // the exact group independently, just as for compatibility playback.
    // Never replace a good pointer with a take that did not fit on disk.
    if (asset.saved && !offline()) {
      await _save('played-$plan-$index', utf8.encode(id));
    }
    return asset.bytes;
  }

  // A download never contacts the generation endpoint. The catalog lookup
  // supplies only immutable assets and the current edition always wins.
  Future<bool> _fillPage(String plan, List rows, int start) async {
    final end = (start + 64).clamp(0, rows.length);
    if (rows.getRange(start, end).every((row) => row.isNotEmpty)) return true;
    if (offline()) throw StateError('Download interrupted');
    final r = await client
        .get(Uri.parse('$endpoint/v2/reuse/$plan/${start ~/ 64}'))
        .timeout(const Duration(seconds: 15));
    if (r.statusCode == 404) {
      return false; // An older server can still supply published groups.
    }
    if (r.statusCode != 200) throw StateError('Lookup unavailable');
    final page = jsonDecode(r.body);
    final ids = page['assets'] as List;
    if (page['edition'] != plan ||
        page['total'] != rows.length ||
        page['start'] != start ||
        ids.length != end - start) {
      throw const FormatException();
    }
    for (var i = start; i < end; i++) {
      final id = ids[i - start];
      if (rows[i].isEmpty && id != null) {
        rows[i] = [
          {'asset': id as String}
        ];
      }
    }
    return true;
  }

  // Confirm that this browser can actually play each packet before making
  // an offline promise. Unsupported codecs use the existing master path.
  Future<bool> _savePackets(
      List packets, GeorgeBatch batch, OpusDecoder? decoder,
      {bool localOnly = false}) async {
    final positions = batch.positions.toList();
    if (packets.isEmpty || packets.length != positions.length) return false;
    for (var i = 0; i < packets.length; i++) {
      if (packets[i] case [String id, int samples]) {
        if (!_digest.hasMatch(id) || samples < 480 || samples > 2880000) {
          return false;
        }
        final bytes = localOnly
            ? await _verifiedCopy(id)
            : await packet(id, samples, Completer<void>());
        if (bytes == null) return false;
        try {
          await decodeSentence(batch, positions[i], bytes, samples,
              decoder: decoder);
        } catch (_) {
          return false;
        }
        if (!localOnly && await _verifiedCopy(id) == null) {
          throw StateError('Storage unavailable');
        }
      } else {
        return false;
      }
    }
    return true;
  }

  Future<(int, int)> download(String plan,
      {int? groupCount,
      List<GeorgeBatch>? batches,
      OpusDecoder? decoder}) async {
    // An explicit download is also a user-initiated retry.
    _retryAt = null;
    _plans.remove(plan);
    final published = await _entries(plan);
    if (!_offline() && offline()) throw StateError('Download interrupted');
    final total = groupCount ?? published?.length ?? 0;
    if (batches != null && batches.length != total) {
      throw const FormatException();
    }
    if (published != null && published.length != total) {
      throw const FormatException();
    }
    final rows = List<dynamic>.generate(total, (i) => published?[i] ?? []);
    var checkReuse = !offline() && groupCount != null;
    // A server rollback or partial catalog can omit earlier selections.
    // Keep them only in the offline index, never fetch a withdrawn take.
    final prior = rows.any((row) => row.isEmpty)
        ? await _localEntries(plan, 'download-$plan')
        : null;
    var saved = 0;
    for (var i = 0; i < total; i++) {
      // Finish one page before requesting the next. A later lookup failure
      // must not prevent playback of earlier verified groups.
      if (checkReuse && i % 64 == 0) {
        checkReuse = await _fillPage(plan, rows, i);
      }
      final row = rows[i];
      if (row.isEmpty) {
        if (prior == null || prior.length != total) continue;
        if (prior[i] case [{'opus': List packets}, ...]
            when compact && batches != null) {
          if (await _savePackets(packets, batches[i], decoder,
              localOnly: true)) {
            rows[i] = prior[i];
            saved++;
            continue;
          }
        }
        if (prior[i] case [{'asset': String id}, ...]) {
          if (_digest.hasMatch(id) && await _verifiedCopy(id) != null) {
            rows[i] = [
              {'asset': id}
            ];
            saved++;
          }
        }
        continue;
      }
      if (row case [{'opus': List packets}, ...]
          when compact && batches != null) {
        if (await _savePackets(packets, batches[i], decoder)) {
          saved++;
          continue;
        }
      }
      final id = row.first['asset'] as String;
      final bytes = (await _asset(id)).bytes;
      if (await _verifiedCopy(id) == null) {
        await _save(id, bytes, required: true);
        if (await _verifiedCopy(id) == null) {
          throw StateError('Storage unavailable');
        }
      }
      if (published == null || published[i].isEmpty) {
        // Recovery only. A committed download always wins. Failure to save
        // this optional pointer cannot invalidate a successful full download.
        await _save('borrowed-$plan-$i', utf8.encode(id));
      }
      saved++;
    }
    // Publishing this separate local index is the commit point. An online
    // refresh or incomplete replacement cannot strand the previous download.
    if (saved > 0) {
      final index = utf8
          .encode(jsonEncode({'version': 2, 'edition': plan, 'entries': rows}));
      await _save('download-$plan', index, required: true);
      _plans.remove(plan);
    }
    return (saved, total);
  }
}
