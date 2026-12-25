import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:collection/collection.dart' show ListEquality;
import 'package:http/http.dart' as http;
import '../utils/pali_script.dart';
import '../utils/pali_script_converter.dart';
import 'speech_map.dart';
import 'speech_pcm.dart';

part 'george.dart';

enum ChantAccent {
  roman('auto', Script.roman),
  bengali('bn', Script.bengali),
  sinhala('si', Script.sinhala),
  thai('th', Script.thai);

  const ChantAccent(this.code, this.script);
  final String code;
  final Script script;

  String word(String source) {
    if (this == roman) return source;
    final text = PaliScript.getScriptOf(
        script: script, romanText: source.toLowerCase().replaceAll('ṁ', 'ṃ'));
    // The display converter distinguishes v with Assamese ৰ.
    return this == bengali
        ? text.replaceAll('ৰ', 'ব').replaceAll('ল়', 'ল')
        : text;
  }
}

enum Narrator {
  george('George', 'British · Creative · v4', ChantAccent.roman, 'George',
      'JBFqnCBsd6RMkjVDRZzb'),
  bengaliMale('Anirban', 'Bengali · Male', ChantAccent.bengali, 'Brian',
      'nPczCjzI2devNBz1zQrb'),
  bengaliFemale('Mitali', 'Bengali · Female', ChantAccent.bengali, 'Lily',
      'pFZP5JQG7iQjIQuC4Bku'),
  sinhalaMale('Nuwan', 'Sinhala · Male', ChantAccent.sinhala, 'Bill',
      'pqHfZKP75CvOlQylNhV4'),
  sinhalaFemale('Dilani', 'Sinhala · Female', ChantAccent.sinhala, 'Sarah',
      'EXAVITQu4vr4xnSDxMaL'),
  thaiMale('Somchai', 'Thai · Male', ChantAccent.thai, 'George',
      'JBFqnCBsd6RMkjVDRZzb'),
  thaiFemale('Mali', 'Thai · Female', ChantAccent.thai, 'Alice',
      'Xb7hH8MSUJpSbSDYk0k2');

  const Narrator(
      this.label, this.description, this.accent, this.stockName, this.id);
  final ChantAccent accent;
  final String label, description, stockName, id;
  static String preference(String language) => 'reader.eleven.voice.$language';
}

abstract interface class NowPlaying {
  void announce(String title, String section, void Function() play,
      void Function() pause, void Function() previous, void Function() next);
  void playbackState(String state);
}

abstract interface class GestureAudio {
  void unlock();
}

abstract interface class VoiceAudio {
  Future<void> play(String url, double rate, void Function(double) tick);
  void stop();
}

class ElevenError implements Exception {
  final String message;
  final String code;
  const ElevenError(this.message, {this.code = 'unavailable'});
}

/// Schedule a known successor without waiting for the previous end event.
abstract interface class QueuedAudio {
  bool get canQueue;
  Future<void> playQueued(SpeechPcm clip, void Function(double) tick,
      Future<SpeechPcm?> Function() next);
  void dispose();
}

abstract interface class PcmOutput {
  Future<void> playPcm(SpeechPcm clip, double rate, void Function(double) tick,
      {required bool continues});
}

typedef SpeechSample = ({String text, bool pali, Narrator voice});
typedef _ClipKey = (String, String, bool, String);

/// The reader session owns the credential and a bounded in-memory replay cache.
class ElevenReader {
  ElevenReader(this.audio, this.client);
  final VoiceAudio audio;
  final http.Client client;
  String _key = '';
  bool get connected => _key.isNotEmpty;
  Map<String, String?>? _previewUrls;
  Completer<void>? _cancel;
  final _clips = <_ClipKey, Map>{};
  // A paid long-form take belongs to the key session. Pausing playback
  // cancels the listener, but a resume can still join the same generation.
  final _takes = <_ClipKey, Future<Map?>>{};
  Completer<void> _session = Completer<void>();
  final _pending = <_ClipKey, Future<Map?>>{};
  int _turn = 0;
  final _custom = <Narrator, String>{};
  String? custom(Narrator preset) => _custom[preset];

  void assign(Narrator preset, String? id) {
    if (!connected) {
      throw const ElevenError('Connect ElevenLabs to customize a voice.');
    }
    if (id != null && !RegExp(r'^[a-zA-Z0-9_-]{8,80}$').hasMatch(id)) {
      throw const ElevenError('Enter a valid ElevenLabs voice ID.');
    }
    stop();
    if (id == null) {
      _custom.remove(preset);
    } else {
      _custom[preset] = id;
    }
  }

  Future<({String id, bool verify})> createVoice(
      String name, String extension, List<int> bytes,
      {required bool consent}) async {
    if (!connected || !consent || name.trim().isEmpty) {
      throw const ElevenError(
          'Add a name and confirm permission to clone this voice.');
    }
    final mime = const {'mp3': 'mpeg', 'wav': 'wav', 'm4a': 'mp4'}[extension];
    if (mime == null || bytes.isEmpty || bytes.length > sampleLimit) {
      throw const ElevenError('Choose an MP3, WAV or M4A up to 20 MB.');
    }
    stop();
    final cancel = _cancel = Completer<void>();
    final request = http.AbortableMultipartRequest(
        'POST', Uri.https('api.elevenlabs.io', '/v1/voices/add'),
        abortTrigger: cancel.future)
      ..followRedirects = false
      ..headers['xi-api-key'] = _key
      ..fields['name'] = name.trim()
      ..files.add(http.MultipartFile.fromBytes('files', bytes,
          filename: 'chant.$extension',
          contentType: http.MediaType('audio', mime)));
    final result = await _request(request).timeout(const Duration(minutes: 2),
        onTimeout: () {
      if (identical(_cancel, cancel)) stop();
      throw const ElevenError(
          'Upload timed out. Check My Voices in ElevenLabs before retrying.');
    });
    if (cancel.isCompleted || result['voice_id'] is! String) {
      throw const ElevenError('Check My Voices in ElevenLabs before retrying.');
    }
    return (
      id: result['voice_id'] as String,
      verify: result['requires_verification'] != false
    );
  }

  static const sampleLimit = 20000000;
  int _size = 0;

  void connect(String value) {
    disconnect();
    _key = value.trim();
  }

  void stop() {
    _turn++;
    _pending.clear();
    _cancel?.complete();
    _cancel = null;
    audio.stop();
  }

  void disconnect() {
    stop();
    _session.complete();
    _session = Completer<void>();
    _takes.clear();
    _key = '';
    _size = 0;
    _clips.clear();
    _custom.clear();
  }

  void dispose() {
    disconnect();
    if (audio case final QueuedAudio output) output.dispose();
    client.close();
  }

  Future<Map> _request(http.BaseRequest request) async {
    try {
      final result = await http.Response.fromStream(await client.send(request));
      if (request is http.MultipartRequest && result.statusCode != 200) {
        throw const ElevenError(
            'Could not create the voice. Check your sample, plan and voice creation permission in ElevenLabs.');
      }
      switch (result.statusCode) {
        case 200:
          return jsonDecode(utf8.decode(result.bodyBytes)) as Map;
        case 401:
        case 403:
          throw const ElevenError(
              'Check your ElevenLabs key, speech and dialogue permissions, and credits.');
        case 429:
          throw const ElevenError('ElevenLabs is busy. Try again in a moment.');
        default:
          throw const ElevenError(
              'ElevenLabs could not generate audio. Check your credits and connection.');
      }
    } on ElevenError {
      rethrow;
    } catch (_) {
      throw const ElevenError(
          'Cannot reach ElevenLabs. Check your connection.');
    }
  }

  // Public demos require neither a key nor paid synthesis.
  Future<void> demo(Narrator voice) async {
    stop();
    final cancel = _cancel = Completer<void>();
    if (_previewUrls == null) {
      final data = await _request(http.AbortableRequest(
          'GET', Uri.https('api.elevenlabs.io', '/v1/voices'),
          abortTrigger: cancel.future));
      if (cancel.isCompleted) return;
      _previewUrls = {
        for (final v in data['voices'])
          v['voice_id'] as String: v['preview_url'] as String?
      };
    }
    final url = _previewUrls![voice.id];
    if (url == null || Uri.parse(url).scheme != 'https') {
      throw const ElevenError('No demo available for this voice.');
    }
    await audio.play(url, 1, (_) {});
  }

  Future<Map?> _clip(_ClipKey key, Completer<void> cancel) {
    final cached = _clips[key];
    if (cached != null) return Future.value(cached);
    return _pending.putIfAbsent(
        key,
        () => _generate(key, cancel).whenComplete(() {
              if (!cancel.isCompleted) _pending.remove(key);
            }));
  }

  Future<Map?> _generate(_ClipKey key, Completer<void> cancel) async {
    final (voiceId, language, chanting, text) = key;
    final george = language == 'auto';
    final pali = language != 'en';
    final request = http.AbortableRequest(
        'POST',
        Uri.https(
            'api.elevenlabs.io',
            pali
                ? '/v1/text-to-dialogue/with-timestamps'
                : '/v1/text-to-speech/$voiceId/with-timestamps',
            {'output_format': 'pcm_24000'}),
        abortTrigger: cancel.future)
      ..followRedirects = false
      ..headers.addAll({
        'xi-api-key': _key,
        'Content-Type': 'application/json; charset=utf-8'
      })
      ..body = jsonEncode(pali
          ? {
              'model_id': 'eleven_v4',
              if (!george) 'language_code': language,
              if (george) 'seed': 42,
              'inputs': [
                {'voice_id': voiceId, 'text': text}
              ],
              'settings': {
                'stability': george
                    ? 0
                    : chanting
                        ? 1.0
                        : .5
              }
            }
          : {
              'model_id': 'eleven_multilingual_v2',
              'text': text,
              'voice_settings': {
                'stability': chanting ? .88 : .58,
                'similarity_boost': .76,
                'speed': chanting ? .81 : .97
              }
            });
    final clip = await _request(request).timeout(
        george ? const Duration(minutes: 10) : const Duration(seconds: 45),
        onTimeout: () => throw const ElevenError(
            'ElevenLabs timed out. Try a shorter passage.'));
    if (cancel.isCompleted) return null;
    final data = clip['audio_base64'];
    if (data is! String || data.isEmpty) {
      throw const ElevenError('ElevenLabs returned no audio.');
    }
    final SpeechPcm pcm;
    try {
      pcm = SpeechPcm.trim(base64Decode(data));
    } on FormatException {
      throw const ElevenError('ElevenLabs returned invalid audio.');
    }
    clip.remove('audio_base64');
    clip['pcm'] = pcm;
    _clips[key] = clip;
    _size += pcm.bytes.buffer.lengthInBytes;
    while ((_size > 64000000 && _clips.length > 1) || _clips.length > 128) {
      _size -= (_clips.remove(_clips.keys.first)!['pcm'] as SpeechPcm)
          .bytes
          .buffer
          .lengthInBytes;
    }
    return clip;
  }

  // Only one speculative request at a time. When playback catches up it
  // awaits that same request instead of charging for the sentence twice.
  Future<void> prepare(bool chanting, Iterable<SpeechSample> upcoming) async {
    if (!connected) return;
    final turn = _turn;
    final cancel = _cancel ??= Completer<void>();
    for (final sample in upcoming.take(2)) {
      if (turn != _turn || cancel.isCompleted) return;
      final voice = sample.voice;
      if (voice == Narrator.george) continue;
      final text =
          SpeechMap(sample.text, pali: sample.pali, paliWord: voice.accent.word)
              .text;
      if (text.trim().isEmpty) continue;
      final key = (
        _custom[voice] ?? voice.id,
        sample.pali ? voice.accent.code : 'en',
        chanting,
        text
      );
      try {
        await _clip(key, cancel);
      } on ElevenError {
        // Let foreground playback handle errors when the sentence is reached.
        return;
      }
    }
  }

  Future<void> speak(Narrator voice, String source,
      {required bool pali,
      required bool chanting,
      required double rate,
      Iterable<SpeechSample> upcoming = const [],
      bool? continues,
      required void Function(int, int) highlight}) async {
    if (!connected) throw const ElevenError('Enter an ElevenLabs key first.');
    final turn = ++_turn;
    final cancel = _cancel ??= Completer<void>();
    final map = SpeechMap(source, pali: pali, paliWord: voice.accent.word);
    if (map.text.trim().isEmpty) return;
    final key = (
      _custom[voice] ?? voice.id,
      voice == Narrator.george
          ? 'auto'
          : pali
              ? voice.accent.code
              : 'en',
      voice != Narrator.george && chanting,
      map.text
    );
    final clip = await _clip(key, cancel);
    if (turn != _turn || cancel.isCompleted || clip == null) return;
    unawaited(prepare(chanting, upcoming));
    final alignment = clip['alignment'];
    final times = alignment?['character_start_times_seconds'] as List?;
    final chars = alignment?['characters'] as List?;
    var index = 0, offset = 0;
    (int, int)? last;
    final pcm = clip['pcm'] as SpeechPcm;
    final pace =
        voice != Narrator.george && pali && chanting ? rate * .81 : rate;
    void tick(double elapsed) {
      final time = elapsed + pcm.leadingSeconds;
      if (cancel.isCompleted || times == null || chars == null) return;
      while (index < times.length &&
          index < chars.length &&
          times[index] <= time) {
        final end = offset + (chars[index] as String).length;
        final range = map.sourceRange(offset, end);
        if (range != null && range != last) {
          highlight(range.$1, range.$2);
          last = range;
        }
        offset = end;
        index++;
      }
    }

    if (audio case final PcmOutput output) {
      await output.playPcm(pcm, pace, tick,
          continues: continues ?? upcoming.isNotEmpty);
    } else {
      await audio.play(
          'data:audio/wav;base64,${base64Encode(pcm.wav())}', pace, tick);
    }
  }
}
