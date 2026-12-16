import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/cloud_corpus.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';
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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Export the shared narration catalog from release packs', () async {
    final store = PackStore(Uri.parse('https://example.invalid/content/'),
        _Release(), MockClient((_) async => throw StateError('Offline only')),
        offline: true);
    final corpus = _CatalogCorpus(store);
    await corpus.load();
    expect(corpus.languages, contains('en'));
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
