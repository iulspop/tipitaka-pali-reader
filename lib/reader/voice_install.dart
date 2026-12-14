import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as path;
import 'voice_pack.dart';
import 'python_voice.dart';
import 'ashoka.dart';

/// Install only the pinned release. Extract in a sibling
/// directory so a failed download cannot become an active voice.
class VoiceInstall {
  final VoicePack spec;
  final Directory home;
  VoiceInstall(this.home, this.spec);
  Directory get destination => Directory(path.join(home.path, spec.directory));
  Future<bool> valid(Directory dir) async {
    if (spec == VoicePack.ashoka) return validAshoka(dir);
    for (final entry in spec.files.entries) {
      final file = File(path.join(dir.path, entry.key));
      if (!await file.exists() || await file.length() != entry.value) {
        return false;
      }
    }
    return !spec.usesPython ||
        await File('${dir.path}/env/bin/python').exists();
  }

  // Keep this closure outside download(). Its progress callback can capture
  // live Flutter state that cannot be sent to a worker isolate.
  Future<void> _verifyAndExtract(String archive, String staging) =>
      Isolate.run(() => _unpack(archive, staging));

  Future<void> _unpack(String archive, String staging) async {
    final sum = await sha256.bind(File(archive).openRead()).first;
    if (sum.toString() != spec.digest) {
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
      final pack = Directory(
          path.join(tmp.path, spec.folder.isEmpty ? 'model' : spec.folder));
      if (spec.folder.isEmpty) {
        await installVoiceFiles(spec, pack, client, progress);
      } else {
        final archive = File(path.join(tmp.path, 'voice.tar.bz2'));
        final response = await client
            .send(http.Request('GET', spec.url))
            .timeout(const Duration(seconds: 30));
        if (response.statusCode != 200) {
          throw HttpException('Voice download failed (${response.statusCode})');
        }
        var length = 0;
        await archive.openWrite().addStreamAndClose(response.stream
                .timeout(const Duration(seconds: 45))
                .map((chunk) {
              length += chunk.length;
              if (length > spec.bytes) {
                throw const FormatException('Unexpected file size');
              }
              progress(length / spec.bytes);
              return chunk;
            }));
        if (length != spec.bytes) {
          throw const FormatException('Incomplete voice');
        }
        await _verifyAndExtract(archive.path, tmp.path);
      }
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
