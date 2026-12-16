import 'dart:ffi';
import 'dart:io';
import 'dart:typed_data';

import 'package:ffi/ffi.dart';
import 'package:opus_codec/opus_codec.dart' as codec;

Future<DynamicLibrary> _load() async {
  final library = await codec.load() as DynamicLibrary;
  if ((Platform.isMacOS || Platform.isIOS) &&
      !library.providesSymbol('opus_decoder_create')) {
    return DynamicLibrary.open('@rpath/opus.framework/opus');
  }
  return library;
}

final _library = _load();
Future<Float32List> decodeOpus(Uint8List ogg) async =>
    decodeNativeSentence(ogg, await _library);

// Accept only the independent, digest-verified mono streams emitted by TPR.
// The pilot and Worker encoders both use complete 20 ms frames per page.
// Granule positions and pre-skip are on the 48 kHz clock even at 24 kHz.
Future<Float32List> decodeNativeSentence(
    Uint8List ogg, DynamicLibrary library) async {
  const invalid = FormatException('Invalid Opus sentence');
  final view = ByteData.sublistView(ogg);
  final packets = <Uint8List>[];
  var page = 0, serial = 0, at = 0, end = 0;
  while (at < ogg.length) {
    if (ogg.length - at < 27 ||
        view.getUint32(at) != 0x4f676753 ||
        ogg[at + 4] != 0 ||
        view.getUint32(at + 18, Endian.little) != page) {
      throw invalid;
    }
    final flags = ogg[at + 5];
    if (page == 0) serial = view.getUint32(at + 14, Endian.little);
    if (view.getUint32(at + 14, Endian.little) != serial ||
        (page == 0 ? flags != 2 : flags != 0 && flags != 4)) {
      throw invalid;
    }
    final count = ogg[at + 26];
    var start = at + 27 + count;
    if (count == 0 || start > ogg.length) throw invalid;
    var n = 0;
    for (var i = at + 27; i < at + 27 + count; i++) {
      n += ogg[i];
      if (ogg[i] == 255) continue;
      if (n == 0 || start + n > ogg.length || (page >= 2 && n > 1275)) {
        throw invalid;
      }
      packets.add(Uint8List.sublistView(ogg, start, start + n));
      if (packets.length > 6003) throw invalid;
      start += n;
      n = 0;
    }
    if (n != 0 ||
        (page < 2 && packets.length != page + 1) ||
        (flags == 4) != (start == ogg.length)) {
      throw invalid;
    }
    if (flags == 4) end = view.getUint64(at + 6, Endian.little);
    at = start;
    page++;
  }
  if (packets.length < 3 ||
      packets[0].length != 19 ||
      String.fromCharCodes(packets[0].take(8)) != 'OpusHead' ||
      String.fromCharCodes(packets[1].take(8)) != 'OpusTags' ||
      packets[0][8] != 1 ||
      packets[0][9] != 1 ||
      packets[0][18] != 0 ||
      ByteData.sublistView(packets[0]).getUint16(16, Endian.little) != 0) {
    throw invalid;
  }
  final skip = ByteData.sublistView(packets[0]).getUint16(10, Endian.little);
  final total = (packets.length - 2) * 480;
  if (skip.isOdd ||
      end.isOdd ||
      end <= skip ||
      end > total * 2 ||
      end <= (total - 480) * 2) {
    throw invalid;
  }
  final create = library.lookupFunction<
      Pointer<Void> Function(Int32, Int32, Pointer<Int32>),
      Pointer<Void> Function(int, int, Pointer<Int32>)>('opus_decoder_create');
  final destroy = library.lookupFunction<Void Function(Pointer<Void>),
      void Function(Pointer<Void>)>('opus_decoder_destroy');
  final decode = library.lookupFunction<
      Int32 Function(
          Pointer<Void>, Pointer<Uint8>, Int32, Pointer<Float>, Int32, Int32),
      int Function(Pointer<Void>, Pointer<Uint8>, int, Pointer<Float>, int,
          int)>('opus_decode_float');
  final state = create(24000, 1, nullptr);
  if (state == nullptr) throw invalid;
  final input = malloc<Uint8>(1275);
  final output = malloc<Float>(480);
  try {
    final samples = Float32List(total);
    var offset = 0;
    for (final packet in packets.skip(2)) {
      input.asTypedList(packet.length).setAll(0, packet);
      if (decode(state, input, packet.length, output, 480, 0) != 480) {
        throw invalid;
      }
      samples.setRange(offset, offset + 480, output.asTypedList(480));
      offset += 480;
      if (offset % 24000 == 0) await Future<void>.delayed(Duration.zero);
    }
    return Float32List.sublistView(samples, skip ~/ 2, end ~/ 2);
  } finally {
    malloc.free(input);
    malloc.free(output);
    destroy(state);
  }
}
