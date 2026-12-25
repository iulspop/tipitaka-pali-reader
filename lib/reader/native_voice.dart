import 'clip_audio.dart';
import 'dart:async';
import 'dart:io';
import 'dart:ffi' show Abi;
import 'package:audioplayers/audioplayers.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'python_voice.dart';
import 'voice.dart';
import 'voice_buffer.dart';
import 'package:flutter/services.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'voice_install.dart';
import 'voice_worker.dart';

ReaderVoice? createLocalVoice(VoicePack pack) =>
    (Platform.isMacOS || Platform.isWindows || Platform.isLinux) &&
            (!pack.usesPython || Abi.current() == Abi.macosArm64)
        ? _LocalVoice(pack)
        : null;

class _LocalVoice extends ReaderVoice {
  final VoicePack pack;
  _LocalVoice(this.pack) {
    ready = _check();
  }
  late final Future<void> ready;
  VoiceInstall? install;
  VoiceWorker? model;
  PythonVoice? pythonVoice;
  bool generating = false;
  http.Client? client;
  bool disposed = false;
  int epoch = 0;
  late final buffer = VoiceBuffer(_render);
  final playback = _ClipPlayback();

  void update() {
    if (!disposed) notifyListeners();
  }

  Future<void> _check() async {
    try {
      final root = await getApplicationSupportDirectory();
      install = VoiceInstall(Directory('${root.path}/voices'), pack);
      installed = await install!.valid(install!.destination);
    } catch (_) {
      error = 'Voice storage unavailable.';
    }
    update();
  }

  @override
  Future<void> download() async {
    await ready;
    if (disposed || progress != null || installed) return;
    if (install == null) {
      await _check();
      if (install == null) return;
    }
    progress = 0;
    error = null;
    update();
    final request = client = http.Client();
    try {
      await install!.download(request, (part) {
        if (part == 1 || part - progress! >= .01) {
          progress = part;
          update();
        }
      });
      installed = true;
    } on FormatException catch (e) {
      error = '${e.message}. Please retry.';
    } on HttpException catch (e) {
      error = '${e.message}. Please retry.';
    } on TimeoutException {
      error = 'Download timed out. Please retry.';
    } on http.ClientException {
      error = 'Could not reach the voice server. Please retry.';
    } on FileSystemException {
      error = 'Could not save the voice. Check storage and permissions.';
    } on ProcessException {
      error = 'Could not start the archive extractor.';
    } catch (_) {
      error = 'Voice installation failed. Please retry.';
    } finally {
      request.close();
      client = null;
      progress = null;
      update();
    }
  }

  @override
  Future<void> remove() async {
    await stop();
    buffer.cancel(clear: true);
    pythonVoice?.close();
    pythonVoice = null;
    final old = model;
    model = null;
    installed = false;
    error = null;
    await old?.close();
    try {
      final dir = install!.destination;
      if (await dir.exists()) await dir.delete(recursive: true);
    } catch (_) {
      error = 'Could not remove the voice.';
    }
    update();
  }

  @override
  Future<void> preview() async {
    if (previewing) {
      await stop();
      return;
    }
    previewPosition = 0;
    previewing = true;
    update();
    try {
      await speak(pack.sample, 1, (start, _) {
        previewPosition = start / pack.sample.length;
        update();
      });
    } finally {
      previewing = false;
      update();
    }
  }

  @override
  Future<void> stop() async {
    epoch++;
    if (generating) {
      generating = false;
      pythonVoice?.close();
      pythonVoice = null;
    }
    buffer.cancel();
    playback.stop();
  }

  ClipRequest request(String text, double speed) =>
      (text: text, locale: pack.name, speed: adjust ? 1.0 : speed);
  bool get adjust => pack == VoicePack.pocket || pack == VoicePack.qwen;

  Future<VoiceClip?> _render(ClipRequest input) async {
    final root = install!.destination.path;
    final tmp = await Directory.systemTemp.createTemp('tpr-speech-');
    final file = File('${tmp.path}/sentence.wav');
    final id = epoch;
    try {
      if (disposed || !installed) return null;
      generating = true;
      final int? duration;
      if (pack.usesPython) {
        pythonVoice ??= PythonVoice(root, pack);
        duration =
            await pythonVoice!.render(input.text, file.path, input.speed);
      } else {
        model ??= VoiceWorker(root, pack);
        duration = await model!.render(input.text, input.speed, file.path);
      }
      if (duration == null || duration <= 0) return null;
      return (bytes: await file.readAsBytes(), duration: duration);
    } catch (_) {
      if (id == epoch) {
        pythonVoice?.close();
        pythonVoice = null;
      }
      rethrow;
    } finally {
      generating = false;
      await tmp.delete(recursive: true);
    }
  }

  @override
  Future<bool> prepare(String text, double speed) async =>
      installed && !disposed && await buffer.load(request(text, speed)) != null;

  @override
  Future<bool> speak(
      String text, double speed, void Function(int, int) highlight) async {
    final id = epoch;
    await ready;
    if (id != epoch || disposed) return true;
    if (!installed) return false;
    try {
      final clip = await buffer.load(request(text, speed));
      if (id != epoch) return true;
      if (clip == null) return false;
      if (error != null) {
        error = null;
        update();
      }
      await playback.play(clip, text, 'wav', adjust ? speed : 1, highlight);
      return true;
    } catch (_) {
      if (epoch != id) return true;
      error = 'Local playback failed. Using the system voice.';
      update();
      return false;
    }
  }

  @override
  void dispose() {
    disposed = true;
    client?.close();
    stop();
    buffer.cancel(clear: true);
    model?.close();
    pythonVoice?.close();
    super.dispose();
  }
}

class _ClipPlayback {
  Completer<void>? interrupted;
  void stop() {
    final done = interrupted;
    interrupted = null;
    if (done != null && !done.isCompleted) done.complete();
  }

  Future<void> play(VoiceClip clip, String text, String extension, double rate,
      void Function(int, int) highlight) async {
    stop();
    final done = interrupted = Completer<void>();
    Directory? tmp;
    AudioPlayer? output;
    StreamSubscription<Duration>? position;
    StreamSubscription<void>? completion;
    try {
      tmp = await Directory.systemTemp.createTemp('tpr-play-');
      final file = File('${tmp.path}/speech.$extension');
      await file.writeAsBytes(clip.bytes);
      if (done.isCompleted) return;
      final audio = output = AudioPlayer();
      await audio
          .setSource(DeviceFileSource(file.path))
          .timeout(const Duration(seconds: 8));
      final duration =
          clip.duration ?? (await audio.getDuration())?.inMilliseconds;
      if (done.isCompleted) return;
      if (duration == null || duration <= 0) {
        throw StateError('Missing clip duration');
      }
      final words =
          RegExp(r'[\p{L}\p{M}]+', unicode: true).allMatches(text).toList();
      // Local synthesis exposes sentence duration, but no word timing events.
      var at = -1;
      position = audio.onPositionChanged.listen((d) {
        if (done.isCompleted || words.isEmpty) return;
        final offset = d.inMilliseconds * text.length / duration;
        var i = 0;
        while (i + 1 < words.length && words[i + 1].start <= offset) {
          i++;
        }
        if (at != i) {
          at = i;
          highlight(words[i].start, words[i].end);
        }
      });
      completion = audio.onPlayerComplete.listen((_) {
        if (!done.isCompleted) done.complete();
      });
      await audio.resume();
      if (!done.isCompleted && ClipAudio.failed != null) {
        unawaited(ClipAudio.append(clip.bytes, extension, rate));
      }
      if (rate != 1 && !done.isCompleted) await audio.setPlaybackRate(rate);
      await done.future
          .timeout(Duration(milliseconds: (duration / rate).ceil() + 5000));
    } finally {
      if (identical(interrupted, done)) interrupted = null;
      await position?.cancel();
      await completion?.cancel();
      try {
        await output?.dispose();
      } catch (_) {}
      if (tmp != null && await tmp.exists()) await tmp.delete(recursive: true);
    }
  }
}

SystemSpeech? createSystemSpeech(FlutterTts speech) =>
    Platform.isMacOS || Platform.isAndroid || Platform.isIOS
        ? _SystemSpeech(speech)
        : null;

class _SystemSpeech implements SystemSpeech {
  _SystemSpeech(this.speech);
  final FlutterTts speech;
  static const channel = MethodChannel('tpr/system_audio');
  late final buffer = VoiceBuffer(_render);
  final playback = _ClipPlayback();
  int epoch = 0;
  bool unavailable = false;
  String get extension => Platform.isAndroid ? 'wav' : 'caf';
  ClipRequest request(String text, String locale) =>
      (text: text, locale: locale, speed: 1.0);

  Future<VoiceClip?> _render(ClipRequest input) async {
    if (unavailable) return null;
    try {
      if (Platform.isMacOS) {
        final data = await channel.invokeMethod<Uint8List>('render', {
          'text': input.text,
          'language': input.locale
        }).timeout(const Duration(seconds: 30));
        if (data == null || data.isEmpty) return null;
        return (bytes: data, duration: null);
      }
      final tmp = await Directory.systemTemp.createTemp('tpr-system-');
      try {
        final file = File('${tmp.path}/speech.$extension');
        if (await speech.setLanguage(input.locale) == 0) return null;
        await speech.setSpeechRate(.45);
        await speech.awaitSynthCompletion(true);
        final result = await speech
            .synthesizeToFile(input.text, file.path, true)
            .timeout(const Duration(seconds: 30));
        if (result != 1 || !await file.exists()) return null;
        return (bytes: await file.readAsBytes(), duration: null);
      } finally {
        await speech.awaitSynthCompletion(false);
        await tmp.delete(recursive: true);
      }
    } on MissingPluginException {
      unavailable = true;
      return null;
    } on TimeoutException {
      unavailable = true;
      return null;
    }
  }

  @override
  Future<bool> prepare(String text, String locale) async =>
      !unavailable && await buffer.load(request(text, locale)) != null;

  @override
  Future<bool> speak(String text, String locale, double speed,
      void Function(int, int) highlight, {String? document}) async {
    if (unavailable) return false;
    final id = epoch;
    try {
      final clip = await buffer.load(request(text, locale));
      if (epoch != id) return true;
      if (clip == null) return false;
      await playback.play(clip, text, extension, speed, highlight);
      return true;
    } catch (_) {
      return epoch != id;
    }
  }

  @override
  void stop({bool clear = false}) {
    epoch++;
    buffer.cancel(clear: clear);
    playback.stop();
  }
}
