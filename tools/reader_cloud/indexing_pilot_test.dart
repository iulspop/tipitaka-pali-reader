// Run under flutter test to use the reader's asset bundle and corpus code.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:html/parser.dart' as html;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_corpus.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/indexing_pilot.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';
import 'package:tipitaka_pali/reader/pack_store.dart';

Future<List<Passage>> document(CloudCorpus corpus, Place start) async {
  final range = await DocumentRange.resolve(corpus, start);
  final rows = <Passage>[];
  var cursor = Place(start.book, range.start);
  while (true) {
    final batch = await corpus.read(cursor, language: 'en', count: 128);
    rows.addAll(batch.takeWhile((row) => range.contains(row.place)));
    if (batch.length < 128 || !range.contains(batch.last.place)) break;
    final last = batch.last.place;
    cursor = Place(last.book, last.para, last.line + 1);
  }
  return rows;
}

// Release packs already exist on disk. Background prefetches must never
// rewrite them or race a temporary cache directory during teardown.
class _ReleaseCache extends PackCache {
  _ReleaseCache() : super(Directory('build/content'));

  @override
  Future<void> put(String key, Uint8List bytes) async {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('export and verify the crawler pilot from Flutter release data',
      () async {
    final client = MockClient((req) async => http.Response.bytes(
        await File('build/content/${req.url.pathSegments.last}').readAsBytes(),
        200));
    addTearDown(client.close);
    final corpus = CloudCorpus(PackStore(
        Uri.parse('https://pilot.invalid/content/'), _ReleaseCache(), client));
    await corpus.load();
    final documents = <String, String>{};
    final escape = const HtmlEscape().convert;
    final targets = {
      for (final path in pilotPaths) path: (await pilotDocument(corpus, path))!
    };
    final nav = targets.entries
        .map((e) => '<a href="${e.key}">${escape(e.value.title)}</a>')
        .join(' ');
    for (final entry in targets.entries) {
      final title = escape(entry.value.title);
      final rows = await document(corpus, entry.value.place!);
      expect(rows, isNotEmpty);
      final output = StringBuffer(
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>$title | TPR</title><link rel="canonical" href="${entry.key}"></head><body><main><article><h1>$title</h1>');
      for (final row in rows) {
        final tag = row.heading ? 'h2' : 'p';
        output.write('<$tag id="p${row.place.para}-${row.place.line}">');
        if (row.pali.isNotEmpty) {
          output.write('<span lang="pi">${escape(row.pali)}</span>');
        }
        if (row.translation.isNotEmpty) {
          output.write(' <span lang="en">${escape(row.translation)}</span>');
        }
        output.writeln('</$tag>');
      }
      output.write('</article></main><nav>$nav</nav></body></html>');
      final markup = output.toString();
      final elements = html.parse(markup).querySelectorAll('article [id]');
      expect(elements.map((e) => e.id).toSet(), hasLength(rows.length));
      for (final (i, row) in rows.indexed) {
        expect(elements[i].querySelector('[lang=pi]')?.text ?? '', row.pali);
        expect(elements[i].querySelector('[lang=en]')?.text ?? '',
            row.translation);
      }
      stdout.writeln(
          '${entry.key} ${entry.value.title} ${rows.length} rows through ${rows.last.place.key}');
      documents[entry.key] = markup;
    }
    await File('build/crawler-pilot.json').writeAsString(jsonEncode(documents));
  });
}
