import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tipitaka_pali/reader/pack_cache_io.dart';
import 'package:tipitaka_pali/reader/pack_store.dart';
import 'package:tipitaka_pali/reader/cloud_corpus.dart';
import 'package:tipitaka_pali/reader/corpus.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory dir;
  late PackCache cache;
  final url = Uri.parse('https://example.invalid/content/');
  setUp(() async {
    dir = await Directory.systemTemp.createTemp('reader-cache');
    cache = PackCache(dir);
  });
  tearDown(() async {
    await dir.delete(recursive: true);
  });
  test(
      'Concurrent reads share downloads, repair corruption and fail closed offline',
      () async {
    final blob = Uint8List.fromList(gzip.encode(utf8.encode('["ok"]')));
    final key = sha256.convert(blob).toString();
    final ref = [key, blob.length];
    int count = 0;
    final store = PackStore(url, cache, MockClient((request) async {
      expect(request.url, url.resolve(key));
      count++;
      return http.Response.bytes(blob, 200);
    }));
    await Future.wait([store.ensure(ref), store.ensure(ref)]);
    expect(count, 1);
    await cache.put(key, Uint8List(2));
    await store.ensure(ref);
    expect(count, 2);
    store.offline = true;
    expect(await store.get(ref), ['ok']);
    await expectLater(store.ensure(['a' * 64, 1]), throwsStateError);
    expect(count, 2);
  });
  test(
      'Release reads, local search, dictionary, commentary and restart without network',
      () async {
    final requests = <String>[];
    final client = MockClient((request) async {
      expect(request.url.query, isEmpty);
      final key = request.url.pathSegments.last;
      requests.add(key);
      return http.Response.bytes(
          await File('build/content/$key').readAsBytes(), 200);
    });
    final store = PackStore(url, cache, client);
    final corpus = CloudCorpus(store);
    await corpus.load();
    expect(requests.length, 2);
    expect((await corpus.titles('mn10')).first.place.book, 'M-i');
    expect((await corpus.titles('SN 51.60')).first.place.key, 'S-v:1745:1');
    expect((await corpus.at(const Place('S-v', 1749))).ref, 'SN 51.67–76');
    expect(requests.length, 2);
    const p = Place('M-i', 313);
    if (corpus.languages.contains('en')) {
      final enPacks = corpus.volumes.values
          .expand((v) => v[1] as List)
          .map((b) => b[4]['en'][0])
          .toSet();
      expect(requests.where(enPacks.contains), isEmpty);
      final first = (await corpus.read(p, language: 'en', count: 1)).single;
      expect(first.translation, contains('feelings'));
      expect(requests.where(enPacks.contains), hasLength(1));
      final translatedHits =
          await corpus.passages('feelings', book: p.book, language: 'en').first;
      expect(translatedHits.first.pali.toLowerCase(), contains('feelings'));
    }
    final lines = await corpus.read(p);
    expect(lines.first.pali, contains('vedanānupassī'));
    expect(
        (await corpus.quickGlosses({'vedanānupassī'}))['vedanānupassī']
            ?.meaning,
        contains('feeling'));
    expect((await corpus.lookup('kathañca')).first.gloss, contains('and how'));
    expect(await corpus.grammar('vedanānupassī'), hasLength(8));
    expect(await corpus.family('vedanānupassī'), isNotEmpty);
    final related = corpus.related(p.book).first;
    expect(await corpus.alignedRows(p, related, lines.last.place.para),
        isNotEmpty);
    final hits = await corpus.passages('vedanasu', book: p.book).first;
    expect(hits.first.place.book, p.book);
    expect(fold(hits.first.pali), contains('vedanasu'));
    await corpus.download(corpus.packs(book: p.book));
    final restart = CloudCorpus(PackStore(url, cache, client, offline: true));
    final n = requests.length;
    await restart.load();
    final guide = (await restart.titles('Daily Chanting')).first;
    expect(guide.place.book, 'annya_chant_daily');
    final chants = await restart.read(guide.place, language: 'en');
    expect(
        chants.any((r) => r.translation.contains('the Fortunate One')), isTrue);
    expect((await restart.tree(guide.place.book)).map((b) => b.label),
        contains('Reverence'));
    expect(
        (await restart.passages('Namo tassa', book: guide.place.book).first)
            .first
            .pali,
        startsWith('Namo tassa'));
    expect((await restart.read(p)).first.pali, lines.first.pali);
    if (corpus.languages.contains('en')) {
      expect(
          (await restart.read(p, language: 'en', count: 1)).single.translation,
          contains('feelings'));
    }
    expect((await restart.lookup('kathañca')).first.gloss, contains('and how'));
    expect(
        (await restart.passages('vedanasu', book: p.book).first)
            .first
            .place
            .key,
        hits.first.place.key);
    expect((await restart.passages('vedanasu').first), isNotEmpty);
    expect(requests.length, n);
  },
      skip: !File('build/content/manifest.json').existsSync()
          ? 'Run tools/reader_cloud/export.py first'
          : false);
}
