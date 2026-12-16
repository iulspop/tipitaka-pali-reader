import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:archive/archive.dart';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'pack_cache_io.dart' if (dart.library.js_interop) 'pack_cache_web.dart';

class PackNotDownloaded extends StateError {
  PackNotDownloaded() : super('Content is not downloaded.');
}

/// Blobs are immutable. A manifest is the only mutable pointer in a release.
class PackStore {
  final Uri base;
  final PackCache cache;
  final http.Client client;
  bool offline;
  // A temporary outage must not change the listener's saved offline switch.
  bool get localOnly => offline || browserOffline;
  final _pending = <String, Future<Uint8List>>{};
  final _decoded = <String, dynamic>{};
  PackStore(this.base, this.cache, this.client, {this.offline = false});
  String get key => sha256.convert(utf8.encode(base.toString())).toString();

  Future<Uint8List> _fetch(String path) async {
    if (localOnly) throw PackNotDownloaded();
    final response = await client
        .get(base.resolve(path))
        .timeout(const Duration(seconds: 15));
    if (response.statusCode != 200) {
      throw StateError('Content unavailable (${response.statusCode})');
    }
    return response.bodyBytes;
  }

  Future<Map> manifest() async {
    final name = 'manifest-$key';
    Map parse(Uint8List bytes) {
      final data = jsonDecode(utf8.decode(bytes)) as Map;
      if (data['format'] != 1 || data['volumes'] is! Map) {
        throw const FormatException('Unknown release');
      }
      return data;
    }

    final saved = await cache.read(name);
    if (!localOnly) {
      try {
        final bytes = await _fetch('manifest.json');
        final data = parse(bytes);
        await ensure(data['catalog']);
        await cache.put(name, bytes);
        return data;
      } catch (_) {
        if (saved == null) rethrow;
      }
    }
    if (saved == null) throw StateError('No local release');
    return parse(saved);
  }

  Future<Uint8List> ensure(List ref) {
    final hash = ref[0] as String;
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(hash)) {
      throw const FormatException('Invalid pack id');
    }
    return _pending.putIfAbsent(
        hash,
        () => _load(hash, ref[1]).whenComplete(() {
              _pending.remove(hash);
            }));
  }

  Future<Uint8List> _load(String hash, int size) async {
    bool valid(Uint8List bytes) =>
        bytes.length == size && sha256.convert(bytes).toString() == hash;
    final cached = await cache.read(hash);
    if (cached != null && valid(cached)) return cached;
    final bytes = await _fetch(hash);
    if (!valid(bytes)) {
      throw const FormatException('Pack integrity check failed');
    }
    await cache.put(hash, bytes);
    return bytes;
  }

  Future<dynamic> get(List ref) async {
    final key = ref.first as String;
    if (_decoded.containsKey(key)) return _decoded[key];
    final bytes = await ensure(ref);
    final value = jsonDecode(utf8.decode(GZipDecoder().decodeBytes(bytes)));
    if (bytes.length < 400000) {
      if (_decoded.length >= 18) _decoded.remove(_decoded.keys.first);
      _decoded[key] = value;
    }
    return value;
  }
}
