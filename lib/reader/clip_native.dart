import 'dart:io';
import 'dart:math' as math;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as path;
import 'clip_audio.dart' show ClipAudio;

class ClipRecorder {
  static const channel = MethodChannel('tpr/reading_clip');
  final _encoder =
      Platform.isIOS || Platform.isMacOS ? null : FileClipEncoder();
  String? _movie;
  bool get png => _encoder != null;

  Future<void> begin() async {
    if (_encoder != null) return _encoder!.begin();
    await channel.invokeMethod<void>('begin');
  }

  void listen() {
    ClipAudio.write = (data, format, rate) async {
      if (_encoder != null) return _encoder!.sound(data, rate);
      await channel.invokeMethod<void>(
          'sound', {'audio': data, 'format': format, 'rate': rate});
    };
  }

  Future<bool> frame(Uint8List bytes) async {
    if (_encoder != null) return _encoder!.frame(bytes);
    return await channel.invokeMethod<bool>('frame', bytes) == true;
  }

  Future<void> finish() async {
    _movie = _encoder != null
        ? await _encoder!.finish()
        : await channel.invokeMethod<String>('finish');
  }

  Future<bool> save() async {
    if (Platform.isMacOS) {
      return await channel.invokeMethod<bool>('save') == true;
    }
    final file = File(_movie!);
    final mobile = Platform.isAndroid || Platform.isIOS;
    final target = await FilePicker.platform.saveFile(
        fileName: 'TPR Reading.mp4',
        type: FileType.custom,
        allowedExtensions: ['mp4'],
        bytes: mobile ? await file.readAsBytes() : null);
    if (target == null) return false;
    if (!mobile) await file.copy(target);
    return true;
  }

  Future<void> discard() async {
    if (_encoder != null) return _encoder!.discard();
    await channel.invokeMethod<void>('discard');
  }
}

/// Android runs the same argument list through FFmpegKit as Windows/Linux run
/// through FFmpeg. Keep only changed frames, and bound each audio segment by
/// the actual start of its successor (or the user's stop time).
class FileClipEncoder {
  Directory? _folder;
  final _time = Stopwatch();
  final _frames = <double>[];
  final _sounds = <({double start, double rate})>[];
  final _writes = <Future<void>>[];
  Future<String>? _export;
  String _command = 'ffmpeg';
  double get _now => _time.elapsedMicroseconds / 1000000;
  String _file(String name) => path.join(_folder!.path, name);

  Future<void> begin() async {
    if (!Platform.isAndroid) {
      final bundled = path.join(path.dirname(Platform.resolvedExecutable),
          Platform.isWindows ? 'ffmpeg.exe' : 'ffmpeg');
      if (await File(bundled).exists()) _command = bundled;
      try {
        final probe = await Process.run(_command, ['-version']);
        if (probe.exitCode != 0) {
          throw const ProcessException('ffmpeg', ['-version']);
        }
      } on ProcessException {
        throw PlatformException(
            code: 'encoder',
            message:
                'Install FFmpeg on PATH and reopen TPR to export MP4 clips.');
      }
    }
    _folder = await Directory.systemTemp.createTemp('tpr-reading-');
    _time.start();
  }

  Future<void> _write(String name, Uint8List bytes) {
    final pending = File(_file(name)).writeAsBytes(bytes).then<void>((_) {});
    _writes.add(pending);
    return pending;
  }

  Future<bool> frame(Uint8List bytes) async {
    final index = _frames.length;
    _frames.add(index == 0 ? 0 : _now);
    await _write('frame$index.png', bytes);
    return true;
  }

  Future<void> sound(Uint8List bytes, double rate) {
    final index = _sounds.length;
    _sounds.add((start: _now, rate: rate));
    return _write('audio$index.wav', bytes);
  }

  Future<String> finish() => _export = _encode();

  Future<String> _encode() async {
    final stop = _now;
    if (_sounds.isEmpty || _frames.isEmpty) {
      throw PlatformException(
          code: 'audio',
          message: 'Wait for narration before finishing the clip.');
    }
    await Future.wait(_writes);
    final start = math.max(0.0, _sounds.first.start - .2);
    final list = StringBuffer('ffconcat version 1.0\n');
    for (var i = 0; i < _frames.length; i++) {
      final end = i + 1 < _frames.length ? _frames[i + 1] : stop;
      final duration = end - math.max(start, _frames[i]);
      if (duration <= 0) continue;
      list.writeln('file frame$i.png');
      list.writeln('duration ${duration.toStringAsFixed(6)}');
    }
    list.writeln('file frame${_frames.length - 1}.png');
    await File(_file('frames.txt')).writeAsString(list.toString());

    final args = [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      _file('frames.txt')
    ];
    final filters = <String>[];
    final inputs = StringBuffer();
    for (var i = 0; i < _sounds.length; i++) {
      final sound = _sounds[i];
      final end = i + 1 < _sounds.length ? _sounds[i + 1].start : stop;
      final delay = i == 0 ? sound.start - start : 0.0;
      final length = end - sound.start + delay;
      if (length <= 0) continue;
      args.addAll(['-i', _file('audio$i.wav')]);
      final tempo = math.sqrt(sound.rate);
      final speed = sound.rate == 1 ? '' : 'atempo=$tempo,atempo=$tempo,';
      // The delay and tempo filters can leave discontinuous timestamps.
      // Count output samples before trimming each sentence to the clock.
      filters.add('[${i + 1}:a]aresample=44100,aformat=channel_layouts=mono,'
          '${speed}adelay=${(delay * 1000).round()},'
          'apad,asetpts=N/SR/TB,atrim=duration=${length.toStringAsFixed(6)}[a$i]');
      inputs.write('[a$i]');
    }
    filters.add('${inputs}concat=n=${filters.length}:v=0:a=1[narration]');
    final output = _file('reading.mp4');
    args.addAll([
      '-filter_complex',
      filters.join(';'),
      '-map',
      '0:v',
      '-map',
      '[narration]',
      '-vf',
      Platform.isAndroid ? 'fps=25,format=nv12' : 'fps=25,format=yuv420p',
      '-c:v',
      Platform.isAndroid ? 'h264_mediacodec' : 'libx264',
      '-b:v',
      '2400k',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      // The final repeated image can inherit the preceding frame's duration.
      '-t',
      (stop - start).toStringAsFixed(6),
      '-movflags',
      '+faststart',
      output
    ]);
    if (Platform.isAndroid) {
      try {
        await ClipRecorder.channel.invokeMethod<void>('encode', args);
      } on PlatformException {
        // Some Android devices have no usable hardware AVC encoder. Keep
        // the same MP4 container and use the software MPEG-4 Part 2 codec.
        args[args.indexOf('h264_mediacodec')] = 'mpeg4';
        args[args.indexOf('fps=25,format=nv12')] = 'fps=25,format=yuv420p';
        await ClipRecorder.channel.invokeMethod<void>('encode', args);
      }
    } else {
      final result = await Process.run(_command, args);
      if (result.exitCode != 0) {
        throw PlatformException(
            code: 'encoder',
            message:
                'Could not encode MP4. Check that FFmpeg has H.264 and AAC support.',
            details: result.stderr);
      }
    }
    return output;
  }

  Future<void> discard() async {
    try {
      await Future.wait(_writes);
      await _export;
    } catch (_) {
      // The recording dialog already reported the failure.
    } finally {
      await _folder?.delete(recursive: true);
    }
  }
}
