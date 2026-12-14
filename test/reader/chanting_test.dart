import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/corpus.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('All six guides have section links, page targets and stable cursors',
      () async {
    final corpus = Corpus(null);
    await corpus.loadChanting();
    expect(corpus.root.children.single.label, 'Chanting');
    final volumes = corpus.root.children.single.children;
    expect(volumes.map((v) => v.label), [
      'Daily Chanting',
      'Chanting for Meditators',
      'Safeguard Recitals',
      'IIT Chants',
      'SBS Chants',
      'A Chanting Guide (Dhammayut Order)',
    ]);
    for (final (i, volume) in volumes.indexed) {
      final id = volume.place!.book;
      expect(isChantingBook(id), isTrue);
      final tree = await corpus.tree(id);
      expect(tree.length, greaterThan(10));
      final rows =
          await corpus.read(volume.place!, count: 5000, language: 'en');
      final byId = {for (final row in rows) row.place.para: row};
      expect(byId.length, rows.length);
      final chants = rows.where((r) => !r.chantMetadata && !r.englishProse);
      expect(chants.length, [641, 827, 2926, 2205, 1615, 1567][i]);
      final englishWords = RegExp(
          r'(?:^|[^\p{L}])(the|and|of|three times|now let us|with|to|this|from|your|for|you)(?!\p{L})',
          unicode: true,
          caseSensitive: false);
      for (final row in rows) {
        expect(row.chantMarks.length.isEven, isTrue);
        for (final mark in row.chantMarks) {
          expect(mark, inInclusiveRange(0, row.pali.length));
        }
        if (row.englishProse) {
          expect(row.speechText(true), isEmpty);
          expect(row.speechText(false), isNotEmpty);
          continue;
        }
        if (row.chantMetadata) {
          expect(row.speechText(true), isEmpty);
          expect(row.speechText(false), isEmpty);
          continue;
        }
        final pali = row.speechText(true);
        expect(pali.trim(), isNotEmpty);
        expect(pali.length, row.pali.length);
        expect(englishWords.hasMatch(pali), isFalse,
            reason: '$id ${row.place.para} $pali');
        expect(row.speechText(false).trim(), isNotEmpty);
      }
      for (final branch in tree) {
        final row = byId[branch.place!.para]!;
        expect(row.heading, isTrue);
        expect(row.pali, branch.label);
      }
      for (var page = 1; page <= [41, 75, 254, 77, 54, 95][i]; page++) {
        final p = await corpus.fromPage(id, page);
        expect(byId.containsKey(p!.para), isTrue);
      }
      final cursor = Place(id, rows[99].place.para, 2);
      expect(
          (await corpus.read(cursor)).first.place.para, rows[100].place.para);
      expect((await corpus.read(cursor, before: true)).last.place.para,
          rows[99].place.para);
      final hits = await corpus
          .passages('Namo tassa', book: id)
          .expand((v) => v)
          .toList();
      expect(hits, isNotEmpty, reason: id);
    }
    const guide = 'annya_chant_dhammayut';
    final body =
        await corpus.read(const Place(guide, 1), count: 5000, language: 'en');
    for (final row in body) {
      expect(row.pali + row.translation, isNot(contains('\u2014')));
    }
    expect(body.where((r) => r.englishProse), hasLength(27));
    expect(body.firstWhere((r) => r.pali == 'Kesā').translation,
        'Hair of the head,');
    expect(
        body.any(
            (r) => r.pali.contains('creativecommons.org/licenses/by-nc/4.0/')),
        isTrue);
    final morning = await corpus.fromPage(guide, 4);
    final first =
        (await corpus.read(morning!)).firstWhere((r) => !r.chantMetadata);
    expect(first.pali, 'Arahaṁ sammā-sambuddho bhagavā.');
    expect(first.chantMarks, isNotEmpty);
    expect(
        body
            .where((r) => r.pali.contains('Women:'))
            .every((r) => !r.speechText(true).contains('Women:')),
        isTrue);
    Future<Passage> line(int id) async =>
        (await corpus.read(Place('annya_sbs_chants', id), language: 'en'))
            .first;
    expect((await line(12)).place.para, 11);
    expect(
        (await line(12)).translation, contains('Having attained liberation'));
    expect((await line(3026)).translation, 'To the Buddha I go for refuge.');
    expect((await line(571)).pali, (await line(1523)).pali);
    expect((await line(571)).translation, (await line(1523)).translation);
    final english = await corpus
        .passages('the fortunate one',
            book: volumes.first.place!.book, language: 'en')
        .first;
    expect(english.first.pali, contains('Fortunate One'));
  });
}
