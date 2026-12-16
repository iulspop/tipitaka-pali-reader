import 'dart:js_interop';
import 'dart:typed_data';
import 'package:web/web.dart' as web;

bool get browserOffline => !web.window.navigator.onLine;

class PackCache {
  final web.Cache cache;
  PackCache(this.cache);
  static Future<PackCache> open() async =>
      PackCache(await web.window.caches.open('tpr-packs-v1').toDart);
  JSString path(String key) =>
      Uri.base.resolve('/__reader_cache/$key').toString().toJS;
  Future<Uint8List?> read(String key) async {
    final response = await cache.match(path(key)).toDart;
    return response == null
        ? null
        : (await response.arrayBuffer().toDart).toDart.asUint8List();
  }

  Future<void> put(String key, Uint8List bytes) async {
    await cache.put(path(key), web.Response(bytes.toJS)).toDart;
  }
}
