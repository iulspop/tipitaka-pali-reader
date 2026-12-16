// Local benchmark only. The server replays a fixed, trusted study capture.
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:js_interop';

import 'package:http/http.dart' as http;
import 'package:tipitaka_pali/reader/eleven.dart';
import 'package:tipitaka_pali/reader/eleven_web.dart';
import 'package:tipitaka_pali/reader/speech_pcm.dart';
import 'package:web/web.dart' as web;

Stream<SpeechPcm> replay(http.Client client) async* {
  final request = http.Request('GET', Uri.base.resolve('frames'));
  final response = await client.send(request);
  if (response.statusCode != 200) throw StateError('Missing capture');
  final pending = BytesBuilder();
  var threshold = int.parse(Uri.base.queryParameters['ms']!) * 48;
  var count = 0;
  var last = 0.0;
  await for (final line in response.stream
      .transform(utf8.decoder)
      .transform(const LineSplitter())) {
    if (line.isEmpty) continue;
    final frame = jsonDecode(line);
    final alignment = frame['alignment'];
    if (alignment != null) {
      final starts = alignment['character_start_times_seconds'] as List;
      final chars = alignment['characters'] as List;
      if (starts.length != chars.length) throw FormatException('alignment');
      for (final n in starts.cast<num>()) {
        if (n < last) throw FormatException('order');
        last = n.toDouble();
      }
      count += chars.join().length;
    }
    pending.add(base64Decode(frame['audio_base64']));
    if (pending.length >= threshold) {
      yield SpeechPcm.range(pending.takeBytes());
      threshold = 0;
    }
  }
  if (count != 257 || last > 21.6) {
    throw FormatException('incomplete capture $count');
  }
  if (pending.isNotEmpty) yield SpeechPcm.range(pending.takeBytes());
}

void main() {
  web.document.querySelector('button')!.addEventListener(
      'click',
      ((web.Event _) {
        unawaited(play());
      }).toJS);
}

Future<void> play() async {
  final audio = createEleven().audio;
  final client = http.Client();
  final clips = StreamIterator(replay(client));
  try {
    (audio as GestureAudio).unlock();
    final output = audio as QueuedAudio;
    Future<SpeechPcm?> advance() async =>
        await clips.moveNext() ? clips.current : null;
    var current = await advance();
    while (current != null) {
      final next = advance();
      await output.playQueued(
          current, (_) {}, () => next.onError((_, __) => null));
      current = await next;
    }
    web.document.title = 'done';
  } catch (e) {
    web.document.title = 'error $e';
  } finally {
    await clips.cancel();
    client.close();
    (audio as QueuedAudio).dispose();
  }
}
