import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;

import 'corpus.dart';
import 'eleven.dart';

/// Even positions are Pāḷi, odd positions English. These never change when
/// a listener mutes one language. The catalogue exporter uses this same plan.
class AudioPlan {
  final groups = <GeorgeBatch>[];
  final index = <int, int>{};
  late final String catalog = jsonEncode(groups.map((b) => b.text).toList());
  late final String id = sha256.convert(utf8.encode(catalog)).toString();

  AudioPlan(List<Passage> rows) {
    final pending = <(int, String)>[];
    var length = 0;
    void finish() {
      if (pending.isEmpty) return;
      final batch = GeorgeBatch(pending);
      if (batch.text.isNotEmpty) {
        for (final (position, _) in pending) {
          if (batch.contains(position)) index[position] = groups.length;
        }
        groups.add(batch);
      }
      pending.clear();
      length = 0;
    }

    for (var i = 0; i < rows.length; i++) {
      final pair = [
        (2 * i, rows[i].speechText(true)),
        (2 * i + 1, rows[i].speechText(false))
      ];
      final size = pair[0].$2.length + pair[1].$2.length + 4;
      if (length + size > 380) finish();
      for (final line in pair) {
        if (length + line.$2.length + 2 > GeorgeBatch.limit) finish();
        pending.add(line);
        length += line.$2.length + 2;
      }
    }
    finish();
  }
}

class CloudAudio {
  final String endpoint;
  final http.Client client;
  CloudAudio(this.endpoint, this.client);
  final _clips = <(AudioPlan, int), Future<GeorgeRecording>>{};

  Future<GeorgeRecording> _load(AudioPlan plan, int group) async {
    try {
      final uri = Uri.parse('$endpoint/v1/${plan.id}/$group');
      for (var i = 0; i < 60; i++) {
        final response =
            await client.post(uri).timeout(const Duration(minutes: 2));
        if (response.statusCode == 202) {
          await Future<void>.delayed(const Duration(seconds: 1));
          continue;
        }
        if (response.statusCode == 404) {
          throw const ElevenError(
              'George is not available for this edition yet.');
        }
        if (response.statusCode == 429) {
          throw const ElevenError('Today’s narration limit has been reached.');
        }
        if (response.statusCode != 200) break;
        final data = response.bodyBytes;
        final end = 4 + ByteData.sublistView(data).getUint32(0);
        final times = jsonDecode(utf8.decode(data.sublist(4, end))) as List;
        return GeorgeRecording.cloud(
            plan.groups[group], data.sublist(end), times);
      }
    } on ElevenError {
      rethrow;
    } catch (_) {
      // Avoid exposing networking and decoder details to the listener.
    }
    throw const ElevenError('George is temporarily unavailable.');
  }

  Future<GeorgeRecording> _get(AudioPlan plan, int group) {
    final key = (plan, group);
    if (_clips.containsKey(key)) return _clips[key]!;
    while (_clips.length >= 3) {
      _clips.remove(_clips.keys.first);
    }
    final result = _load(plan, group);
    _clips[key] = result;
    unawaited(result.then<void>((_) {}, onError: (Object error) {
      if (identical(_clips[key], result)) _clips.remove(key);
    }));
    return result;
  }

  Future<GeorgeRecording> playFrom(
      AudioPlan plan, int position, bool Function() current) async {
    final i = plan.index[position]!;
    final clip = await _get(plan, i);
    if (current() && i + 1 < plan.groups.length) unawaited(_get(plan, i + 1));
    return clip;
  }
}
