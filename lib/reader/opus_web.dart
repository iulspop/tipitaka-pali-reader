import 'dart:js_interop';
import 'dart:typed_data';
import 'package:web/web.dart' as web;

Future<Float32List> decodeOpus(Uint8List ogg) async {
  final context = web.OfflineAudioContext(1.toJS, 1, 24000);
  final buffer = await context.decodeAudioData(ogg.buffer.toJS).toDart;
  if (buffer.numberOfChannels != 1 || buffer.sampleRate != 24000) {
    throw const FormatException();
  }
  return buffer.getChannelData(0).toDart;
}
