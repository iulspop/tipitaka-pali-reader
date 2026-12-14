import 'dart:io';
import 'dart:isolate';
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa;

/// Keep inference and lexicon parsing off Flutter's raster and UI threads.
class Pratham {
  static const folder = 'vits-piper-pi-pratham-medium';
  static const model = 'pi-pratham-medium.onnx';
  final String path;
  late final Future<SendPort> _worker = _start(path);
  Pratham(this.path);

  static Future<SendPort> _start(String path) async {
    final ready = ReceivePort();
    try {
      await Isolate.spawn(_serve, (path, ready.sendPort));
      final result = await ready.first.timeout(const Duration(seconds: 45));
      if (result is SendPort) return result;
      throw StateError(result.toString());
    } finally {
      ready.close();
    }
  }

  static Future<void> _serve((String, SendPort) args) async {
    final (dir, ready) = args;
    sherpa.OfflineTts? tts;
    final inbox = ReceivePort();
    try {
      sherpa.initBindings();
      final words = File('$dir/lexicon.txt')
          .readAsLinesSync()
          .where((s) => s.contains(' || '))
          .map((s) => s.substring(0, s.indexOf(' || ')))
          .toSet();
      tts = sherpa.OfflineTts(sherpa.OfflineTtsConfig(
          silenceScale: 1,
          model: sherpa.OfflineTtsModelConfig(
              numThreads: 2,
              vits: sherpa.OfflineTtsVitsModelConfig(
                  model: '$dir/$model',
                  lexicon: '$dir/lexicon.txt',
                  tokens: '$dir/tokens.txt',
                  noiseScale: .6,
                  noiseScaleW: .7,
                  lengthScale: 1.15))));
      ready.send(inbox.sendPort);
      await for (final request in inbox) {
        if (request == null) break;
        final (text, rate, file, response) =
            request as (String, double, String, SendPort);
        try {
          // An unknown compound would be omitted silently by the lexicon.
          // Return the whole sentence to the fallback voice instead.
          final normalized = text
              .toLowerCase()
              .replaceAll(RegExp(r'[^a-zāīūṭḍṅñṇḷṁṃ,;:.!?]+'), ' ')
              .trim();
          final tokens = normalized
              .split(RegExp(r'[\s,;:.!?]+'))
              .where((s) => s.isNotEmpty);
          if (tokens.isEmpty ||
              !tokens.every(words.contains) ||
              normalized.length > 800) {
            response.send(null);
            continue;
          }
          final audio = tts.generate(text: normalized, speed: rate * .8);
          if (audio.samples.isEmpty ||
              !sherpa.writeWave(
                  filename: file,
                  samples: audio.samples,
                  sampleRate: audio.sampleRate)) {
            throw StateError('Empty synthesis');
          }
          response
              .send((audio.samples.length * 1000 / audio.sampleRate).round());
        } catch (e) {
          response.send(e.toString());
        }
      }
    } catch (e) {
      ready.send(e.toString());
    } finally {
      tts?.free();
      inbox.close();
    }
  }

  Future<int?> render(String text, double speed, String output) async {
    final worker = await _worker;
    final reply = ReceivePort();
    try {
      worker.send((text, speed, output, reply.sendPort));
      final value = await reply.first.timeout(const Duration(seconds: 60));
      if (value is String) throw StateError(value);
      return value as int?;
    } finally {
      reply.close();
    }
  }

  Future<void> close() async {
    try {
      (await _worker).send(null);
    } catch (_) {/* Initialization already failed. */}
  }
}
