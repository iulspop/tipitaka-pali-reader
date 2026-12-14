import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as path;
import 'pratham.dart';

/// Install only the pinned full-precision release. Extract in a sibling
/// directory so a failed download cannot become an active voice.
class VoiceInstall {
  static const bytes = 61376607;
  static const digest =
      '07d95b879a31817c90b8fabffb3284c76d8f50e13a5f22f5c4f03db55c70daa4';
  static final url = Uri.parse(
      'https://github.com/dhammagift/pali-tts/releases/download/sherpa-pi-pratham-v2/${Pratham.folder}.tar.bz2');
  final Directory home;
  VoiceInstall(this.home);
  Directory get destination => Directory(path.join(home.path, 'pratham-v2'));
  static Future<bool> valid(Directory dir) async {
    for (final entry in const {
      Pratham.model: 63516204,
      'tokens.txt': 940,
      'lexicon.txt': 11400139
    }.entries) {
      final file = File(path.join(dir.path, entry.key));
      if (!await file.exists() || await file.length() != entry.value) {
        return false;
      }
    }
    return true;
  }

  static Future<void> _unpack(String archive, String staging) async {
    final sum = await sha256.bind(File(archive).openRead()).first;
    if (sum.toString() != digest) {
      throw const FormatException('Voice checksum mismatch');
    }
    final tar = Platform.isWindows
        ? path.join(Platform.environment['SystemRoot']!, 'System32', 'tar.exe')
        : '/usr/bin/tar';
    final result = await Process.run(tar, ['-xf', archive, '-C', staging]);
    if (result.exitCode != 0) {
      throw const FormatException('Could not unpack voice');
    }
  }

  Future<void> download(
      http.Client client, void Function(double) progress) async {
    await home.create(recursive: true);
    final tmp = await home.createTemp('voice-');
    try {
      final archive = File(path.join(tmp.path, 'voice.tar.bz2'));
      final response = await client
          .send(http.Request('GET', url))
          .timeout(const Duration(seconds: 30));
      if (response.statusCode != 200) {
        throw HttpException('Voice download failed (${response.statusCode})');
      }
      var length = 0;
      await archive.openWrite().addStreamAndClose(
              response.stream.timeout(const Duration(seconds: 45)).map((chunk) {
            length += chunk.length;
            if (length > bytes) {
              throw const FormatException('Unexpected file size');
            }
            progress(length / bytes);
            return chunk;
          }));
      if (length != bytes) throw const FormatException('Incomplete voice');
      await Isolate.run(() => _unpack(archive.path, tmp.path));
      final pack = Directory(path.join(tmp.path, Pratham.folder));
      if (!await valid(pack)) {
        throw const FormatException('Missing voice files');
      }
      if (await valid(destination)) return;
      if (await destination.exists()) await destination.delete(recursive: true);
      await pack.rename(destination.path);
    } finally {
      await tmp.delete(recursive: true);
    }
  }
}

extension on IOSink {
  Future<void> addStreamAndClose(Stream<List<int>> stream) async {
    try {
      await addStream(stream);
    } finally {
      await close();
    }
  }
}
