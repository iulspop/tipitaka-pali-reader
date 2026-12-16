import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/opus_native.dart';
import 'package:tipitaka_pali/reader/compact_audio.dart';
import 'package:tipitaka_pali/reader/eleven.dart';
import 'package:crypto/crypto.dart';

void main() {
  test('reject malformed streams before entering the decoder', () async {
    for (final n in [0, 26, 27, 300]) {
      await expectLater(
          decodeNativeSentence(Uint8List(n), DynamicLibrary.process()),
          throwsFormatException);
    }
  });
  final path = Platform.environment['TPR_TEST_LIBOPUS'];
  test('native decoder preserves mono pre-skip and last granule across pages',
      () async {
    final lib = DynamicLibrary.open(path!);
    final dir = await Directory.systemTemp.createTemp();
    addTearDown(() => dir.delete(recursive: true));
    final pcm = Int16List.fromList(List.generate(
        48001, (i) => (14000 * sin(2 * pi * i * 440 / 24000)).round()));
    final raw = File('${dir.path}/tone.raw')
      ..writeAsBytesSync(pcm.buffer.asUint8List());
    final ogg = File('${dir.path}/test.ogg');
    for (final worker in [true, false]) {
      final result = worker
          ? await Process.run('node', [
              '--input-type=module',
              '-e',
              """
import {createEncoder} from './tools/audio/opus-encoder.mjs';
import fs from 'node:fs';
const encode=createEncoder(new WebAssembly.Module(fs.readFileSync('tools/audio/node_modules/@evan/opus/wasm/opus.wasm')));
fs.writeFileSync(process.argv[2],encode(fs.readFileSync(process.argv[1])));
""",
              raw.path,
              ogg.path
            ])
          : await Process.run('ffmpeg', [
              '-y',
              '-f',
              's16le',
              '-ar',
              '24000',
              '-ac',
              '1',
              '-i',
              raw.path,
              '-c:a',
              'libopus',
              ogg.path
            ]);
      expect(result.exitCode, 0, reason: result.stderr.toString());
      final bytes = ogg.readAsBytesSync();
      final output = await decodeNativeSentence(bytes, lib);
      expect(output.length, pcm.length);
      var error = 0.0;
      for (var i = 0; i < pcm.length; i++) {
        error += pow(output[i] - pcm[i] / 32768, 2);
      }
      expect(sqrt(error / pcm.length), lessThan(.02));
      await expectLater(
          decodeNativeSentence(bytes.sublist(0, bytes.length - 1), lib),
          throwsFormatException);
    }
  }, skip: path == null);
  test('native libopus decodes the revised private candidate packets',
      () async {
    final lib = DynamicLibrary.open(path!);
    const root = 'build/narration/splits/';
    final docs =
        jsonDecode(File('${root}candidates.json').readAsStringSync()) as Map;
    Uint8List read(String key) {
      final data = File(root + key).readAsBytesSync();
      expect(sha256.convert(data).toString(), key);
      return data;
    }

    var count = 0;
    for (final doc in docs.values) {
      final lines = jsonDecode(
          File('build/narration/catalog-maps/${doc['id']}.json')
              .readAsStringSync())['lines'] as List;
      for (final digest in (doc['rates'] as Map).values) {
        final rows = jsonDecode(utf8.decode(read(digest)))['entries'] as List;
        var i = 0;
        for (final row in rows) {
          for (final packet in row.first['opus']) {
            final words = (lines[i++][4] as List).length;
            final batch = GeorgeBatch([(0, 'word ' * words)]);
            final result = await decodeSentence(
                batch, 0, read(packet[0]), packet[1],
                decoder: (b) => decodeNativeSentence(b, lib));
            expect(result.pcm.bytes.length, packet[1] * 2);
            count++;
          }
        }
        expect(i, lines.length);
      }
    }
    expect(count, greaterThan(0));
  }, skip: path == null || !const bool.fromEnvironment('TPR_TEST_CUTS'));
}
