import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show ValueNotifier;
import 'package:http/http.dart' as http;

import 'corpus.dart';
import 'narration_store.dart';
import 'eleven.dart';
import 'speech_pcm.dart';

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

class _CloudClip {
  late final Future<GeorgeRecording> audio;
  bool generating = false;
}

class CloudAudio {
  final String endpoint;
  final http.Client client;
  final NarrationStore? store;
  CloudAudio(this.endpoint, this.client, {this.store});
  final _clips = <(AudioPlan, int), _CloudClip>{};
  final generating = ValueNotifier(false);
  _CloudClip? _active;

  Future<GeorgeRecording> _load(
      AudioPlan plan, int group, _CloudClip clip) async {
    try {
      GeorgeRecording decode(Uint8List data) {
        final end = 4 + ByteData.sublistView(data).getUint32(0);
        final times = jsonDecode(utf8.decode(data.sublist(4, end))) as List;
        return GeorgeRecording.cloud(
            plan.groups[group], data.sublist(end), times);
      }

      if (store != null) {
        try {
          final bytes = await store!.group(plan.id, group);
          if (bytes != null) return decode(bytes);
        } catch (_) {
          // A failed immutable fetch can still use the legacy cache.
        }
        if (store!.offline()) throw const ElevenError('Audio not downloaded.');
      }
      final uri = Uri.parse('$endpoint/v1/${plan.id}/$group');
      final check = uri.replace(queryParameters: {'check': '1'});
      for (var i = 0; i < 60; i++) {
        final response = await client
            .post(i == 0 ? check : uri)
            .timeout(const Duration(minutes: 2));
        if (i == 0 && response.statusCode == 204) {
          clip.generating = true;
          if (identical(_active, clip)) generating.value = true;
          continue;
        }
        if (response.statusCode == 202) {
          await Future<void>.delayed(const Duration(seconds: 1));
          continue;
        }
        if (response.statusCode == 404) {
          throw const ElevenError(
              'George is not available for this edition yet.');
        }
        if (response.statusCode != 200) break;
        final data = response.bodyBytes;
        return decode(data);
      }
    } on ElevenError {
      rethrow;
    } catch (_) {
      // Avoid exposing networking and decoder details to the listener.
    }
    throw const ElevenError('George is temporarily unavailable.');
  }

  _CloudClip _get(AudioPlan plan, int group) {
    final key = (plan, group);
    if (_clips.containsKey(key)) return _clips[key]!;
    while (_clips.length >= 3) {
      _clips.remove(_clips.keys.first);
    }
    final clip = _clips[key] = _CloudClip();
    clip.audio = _load(plan, group, clip);
    unawaited(clip.audio.then<void>((_) {
      clip.generating = false;
    }, onError: (Object error) {
      if (identical(_clips[key], clip)) _clips.remove(key);
    }));
    return clip;
  }

  // Only use the current or already-prefetching group. Looking ahead must
  // never trigger another synthesis request or change the loading indicator.
  Future<SpeechPcm?> bufferedSentence(AudioPlan plan, int position) async {
    final clip = _clips[(plan, plan.index[position])];
    if (clip == null) return null;
    try {
      return (await clip.audio).sentence(position);
    } on ElevenError {
      return null; // Foreground playback handles retries and device fallback.
    }
  }

  Future<GeorgeRecording> playFrom(
      AudioPlan plan, int position, bool Function() current) async {
    final i = plan.index[position]!;
    // A prefetch may already be generating when playback catches up.
    final clip = _active = _get(plan, i);
    generating.value = clip.generating;
    try {
      final recording = await clip.audio;
      if (current() && i + 1 < plan.groups.length) _get(plan, i + 1);
      return recording;
    } finally {
      if (identical(_active, clip)) {
        _active = null;
        generating.value = false;
      }
    }
  }
}
