import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/cloud_corpus.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';
import 'package:tipitaka_pali/reader/narration_boundaries.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/pack_store.dart';
import 'package:tipitaka_pali/reader/workspace.dart';

class _Release extends PackCache {
  _Release() : super(Directory('build/content'));
  @override
  Future<Uint8List?> read(String key) =>
      super.read(key.startsWith('manifest-') ? 'manifest.json' : key);
  @override
  Future<void> put(String key, Uint8List bytes) =>
      throw StateError('Read-only release');
}

// Cache a volume once while resolving overlapping chapter and book ranges.
class _CatalogCorpus extends CloudCorpus {
  _CatalogCorpus(super.store);
  String? volume;
  List<Passage> rows = [];

  @override
  Future<List<Passage>> read(Place p,
      {String language = '',
      bool variants = false,
      int count = 100,
      bool before = false}) async {
    if (isChantingBook(p.book)) {
      return super.read(p, language: language, count: count);
    }
    if (volume != p.book) {
      rows = await super
          .read(Place(p.book, 0, 0), language: 'en', count: 10000000);
      volume = p.book;
    }
    var lo = 0, hi = rows.length;
    while (lo < hi) {
      final mid = (lo + hi) ~/ 2;
      final at = rows[mid].place;
      if (at.para < p.para || (at.para == p.para && at.line < p.line)) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return rows.sublist(lo, (lo + count).clamp(lo, rows.length));
  }
}

Future<void> _writeMap(AudioPlan plan, List<Passage> rows,
    {String? alias}) async {
  if (!const bool.fromEnvironment('TIMINGS')) return;
  final output = await Directory(alias != null
          ? 'build/narration/alias-maps'
          : const bool.fromEnvironment('FULL')
              ? 'build/narration/catalog-maps'
              : 'build/narration/maps')
      .create(recursive: true);
  var previous = -1;
  final sections = <int>{};
  final lines = <List<Object>>[];
  for (final (i, batch) in plan.groups.indexed) {
    for (final line in batch.alignment) {
      final row = line.position ~/ 2;
      for (var j = previous + 1; j <= row; j++) {
        if (rows[j].heading) sections.add(i);
      }
      previous = row;
      lines.add([
        i,
        rows[row].place.key,
        line.position.isEven ? 'pi' : 'en',
        line.start,
        [
          for (final (offset, start, end) in line.words) [offset, start, end]
        ]
      ]);
    }
  }
  await File('${output.path}/${alias ?? plan.id}.json')
      .writeAsString(jsonEncode({
    'plan': plan.id,
    'sections': sections.toList(),
    'lines': lines,
  }));
}

Future<void> _exportAll(_CatalogCorpus corpus) async {
  const shards = int.fromEnvironment('SHARDS', defaultValue: 1);
  const shard = int.fromEnvironment('SHARD');
  final output = await Directory(const bool.fromEnvironment('TIMINGS')
          ? 'build/narration/catalog-index/$shard'
          : 'build/audio-catalog/$shard')
      .create(recursive: true);
  final index = File('${output.path}/index').openWrite();
  try {
    for (final (i, book) in corpus.books.keys.indexed) {
      if (i % shards != shard) continue;
      final tree = await corpus.tree(book);
      final positions = <int, Place>{
        for (final node in tree) node.place!.para: node.place!
      };
      if (tree.first.place!.para > 1) positions[1] = Place(book, 1);
      final seen = <String>{};
      for (final at in positions.values) {
        final here = tree.lastWhere((b) => b.place!.para <= at.para,
            orElse: () => tree.first);
        final start =
            at.para < tree.first.place!.para ? at : here.libraryEntry.place!;
        if (!seen.add(start.key)) continue;
        final (rows, _, _) =
            await narrationRows(corpus, at, 'en', false, () => true);
        if (rows.isEmpty) continue;
        try {
          final plan = AudioPlan(rows);
          if (plan.groups.isEmpty) continue;
          await _writeMap(plan, rows);
          if (!const bool.fromEnvironment('TIMINGS')) {
            await File('${output.path}/${plan.id}').writeAsString(plan.catalog);
          }
          index.writeln('${start.key} ${plan.id}');
        } catch (e) {
          stdout.writeln('FAILED ${start.key} $e');
          rethrow;
        }
      }
      stdout.writeln('Done $book');
    }
  } finally {
    await index.close();
  }
}

// Freeze group starts from the outgoing release before editing translations.
// Keep earlier layouts to preserve IDs for listeners with older packs.
Future<void> _freeze(_CatalogCorpus corpus) async {
  final layouts = {
    for (final entry in narrationBoundaries.entries)
      entry.key: Map<String, String>.of(entry.value),
  };
  final index = jsonDecode(await File(const String.fromEnvironment(
    'RELEASE_INDEX',
    defaultValue: 'build/narration/release/index.json',
  )).readAsString()) as Map;
  final published = (index['documents'] as Map).keys.cast<String>().toSet();
  final remaining = {...published};
  var edits = 0, changed = 0, largest = 0;
  final count = remaining.length;
  for (var shard = 0;
      shard < const int.fromEnvironment('SHARDS', defaultValue: 8);
      shard++) {
    for (final line
        in await File('build/audio-catalog/$shard/index').readAsLines()) {
      final parts = line.split(' ');
      if (!published.contains(parts.last)) continue;
      remaining.remove(parts.last);
      final (rows, _, _) = await narrationRows(
          corpus, Place.parse(parts.first), 'en', false, () => true);
      final starts = <int>{};
      final plan = AudioPlan(rows, captureStarts: starts);
      expect(plan.id, parts.last, reason: parts.first);
      starts.remove(0);
      if (starts.isEmpty) continue;
      final frozen = AudioPlan(rows, boundaries: starts);
      expect(frozen.id, plan.id);
      expect(frozen.index, plan.index);
      if (const bool.fromEnvironment('AUDIT_EDITS')) {
        final candidates = plan.index.keys.where((p) => p.isOdd).toList();
        for (final position in {
          for (var n = 0; n < 8 && candidates.isNotEmpty; n++)
            candidates[n * candidates.length ~/ 8]
        }) {
          final i = position ~/ 2;
          final old = rows[i];
          for (final text in [
            'Short.',
            '${old.translation} ${"Longer translation. " * 8}'
          ]) {
            final edited = [...rows]..[i] = Passage(old.place, old.pali,
                translation: text,
                heading: old.heading,
                chantNote: old.chantNote);
            final greedy = AudioPlan(edited, boundaries: {});
            final stable = AudioPlan(edited);
            final affected = plan.index[position]!;
            int lost(AudioPlan after) {
              var lost = 0;
              for (final (g, group) in plan.groups.indexed) {
                if (g == affected) continue;
                final at = after.index[group.last];
                if (at == null || after.groups[at].text != group.text) lost++;
              }
              return lost;
            }

            expect(lost(stable), 0,
                reason: '${old.place.key}, group $affected');
            final churn = lost(greedy);
            if (churn > largest) largest = churn;
            changed += churn;
            edits++;
          }
        }
      }
      layouts.putIfAbsent(
              rows.first.place.key, () => {})[AudioPlan.layoutId(rows)] =
          starts.join(',');
    }
  }
  expect(remaining, isEmpty);
  if (const bool.fromEnvironment('AUDIT_EDITS')) {
    stdout.writeln(
        'Audited $edits edits, greedy lost $changed unchanged groups (peak $largest), frozen lost 0');
    return;
  }
  final file = File('build/narration/narration_boundaries.dart');
  await file.writeAsString([
    '// Generated by tools/audio/catalog_test.dart with FREEZE_GROUPS.',
    'const narrationBoundaries = <String, Map<String, String>>{',
    for (final key in layouts.keys.toList()..sort()) ...[
      '  ${jsonEncode(key)}: {',
      for (final id in layouts[key]!.keys.toList()..sort())
        '    "$id": "${layouts[key]![id]}",',
      '  },',
    ],
    '};',
    '',
  ].join('\n'));
  stdout.writeln('Verified $count plans. Wrote ${file.path}');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Export the shared narration catalog from release packs', () async {
    final store = PackStore(Uri.parse('https://example.invalid/content/'),
        _Release(), MockClient((_) async => throw StateError('Offline only')),
        offline: true);
    final corpus = _CatalogCorpus(store);
    await corpus.load();
    expect(corpus.languages, contains('en'));
    if (const bool.fromEnvironment('FREEZE_GROUPS')) return _freeze(corpus);
    if (const bool.fromEnvironment('ALIASES')) {
      final entries = <String, List<String>>{};
      for (var i = 0;
          i < const int.fromEnvironment('SHARDS', defaultValue: 8);
          i++) {
        for (final line
            in await File('build/audio-catalog/$i/index').readAsLines()) {
          final parts = line.split(' ');
          entries.putIfAbsent(parts.last, () => []).add(parts.first);
        }
      }
      final aliases = <String, String>{
        for (final entry in entries.entries)
          if (entry.value.length > 1)
            for (final at in entry.value) at: entry.key
      };
      for (final key in aliases.keys.toList()..sort()) {
        final (rows, _, _) = await narrationRows(
            corpus, Place.parse(key), 'en', false, () => true);
        final plan = AudioPlan(rows);
        expect(plan.id, aliases[key], reason: key);
        await _writeMap(plan, rows, alias: base64Url.encode(utf8.encode(key)));
      }
      stdout.writeln('Exported ${aliases.length} shared addresses');
      return;
    }
    if (const bool.fromEnvironment("FULL")) return _exportAll(corpus);
    final output =
        await Directory('tools/audio/catalog').create(recursive: true);
    const selections =
        String.fromEnvironment('DOCUMENTS', defaultValue: 'SN 22.59');
    for (final title in selections.split(',')) {
      final place = title.contains(':')
          ? Place.parse(title)
          : (await corpus.titles(title)).first.place;
      final (rows, _, doc) =
          await narrationRows(corpus, place, 'en', false, () => true);
      final plan = AudioPlan(rows);
      expect(plan.groups, isNotEmpty);
      await _writeMap(plan, rows);
      await File('${output.path}/${plan.id}').writeAsString(plan.catalog);
      stdout
          .writeln('${doc.label} · ${plan.groups.length} groups · ${plan.id}');
    }
  }, timeout: const Timeout(Duration(minutes: 30)));
}
