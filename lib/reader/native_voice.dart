import 'dart:async';
import 'dart:io';
import 'dart:ffi' show Abi;
import 'package:audioplayers/audioplayers.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'python_voice.dart';
import 'voice.dart';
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
  Completer<void>? interrupted;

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
    final done = interrupted;
    interrupted = null;
    if (done != null && !done.isCompleted) done.complete();
  }

  @override
  Future<bool> speak(
      String text, double speed, void Function(int, int) highlight) async {
    final id = epoch;
    await ready;
    if (id != epoch || disposed) return true;
    if (!installed) return false;
    Directory? tmp;
    AudioPlayer? output;
    StreamSubscription<Duration>? position;
    StreamSubscription<void>? completion;
    final done = Completer<void>();
    interrupted = done;
    try {
      final root = install!.destination.path;
      tmp = await Directory.systemTemp.createTemp('tpr-speech-');
      final file = '${tmp.path}/sentence.wav';
      if (id != epoch) return true;
      final int? rendered;
      generating = true;
      try {
        if (pack.usesPython) {
          pythonVoice ??= PythonVoice(root, pack);
          rendered = await pythonVoice!.render(text, file, speed);
        } else {
          model ??= VoiceWorker(root, pack);
          rendered = await model!.render(text, speed, file);
        }
      } finally {
        if (id == epoch) generating = false;
      }
      if (id != epoch) return true;
      final duration = rendered;
      if (duration == null) return false;
      if (error != null) {
        error = null;
        update();
      }
      final audio = output = AudioPlayer();
      final words =
          RegExp(r'[\p{L}\p{M}]+', unicode: true).allMatches(text).toList();
      // Local synthesis exposes sentence duration, but no word timing events.
      var at = -1;
      position = audio.onPositionChanged.listen((d) {
        if (epoch != id || words.isEmpty) return;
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
      await audio
          .play(DeviceFileSource(file))
          .timeout(const Duration(seconds: 8));
      final adjust = pack == VoicePack.pocket || pack == VoicePack.qwen;
      if (adjust && speed != 1) {
        await audio.setPlaybackRate(speed);
      }
      await done.future.timeout(Duration(
          milliseconds: (duration / (adjust ? speed : 1)).ceil() + 5000));
      return true;
    } catch (_) {
      if (epoch != id) return true;
      pythonVoice?.close();
      pythonVoice = null;
      error = 'Local playback failed. Using the system voice.';
      update();
      return false;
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

  @override
  void dispose() {
    disposed = true;
    client?.close();
    stop();
    model?.close();
    pythonVoice?.close();
    super.dispose();
  }
}
