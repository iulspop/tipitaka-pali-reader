// Run under flutter test to use the reader's asset bundle and corpus code.
import 'dart:convert';
import 'dart:io';
import 'package:tipitaka_pali/utils/pali_script.dart';
import 'package:tipitaka_pali/reader/route_scripts.dart';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:html/parser.dart' as html;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/cloud_corpus.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/reading_address.dart';
import 'package:tipitaka_pali/reader/indexing_pilot.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';
import 'package:tipitaka_pali/reader/pack_store.dart';

Future<List<Passage>> document(CloudCorpus corpus, Place start, {String language = "en"}) async {
  final range = await DocumentRange.resolve(corpus, start);
  final rows = <Passage>[];
  var cursor = Place(start.book, range.start);
  while (true) {
    final batch = await corpus.read(cursor, language: language, count: 128);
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
    for (final work in reviewedWorks) {
      final branch = await corpus.at(Place(work.book, work.start));
      expect(branch.place?.para, work.start);
      if (branch.ref.isNotEmpty) {
        expect(branch.ref.replaceAll(' ', '').toLowerCase(), work.key);
      }
      final range = await DocumentRange.resolve(corpus, branch.place!);
      expect(range.end, work.end, reason: work.key);
    }
    expect(
        (await pilotLocation(
                corpus, Uri.parse('/read/annya_chant_daily~1#p770-1')))
            ?.key,
        'annya_chant_daily:770:1');
    expect(
        (await pilotLocation(corpus, Uri.parse('/read/mn10/en?from=p313-1')))
            ?.key,
        'M-i:313:1');
    expect(
        await pilotLocation(corpus, Uri.parse('/read/mn10/en?from=p313-999')),
        isNull);
    final layers = <String, Object>{};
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
      final middle = rows[rows.length ~/ 2].place;
      final url = Uri.parse(entry.key);
      expect(
          (await pilotLocation(corpus,
                  url.replace(fragment: 'p${middle.para}-${middle.line}')))
              ?.key,
          middle.key);
      for (final invalid in ['p99999999-1', 'p1-0', 'bogus']) {
        expect(
            (await pilotLocation(corpus, url.replace(fragment: invalid)))?.key,
            entry.value.place!.key);
      }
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
      final work = ReadingAddress.parse(url)!.work;
      String digest(List<String> values) =>
          sha256.convert(utf8.encode(jsonEncode(values))).toString();
      final ids = rows.map((r) => passageAnchor(r.place)).toList();
      final pali = rows.map((r) => r.pali).toList();
      final english = rows.map((r) => r.translation).toList();
      final translations = {'en': english};
      if (work.source != 'tpr-chanting') {
        for (final lang in corpus.languages.where((l) => l != 'en')) {
          final translated = await document(corpus,entry.value.place!,language:lang);
          expect(translated.map((r)=>r.place.key), rows.map((r)=>r.place.key));
          final values = translated.map((r)=>r.translation).toList();
          if(values.any((v)=>v.isNotEmpty)) translations[lang]=values;
        }
      }
      layers[work.key] = {
        'title': entry.value.title,
        'ids': ids,
        'headings': [
          for (final r in rows)
            if (r.heading) passageAnchor(r.place)
        ],
        'source': work.source,
        'texts': {'pi': pali, ...translations},
        'revisions': {
          'pi': digest([...ids, ...pali]),
          for(final pair in translations.entries) pair.key: digest([...ids, ...pair.value])
        },
        'scripts': {
          for (final entry in routeScripts.entries)
            if (entry.key != 'latn')
              entry.key: [
                for (final r in rows)
                  r.chantMetadata
                      ? r.pali
                      : PaliScript.getScriptOf(
                          script: entry.value, romanText: r.pali)
              ]
        }
      };
    }
    await File('build/reader-layers.json').writeAsString(jsonEncode(layers));
    await File('build/reader-registry.json')
        .writeAsString(jsonEncode(reviewedWorks));
    await File('build/crawler-pilot.json').writeAsString(jsonEncode(documents));
    final inputs = {
      'content/manifest.json': 'build/content/manifest.json',
      'assets/assets/chanting.json.gz': 'assets/chanting.json.gz',
    };
    await File('build/crawler-pilot-inputs.json').writeAsString(jsonEncode({
      for (final input in inputs.entries)
        input.key:
            sha256.convert(File(input.value).readAsBytesSync()).toString()
    }));
  });
}
