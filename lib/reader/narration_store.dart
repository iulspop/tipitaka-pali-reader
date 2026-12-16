import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;

import 'pack_cache_io.dart' if (dart.library.js_interop) 'pack_cache_web.dart';

/// Resolves approved assets only. No operation here can initiate synthesis.
class NarrationStore {
  final String endpoint;
  final http.Client client;
  final bool Function() offline;
  final Future<PackCache> Function() open;
  final DateTime Function() now;
  final _plans =
      <String, ({DateTime checked, bool offline, Future<List?> rows})>{};
  final _pending = <String, Future<Uint8List>>{};
  NarrationStore(this.endpoint, this.client, this.offline,
      {this.open = PackCache.open, this.now = DateTime.now});

  Future<Uint8List?> _read(String key) async {
    try {
      return await (await open()).read('audio-$key');
    } catch (_) {
      return null;
    }
  }

  Future<void> _save(String key, Uint8List bytes,
      {bool required = false}) async {
    try {
      await (await open()).put('audio-$key', bytes);
    } catch (_) {
      if (required) rethrow;
    }
  }

  Future<Uint8List> _fetch(String digest) async {
    if (!RegExp(r'^[a-f0-9]{64}$').hasMatch(digest)) {
      throw const FormatException();
    }
    final data = await _read(digest);
    if (data != null && sha256.convert(data).toString() == digest) return data;
    if (offline()) throw StateError('Audio not downloaded');
    final r = await client
        .get(Uri.parse('$endpoint/v2/assets/$digest'))
        .timeout(const Duration(seconds: 15));
    if (r.statusCode != 200 ||
        sha256.convert(r.bodyBytes).toString() != digest) {
      throw const FormatException();
    }
    await _save(digest, r.bodyBytes);
    return r.bodyBytes;
  }

  Future<Uint8List> _asset(String id) => _pending.putIfAbsent(
      id,
      () => _fetch(id).whenComplete(() {
            _pending.remove(id);
          }));

  Future<List?> _resolve(String plan) async {
    final key = 'plan-$plan';
    if (!offline()) {
      try {
        final r = await client
            .get(Uri.parse('$endpoint/v2/documents/$plan'))
            .timeout(const Duration(seconds: 3));
        if (r.statusCode == 404) return null;
        if (r.statusCode == 200) {
          final bytes = await _asset(jsonDecode(r.body)['manifest'] as String);
          final map = jsonDecode(utf8.decode(bytes));
          if (map['version'] != 2 || map['edition'] != plan) {
            throw const FormatException();
          }
          await _save(key, bytes);
          return map['entries'] as List;
        }
      } catch (_) {/* Retain the last verified edition during outages. */}
    }
    final bytes = await _read(key);
    if (bytes == null) return null;
    final map = jsonDecode(utf8.decode(bytes));
    return map['version'] == 2 && map['edition'] == plan
        ? map['entries'] as List
        : null;
  }

  Future<List?> _entries(String plan, {int? index}) async {
    final prior = _plans[plan];
    if (prior != null) {
      final rows = await prior.rows;
      final available = index != null &&
          rows != null &&
          index < rows.length &&
          rows[index].isNotEmpty;
      // A publication can complete while this document is still open.
      // Recheck gaps on demand, sharing the refresh across concurrent reads.
      if (offline() ||
          available ||
          (!prior.offline &&
              now().difference(prior.checked) < const Duration(seconds: 30))) {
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

  Future<Uint8List?> group(String plan, int index) async {
    final rows = await _entries(plan, index: index);
    if (rows == null || index >= rows.length || rows[index].isEmpty) {
      return null;
    }
    return _asset(rows[index].first['asset'] as String);
  }

  Future<(int, int)> download(String plan) async {
    _plans.remove(plan);
    final rows = await _entries(plan);
    if (rows == null) return (0, 0);
    var saved = 0;
    for (final row in rows) {
      if (row.isEmpty) continue;
      final id = row.first['asset'] as String;
      final bytes = await _asset(id);
      final copy = await _read(id);
      if (copy == null || sha256.convert(copy).toString() != id) {
        await _save(id, bytes, required: true);
      }
      saved++;
    }
    if (await _read('plan-$plan') == null) {
      throw StateError('Storage unavailable');
    }
    return (saved, rows.length);
  }
}
