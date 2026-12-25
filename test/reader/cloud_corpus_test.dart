import 'dart:async';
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
import 'package:tipitaka_pali/reader/library_names.dart';

class _VolumeStore extends PackStore {
  final reads = <String>[];
  int active = 0, peak = 0;
  void Function()? onRead;
  _VolumeStore(PackCache cache)
      : super(Uri.parse('https://example.invalid/'), cache,
            MockClient((_) => throw StateError('Unexpected network read')));

  @override
  Future<dynamic> get(List ref) async {
    final name = ref.first as String;
    reads.add(name);
    active++;
    if (peak < active) peak = active;
    // Finish later blocks first.
    await Future<void>.delayed(Duration(milliseconds: name == 'pi1' ? 10 : 1));
    active--;
    onRead?.call();
    final n = int.parse(name.substring(2));
    if (name.startsWith('en')) return ['English $n', 'Second $n'];
    if (name.startsWith('gl')) return <String, dynamic>{};
    return [
      [n * 2, 1, 'Text $n [variant]'],
      [n * 2 + 1, 1, 'Other $n']
    ];
  }
}

CloudCorpus _volume(_VolumeStore store) => CloudCorpus(store)
  ..manifest = {
    'volumes': {
      'book': [
        null,
        [
          for (var i = 0; i < 10; i++)
            [2 * i, 1, ['pi$i'], ['gl$i'], {'en': ['en$i']}]
        ]
      ]
    }
  };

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
  test('Opening window fetches neighbors and cannot poison the full cache', () async {
    for (final (para, expected, edges) in [
      (3, [1, 2, 3], (false, true)),
      (10, [4, 5, 6], (true, true)),
      (14, [5, 6, 7], (true, false)),
    ]) {
      final store = _VolumeStore(cache);
      final corpus = _volume(store);
      const range = DocumentRange(3, 15, null, null);
      final at = Place('book', para);
      final (rows, anchor) = await corpus.readDocument(at, range, 'en', false,
          () => false, onWindow: (left, right) => expect((left, right), edges));
      expect(rows[anchor].place.key, at.key);
      expect(store.reads, unorderedEquals([
        for (final i in expected) ...['pi$i', 'en$i']
      ]));
      final (full, index) = await corpus.readDocument(
          at, range, 'en', false, () => false);
      expect(full.length, 12);
      expect(full[index].place.key, at.key);
    }
  });
  test('Long volume loads once in order and reanchors without rereading', () async {
    final store = _VolumeStore(cache);
    final corpus = _volume(store);
    const range = DocumentRange(3, 15, null, null);
    final (rows, anchor) = await corpus.readDocument(
        const Place('book', 10), range, 'en', false, () => false);
    expect(rows.map((r) => r.place.para), List.generate(12, (i) => i + 3));
    expect(rows[anchor].translation, 'English 5');
    expect(rows[anchor].pali, 'Text 5');
    expect(store.peak, 4);
    expect(store.reads, unorderedEquals([
      for (var i = 1; i <= 7; i++) ...['pi$i', 'en$i']
    ]));
    store.reads.clear();
    final (again, moved) = await corpus.readDocument(
        const Place('book', 14), range, 'en', false, () => false);
    expect(again[moved].place.para, 14);
    expect(again.first, isNot(same(rows.first)));
    expect(store.reads, isEmpty);
    corpus.warmVisibleGlosses(again.skip(1).take(2));
    await corpus.quickGlosses({'test'});
    expect(store.reads, ['gl2']);
    final (variants, _) = await corpus.readDocument(
        const Place('book', 3), range, 'en', true, () => false);
    expect(variants[anchor].pali, 'Text 5 [variant]');
    final (pali, _) = await corpus.readDocument(
        const Place('book', 3), range, '', true, () => false);
    expect(pali[anchor].translation, isEmpty);
  });
  test('Navigating away stops scheduling blocks and never caches a partial book', () async {
    final store = _VolumeStore(cache);
    final corpus = _volume(store);
    const range = DocumentRange(0, null, null, null);
    var cancelled = false;
    store.onRead = () => cancelled = true;
    final result = await corpus.readDocument(
        const Place('book', 5), range, '', false, () => cancelled);
    expect(result.$1, isEmpty);
    expect(store.reads.length, 4);
    final retry = await corpus.readDocument(
        const Place('book', 5), range, '', false, () => false);
    expect(retry.$1, hasLength(20));
    expect(retry.$2, 5);
  });
  test('Pinned releases reuse matching data and survive failed promotion',
      () async {
    String hash(List<int> data) => sha256.convert(data).toString();
    final catalog = gzip.encode(utf8.encode('[[],[],[]]'));
    List<int> release(String edition, List<int> bytes) =>
        utf8.encode(jsonEncode({
          'format': 1,
          'volumes': {},
          'catalog': [hash(bytes), bytes.length],
          'edition': edition,
        }));
    final first = release('first', catalog);
    final updated = release('updated', catalog);
    final interrupted = release('incomplete', [1, 2, 3]);
    var remote = first;
    final requests = <String>[];
    PackStore tab(List<int> version, {bool offline = false}) =>
        PackStore(url, cache, MockClient((request) async {
          final path = request.url.pathSegments.last;
          requests.add(path);
          if (path == 'manifest.json') return http.Response.bytes(remote, 200);
          if (path == hash(catalog)) return http.Response.bytes(catalog, 200);
          throw StateError('Interrupted');
        }), releaseDigest: hash(version), offline: offline);
    final open = await tab(first).manifest();
    requests.clear();
    expect(await tab(first).manifest(), open);
    expect(requests, isEmpty);
    remote = interrupted;
    expect(await tab(interrupted).manifest(), open);
    expect(await tab(first, offline: true).manifest(), open);
    remote = updated;
    expect((await tab(updated).manifest())['edition'], 'updated');
    expect(open['edition'], 'first');
    requests.clear();
    expect(
        (await tab(updated, offline: true).manifest())['edition'], 'updated');
    expect(requests, isEmpty);
    await cache.put('manifest-${tab(first).key}', Uint8List.fromList([42]));
    expect((await tab(updated).manifest())['edition'], 'updated');
    expect(requests, ['manifest.json']);
  });

  test('a cancelled search does not report a second index failure', () async {
    final started = Completer<void>();
    final response = Completer<http.Response>();
    final store = PackStore(url, cache, MockClient((request) {
      if (!started.isCompleted) started.complete();
      return response.future;
    }));
    final corpus = CloudCorpus(store)
      ..manifest = {
        'indexes': {
          'en': [
            ['', ['a' * 64, 1]]
          ]
        }
      };
    Stream<List<Passage>> search() =>
        corpus.indexedPassages('sample', language: 'en');
    final subscription = search().listen((_) => fail('unexpected result'));
    await started.future;
    final cancelled = subscription.cancel();
    response.complete(http.Response('', 503));
    await cancelled;
    // A new, still active attempt must receive the original download error.
    await expectLater(search(), emitsError(isA<StateError>()));
  });

  test('Web packs allow slow progress and cancel a stalled stream', () async {
    const idle = Duration(milliseconds: 500);
    final client = MockClient.streaming((_, __) async {
      final body =
          Stream.periodic(const Duration(milliseconds: 100), (i) => [i]);
      return http.StreamedResponse(body.take(7), 200);
    });
    expect(await fetchWebPack(client, url, idle: idle), [0, 1, 2, 3, 4, 5, 6]);

    final stalled = StreamController<List<int>>();
    final stopped = MockClient.streaming(
        (_, __) async => http.StreamedResponse(stalled.stream, 200));
    await expectLater(fetchWebPack(stopped, url, idle: idle),
        throwsA(isA<TimeoutException>()));
    expect(stalled.hasListener, isFalse);
    await stalled.close();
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
  test('Collection search excludes other books before loading passage packs',
      () async {
    final fetched = <String>{};
    final corpus = CloudCorpus(PackStore(url, cache, MockClient((request) async {
      final key = request.url.pathSegments.last;
      fetched.add(key);
      return http.Response.bytes(await File('build/content/$key').readAsBytes(), 200);
    })));
    await corpus.load();
    const selected = {'S-i'};
    expect(await corpus.scopedTitles('MN 10', booksInScope: selected), isEmpty);
    expect((await corpus.scopedTitles('sn1.1', booksInScope: selected))
        .first.place.book, 'S-i');
    final hits = await corpus.scopedPassages('ogha', booksInScope: selected).first;
    expect(hits, isNotEmpty);
    expect(hits.every((h) => h.place.book == 'S-i'), isTrue);
    final excluded = <String>{
      for (final book in corpus.volumes.keys.cast<String>())
        if (!selected.contains(book))
          for (final block in corpus.blocks(book)) block[2][0] as String,
    };
    expect(fetched.intersection(excluded), isEmpty);
  }, skip: !File('build/content/manifest.json').existsSync());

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
    final verse = (await corpus.titles('Dhp 183')).first;
    expect(verse.place.key, 'Dhp:598:1');
    expect(directReference('dhp183', verse), isTrue);
    final group = await corpus.titles('sn 43');
    expect(group.map((h) => h.pali.split('   ').first), [
      for (var n = 1; n <= 13; n++) 'SN 43.$n',
      'SN 43.14–43', 'SN 43.44',
    ]);
    expect(referenceGroup('SN 43', group.first), isTrue);
    expect(directReference('SN 43', group.first), isFalse);
    expect(directReference('sn43.1', group.first), isTrue);
    expect(directReference('sn 43:1', group.first), isTrue);
    expect(referenceGroup('sn 43:', group.first), isTrue);
    expect((await corpus.titles('sn 43:1')).first.place.key, group.first.place.key);
    expect((await corpus.titles('SN43 : 2')).first.place.key, group[1].place.key);
    expect((await corpus.titles('SN 43:21')).first.place.key, group[13].place.key);
    expect((await corpus.titles('SN43.', limit: 5)).length, 5);
    expect((await corpus.titles('sn  43.2')).first.place.key, 'S-iv:1872:1');
    expect((await corpus.titles('SN 43.21')).first.pali, startsWith('SN 43.14–43 '));
    expect((await corpus.titles('SN 4')).every((h) => h.pali.startsWith('SN 4.')), isTrue);
    expect(await corpus.scopedTitles('sn43', booksInScope: {'S-i'}), isEmpty);
    for (final ref in ['SN 12', 'AN 5', 'MIL 3.6']) {
      final hits = await corpus.titles(ref, limit: 5);
      expect(hits.length, 5);
      expect(hits.first.pali, startsWith('$ref.1 '));
    }
    expect((await corpus.titles('SN 51.60')).first.place.key, 'S-v:1745:1');
    expect((await corpus.at(const Place('S-v', 1749))).ref, 'SN 51.67–76');
    expect(requests.length, 2);
    Set<String> shards(String language) => {
          for (final shard in corpus.manifest['indexes'][language])
            shard[1][0] as String
        };
    final paliIndex = shards('');
    expect(requests.where(paliIndex.contains), isEmpty);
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
      final englishIndex = shards('en');
      expect(requests.where(englishIndex.contains), isEmpty);
      final translatedHits =
          await corpus.passages('feelings', book: p.book, language: 'en').first;
      expect(requests.where(englishIndex.contains), hasLength(1));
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
    expect(requests.where(paliIndex.contains), isEmpty);
    final hits = await corpus.passages('vedanasu', book: p.book).first;
    expect(requests.where(paliIndex.contains), hasLength(1));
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
