import 'dart:io';
import 'dart:typed_data';
import 'package:path_provider/path_provider.dart';

bool get browserOffline => false;

class PackCache {
  final Directory dir;
  PackCache(this.dir);
  static Future<PackCache> open() async => PackCache(await Directory(
          '${(await getApplicationSupportDirectory()).path}/reader-packs')
      .create(recursive: true));
  Future<Uint8List?> read(String key) async {
    final file = File('${dir.path}/$key');
    return await file.exists() ? file.readAsBytes() : null;
  }

  Future<void> put(String key, Uint8List bytes) async {
    final file = File('${dir.path}/$key');
    final temp =
        File('${file.path}.$pid.${DateTime.now().microsecondsSinceEpoch}.tmp');
    await temp.writeAsBytes(bytes, flush: true);
    await temp.rename(file.path);
  }
}
