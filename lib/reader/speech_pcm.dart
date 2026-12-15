import 'dart:typed_data';

/// ElevenLabs mono, signed little-endian PCM. Keep short margins around
/// speech, including quiet consonants. Never alter pauses inside a passage.
class SpeechPcm {
  static const hz = 24000;
  final Uint8List bytes;
  final double leadingSeconds;
  const SpeechPcm._(this.bytes, this.leadingSeconds);

  // Cloud groups are adjacent ranges of the same take. Trimming each one
  // separately would discard the narrator's pauses at group boundaries.
  factory SpeechPcm.range(Uint8List bytes) {
    if (bytes.length.isOdd || bytes.isEmpty) {
      throw const FormatException('Invalid speech audio');
    }
    return SpeechPcm._(bytes, 0);
  }

  factory SpeechPcm.trim(Uint8List bytes) {
    if (bytes.length.isOdd || bytes.isEmpty) {
      throw const FormatException('Invalid speech audio');
    }
    final samples = ByteData.sublistView(bytes);
    final length = bytes.length ~/ 2;
    bool quiet(int i) => samples.getInt16(i * 2, Endian.little).abs() < 65;
    var first = 0;
    var last = length;
    while (first < length && quiet(first)) {
      first++;
    }
    if (first == length) return SpeechPcm._(bytes, 0);
    while (last > first && quiet(last - 1)) {
      last--;
    }
    first = (first - hz * 45 ~/ 1000).clamp(0, length);
    last = (last + hz * 105 ~/ 1000).clamp(0, length);
    return SpeechPcm._(
        Uint8List.sublistView(bytes, first * 2, last * 2), first / hz);
  }

  SpeechPcm slice(int start, int end) =>
      SpeechPcm._(Uint8List.sublistView(bytes, start * 2, end * 2), 0);

  Uint8List wav() {
    final data = ByteData(44 + bytes.length);
    data.setUint32(0, 0x52494646);
    data.setUint32(4, bytes.length + 36, Endian.little);
    data.setUint32(8, 0x57415645);
    data.setUint32(12, 0x666d7420);
    data.setUint32(16, 16, Endian.little);
    data.setUint16(20, 1, Endian.little);
    data.setUint16(22, 1, Endian.little);
    data.setUint32(24, hz, Endian.little);
    data.setUint32(28, hz * 2, Endian.little);
    data.setUint16(32, 2, Endian.little);
    data.setUint16(34, 16, Endian.little);
    data.setUint32(36, 0x64617461);
    data.setUint32(40, bytes.length, Endian.little);
    return data.buffer.asUint8List()..setAll(44, bytes);
  }
}
