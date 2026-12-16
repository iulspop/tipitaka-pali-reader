import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show listEquals;
import 'eleven.dart';
import 'opus_native.dart' if (dart.library.js_interop) 'opus_web.dart';

typedef OpusDecoder = Future<Float32List> Function(Uint8List ogg);

// The packet contains the uncompressed edges, word start samples and one
// Ogg Opus stream. Verify the packet's digest in NarrationStore before decoding.
Future<GeorgeRecording> decodeSentence(
    GeorgeBatch batch, int position, Uint8List packet, int count,
    {OpusDecoder? decoder}) async {
  final view = ByteData.sublistView(packet);
  final words =
      batch.alignment.firstWhere((row) => row.position == position).words;
  final start = 964 + 4 * words.length;
  if (count < 480 ||
      packet.length < start + 4 ||
      view.getUint32(0, Endian.little) != count ||
      view.getUint32(start) != 0x4f676753) {
    throw const FormatException();
  }
  final offsets = [
    for (var i = 0; i < words.length; i++)
      view.getInt32(964 + 4 * i, Endian.little)
  ];
  final samples = await (decoder ?? decodeOpus)(packet.sublist(start));
  if (samples.length != count) throw const FormatException();
  final pcm = ByteData(2 * count);
  for (var i = 0; i < count; i++) {
    var value = samples[i] * 32768;
    final edge = math.min(i, count - 1 - i);
    if (edge < 240) {
      final source = i < 240 ? i : 479 - edge;
      final original = view.getInt16(4 + 2 * source, Endian.little);
      final weight =
          edge < 120 ? 1.0 : (1 + math.cos(math.pi * (edge - 120) / 119)) / 2;
      value += weight * (original - value);
    }
    pcm.setInt16(2 * i, value.round().clamp(-32768, 32767), Endian.little);
  }
  return GeorgeRecording.sentencePacket(
      batch, position, pcm.buffer.asUint8List(), offsets);
}

// Include transfer latency and decoding in the observed seconds per second
// of speech. Cap startup so an unusually slow transfer can never hold the
// current sentence indefinitely.
Duration openingDelay(
    double first, List<double> following, double ratio, double speed) {
  var ready = 0.0, deadline = first / speed, delay = 0.0;
  for (final seconds in following) {
    ready += ratio * seconds;
    delay = math.max(delay, ready + .25 - deadline);
    deadline += seconds / speed;
  }
  return Duration(milliseconds: (delay * 1000).ceil().clamp(0, 5000));
}

// One receipt and group only. Never put provisional packets in the disk cache.
class OpusPreview {
  final GeorgeBatch batch;
  final List<int> positions;
  final _hashes = <String>[];
  final _lines = <GeorgeRecording>[];
  int get cursor => _lines.length;
  OpusPreview(this.batch, this.positions);

  Future<(GeorgeRecording, int, bool)> read(Uint8List data,
      {OpusDecoder? decoder}) async {
    var at = 4 + ByteData.sublistView(data).getUint32(0);
    final header = jsonDecode(utf8.decode(data.sublist(4, at)));
    final previous = header['previous'] as List;
    final packets = header['packets'] as List;
    final after = header['after'] as int;
    final done = header['done'] as bool;
    if (!listEquals(previous, _hashes) ||
        packets.length > 2 ||
        (packets.isEmpty && !done) ||
        after < 0 ||
        cursor + packets.length > positions.length ||
        (done && cursor + packets.length != positions.length)) {
      throw const FormatException();
    }
    final pending = <GeorgeRecording>[];
    final hashes = <String>[];
    for (final packet in packets) {
      final end = at + (packet[1] as int);
      final bytes = Uint8List.sublistView(data, at, end);
      final count = ByteData.sublistView(bytes).getUint32(0, Endian.little);
      final digest = sha256.convert(bytes).toString();
      if (count > 24000 * 120 || digest != packet[0]) {
        throw const FormatException();
      }
      pending.add(await decodeSentence(
          batch, positions[cursor + pending.length], bytes, count,
          decoder: decoder));
      hashes.add(digest);
      at = end;
    }
    if (at != data.length) throw const FormatException();
    _lines.addAll(pending);
    _hashes.addAll(hashes);
    return (GeorgeRecording.join(batch, _lines), after, done);
  }
}
