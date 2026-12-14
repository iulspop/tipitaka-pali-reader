import 'dart:io';
import 'dart:isolate';
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa;

import 'voice_pack.dart';
import 'pratham_text.dart';
import 'ashoka.dart';

/// Keep inference and lexicon parsing off Flutter's raster and UI threads.
class VoiceWorker {
  final VoicePack pack;
  final String path;
  late final Future<SendPort> _worker = _start(path, pack);
  VoiceWorker(this.path, this.pack);

  static Future<SendPort> _start(String path, VoicePack pack) async {
    final ready = ReceivePort();
    try {
      await Isolate.spawn(_serve, (path, pack, ready.sendPort));
      final result = await ready.first.timeout(const Duration(seconds: 45));
      if (result is SendPort) return result;
      throw StateError(result.toString());
    } finally {
      ready.close();
    }
  }

  static Future<void> _serve((String, VoicePack, SendPort) args) async {
    final (dir, pack, ready) = args;
    sherpa.OfflineTts? tts;
    final inbox = ReceivePort();
    try {
      sherpa.initBindings();
      final pali = pack == VoicePack.pali;
      final lexicon = pali ? '$dir/lexicon.txt' : '$dir/lexicon-us-en.txt';
      final separator = pali ? ' || ' : ' ';
      final reference = pack == VoicePack.pocket
          ? sherpa.readWave('$dir/test_wavs/bria.wav')
          : null;
      final words = !pali && pack != VoicePack.english
          ? null
          : File(lexicon)
              .readAsLinesSync()
              .where((s) => s.contains(separator))
              .map((s) => s.substring(0, s.indexOf(separator)))
              .toSet();
      tts = sherpa.OfflineTts(sherpa.OfflineTtsConfig(
          silenceScale: 1,
          model: switch (pack) {
            VoicePack.supertonic => sherpa.OfflineTtsModelConfig(
                numThreads: 3,
                supertonic: sherpa.OfflineTtsSupertonicModelConfig(
                    durationPredictor: '$dir/duration_predictor.int8.onnx',
                    textEncoder: '$dir/text_encoder.int8.onnx',
                    vectorEstimator: '$dir/vector_estimator.int8.onnx',
                    vocoder: '$dir/vocoder.int8.onnx',
                    ttsJson: '$dir/tts.json',
                    unicodeIndexer: '$dir/unicode_indexer.bin',
                    voiceStyle: '$dir/voice.bin')),
            VoicePack.pocket => sherpa.OfflineTtsModelConfig(
                numThreads: 3,
                pocket: sherpa.OfflineTtsPocketModelConfig(
                    lmFlow: '$dir/lm_flow.int8.onnx',
                    lmMain: '$dir/lm_main.int8.onnx',
                    encoder: '$dir/encoder.onnx',
                    decoder: '$dir/decoder.int8.onnx',
                    textConditioner: '$dir/text_conditioner.onnx',
                    vocabJson: '$dir/vocab.json',
                    tokenScoresJson: '$dir/token_scores.json')),
            VoicePack.ashoka => sherpa.OfflineTtsModelConfig(
                numThreads: 2,
                vits: sherpa.OfflineTtsVitsModelConfig(
                    model: '$dir/$ashokaModel',
                    tokens: '$dir/tokens.txt',
                    noiseScale: .667,
                    noiseScaleW: .8,
                    lengthScale: 1.16)),
            VoicePack.qwen => throw StateError('Requires Python voice runtime'),
            VoicePack.english => sherpa.OfflineTtsModelConfig(
                numThreads: 2,
                kokoro: sherpa.OfflineTtsKokoroModelConfig(
                    model: '$dir/model.int8.onnx',
                    tokens: '$dir/tokens.txt',
                    lexicon: lexicon,
                    voices: '$dir/voices.bin')),
            VoicePack.pali => sherpa.OfflineTtsModelConfig(
                numThreads: 2,
                vits: sherpa.OfflineTtsVitsModelConfig(
                    model: '$dir/pi-pratham-medium.onnx',
                    lexicon: lexicon,
                    tokens: '$dir/tokens.txt',
                    noiseScale: .6,
                    noiseScaleW: .7,
                    lengthScale: 1.15))
          }));
      ready.send(inbox.sendPort);
      await for (final request in inbox) {
        if (request == null) break;
        final (text, rate, file, response) =
            request as (String, double, String, SendPort);
        try {
          final sherpa.GeneratedAudio audio;
          if (pack == VoicePack.ashoka) {
            final phones = ashokaPhones(text);
            if (phones.isEmpty) {
              response.send(null);
              continue;
            }
            audio = tts.generateWithConfig(
                text: text,
                config: sherpa.OfflineTtsGenerationConfig(
                    speed: rate, phonemeCodepoints: phones));
          } else if (words == null) {
            audio = tts.generateWithConfig(
                text: reference == null ? text : plainEnglish(text),
                config: sherpa.OfflineTtsGenerationConfig(
                    sid: reference == null ? 2 : 0,
                    numSteps: reference == null ? 8 : 12,
                    speed: reference == null ? rate : 1,
                    referenceAudio: reference?.samples,
                    referenceSampleRate: reference?.sampleRate ?? 0,
                    extra: const {'lang': 'en'}));
          } else {
            // An unknown compound would be omitted silently by the lexicon.
            // Return the whole sentence to the fallback voice instead.
            final normalized = pali
                ? prathamText(text, words)
                : text
                    .toLowerCase()
                    .replaceAll('’', "'")
                    .replaceAll(RegExp('[“”‘"]'), ' ')
                    .trim();
            final tokens = normalized
                .split(RegExp(r'[\s,;:.!?()–—]+'))
                .where((s) => s.isNotEmpty);
            if (tokens.isEmpty ||
                !tokens.every(words.contains) ||
                normalized.length > (pali ? 800 : 350)) {
              response.send(null);
              continue;
            }
            audio =
                tts.generate(text: normalized, speed: pali ? rate * .8 : rate);
          }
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

// Pocket's English tokenizer misreads combining marks in Roman Pāḷi.
String plainEnglish(String text) {
  const marks = 'āīūṭḍṅñṇḷṁṃĀĪŪṬḌṄÑṆḶṀṂ’‘';
  const ascii = "aiutdnnnlmmAIUTDNNNLMM''";
  return text.replaceAllMapped(
      RegExp('[$marks]'), (m) => ascii[marks.indexOf(m[0]!)]);
}
