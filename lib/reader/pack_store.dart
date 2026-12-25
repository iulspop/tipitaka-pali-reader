import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:archive/archive.dart';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:http/http.dart' as http;
import 'pack_cache_io.dart' if (dart.library.js_interop) 'pack_cache_web.dart';

class PackNotDownloaded extends StateError {
  PackNotDownloaded() : super('Content is not downloaded.');
}

// The gzipped manifest alone takes over 15 seconds on a slow connection.
// Limit silence between chunks, allowing an active transfer to finish.
Future<Uint8List> fetchWebPack(http.Client client, Uri url,
    {Duration idle = const Duration(seconds: 15)}) async {
  final response = await client.send(http.Request('GET', url)).timeout(idle);
  if (response.statusCode != 200) {
    await response.stream.listen(null).cancel();
    throw StateError('Content unavailable (${response.statusCode})');
  }
  return http.ByteStream(response.stream.timeout(idle)).toBytes();
}

/// Blobs are immutable. A manifest is the only mutable pointer in a release.
class PackStore {
  final Uri base;
  final PackCache cache;
  final http.Client client;
  // Optional local experiment. The HTML bootstrap versions main.dart.js,
  // so a new co-deployed corpus also changes this build's identity.
  final String releaseDigest;
  final bool requireMatch;
  bool offline;
  // A temporary outage must not change the listener's saved offline switch.
  bool get localOnly => offline || browserOffline;
  final _pending = <String, Future<Uint8List>>{};
  final _decoded = <String, dynamic>{};
  final _decoding = <String, Future<dynamic>>{};
  PackStore(this.base, this.cache, this.client,
      {this.offline = false, this.releaseDigest = '', this.requireMatch = false});
  String get key => sha256.convert(utf8.encode(base.toString())).toString();

  Future<Uint8List> _fetch(String path) async {
    if (localOnly) throw PackNotDownloaded();
    if (kIsWeb) return fetchWebPack(client, base.resolve(path));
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
    if (releaseDigest.isNotEmpty &&
        saved != null &&
        sha256.convert(saved).toString() == releaseDigest) {
      // CloudCorpus still validates (and repairs) the catalog via get().
      return parse(saved);
    }
    const startup = String.fromEnvironment('TPR_STARTUP_ID');
    if (kIsWeb && startup.isNotEmpty &&
        releaseDigest == const String.fromEnvironment('TPR_RELEASE_DIGEST')) {
      try {
        final cached = await cache.read(startup);
        final valid = cached != null && sha256.convert(cached).toString() == startup;
        final bytes = valid ? cached : await _fetch('$startup.json');
        if (!valid && sha256.convert(bytes).toString() != startup) {
          throw const FormatException('Unexpected startup manifest');
        }
        final data = parse(bytes);
        if (data['revision'] != releaseDigest) {
          throw const FormatException('Mismatched startup manifest');
        }
        await ensure(data['catalog']);
        if (!valid) await cache.put(startup, bytes);
        return data;
      } catch (_) {
        // A mixed-version refresh can still use the complete public manifest.
      }
    }
    if (!localOnly) {
      try {
        final bytes = await _fetch('manifest.json');
        if (releaseDigest.isNotEmpty &&
            sha256.convert(bytes).toString() != releaseDigest) {
          // An older shell can race a newer deployment. Don't promote
          // an unexpected release or overwrite a different tab's cache.
          throw const FormatException('Unexpected content release');
        }
        final data = parse(bytes);
        await ensure(data['catalog']);
        await cache.put(name, bytes);
        return data;
      } catch (_) {
        if (saved == null) rethrow;
      }
    }
    if (saved == null || requireMatch) throw StateError('No matching local release');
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

  bool hasDecoded(List ref) => _decoded.containsKey(ref.first);

  Future<dynamic> get(List ref) {
    final key = ref.first as String;
    if (_decoded.containsKey(key)) return Future.value(_decoded[key]);
    // Several adjacent blocks can share a single translation pack.
    return _decoding.putIfAbsent(key, () => _decodePack(key, ref)
        .whenComplete(() { _decoding.remove(key); }));
  }

  Future<dynamic> _decodePack(String key, List ref) async {
    final bytes = await ensure(ref);
    final value = jsonDecode(utf8.decode(GZipDecoder().decodeBytes(bytes)));
    if (bytes.length < 750000) {
      if (_decoded.length >= 18) _decoded.remove(_decoded.keys.first);
      _decoded[key] = value;
    }
    return value;
  }
}
