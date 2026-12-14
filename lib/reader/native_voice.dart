import 'dart:async';
import 'dart:io';
import 'package:audioplayers/audioplayers.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'voice.dart';
import 'voice_install.dart';
import 'pratham.dart';

ReaderVoice? createLocalVoice() =>
    Platform.isMacOS || Platform.isWindows || Platform.isLinux
        ? _LocalPali()
        : null;

class _LocalPali extends ReaderVoice {
  _LocalPali() {
    ready = _check();
  }
  late final Future<void> ready;
  VoiceInstall? install;
  Pratham? model;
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
      install = VoiceInstall(Directory('${root.path}/voices'));
      installed = await VoiceInstall.valid(install!.destination);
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
    } catch (_) {
      error = 'Download failed. Check your connection and available space.';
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
    previewing = true;
    update();
    try {
      await speak(
          'Namo tassa bhagavato arahato sammāsambuddhassa.', 1, (_, __) {});
    } finally {
      previewing = false;
      update();
    }
  }

  @override
  Future<void> stop() async {
    epoch++;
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
      model ??= Pratham(install!.destination.path);
      tmp = await Directory.systemTemp.createTemp('tpr-speech-');
      final file = '${tmp.path}/sentence.wav';
      final duration = await model!.render(text, speed, file);
      if (id != epoch) return true;
      if (duration == null) return false;
      final audio = output = AudioPlayer();
      final words =
          RegExp(r'[\p{L}\p{M}]+', unicode: true).allMatches(text).toList();
      // Piper exposes sentence duration, but no word timing events.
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
      await done.future.timeout(Duration(milliseconds: duration + 5000));
      return true;
    } catch (_) {
      if (epoch != id) return true;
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
    super.dispose();
  }
}
