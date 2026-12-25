import 'release_data.dart';
import 'package:tipitaka_pali/reader/reflections.dart';
import 'package:tipitaka_pali/reader/library_names.dart';
import 'package:tipitaka_pali/utils/pali_script_converter.dart';
import 'package:tipitaka_pali/reader/workspace.dart' show selectedSuttas;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tipitaka_pali/reader/session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:tipitaka_pali/reader/corpus.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Reading room exhausts every verse before reshuffling', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    expect(reflections.length, greaterThanOrEqualTo(100));
    int? previous;
    for (var cycle = 0; cycle < 2; cycle++) {
      final seen = <int>{};
      for (var i = 0; i < reflections.length; i++) {
        final verse = drawReflection(prefs);
        expect(verse.number, isNot(previous));
        expect(seen.add(verse.number), isTrue);
        previous = verse.number;
      }
    }
  });

  test('Release database supports the library, search, links and DPD',
      () async {
    final release = ReleaseData();
    final db = await release.open();
    try {
      final source = {
        for (final row in await db.rawQuery(
            "SELECT para_id, pali FROM sentences WHERE book_id='Dhp' AND line_id=1"))
          row['para_id']: row['pali'] as String,
      };
      for (final verse in reflections) {
        final start = verse.paragraph;
        final text = '${source[start]} ${source[start + 1]}'
            .replaceAll(RegExp(r' *\[[^\]]*\]'), '');
        expect(
            text, '${verse.number}. ${verse.lines.map((l) => l.$1).join(' ')}');
        expect(verse.lines.length, 4);
        expect(verse.lines.every((l) => l.$2.trim().isNotEmpty), isTrue);
      }
      final c = Corpus(db);
      await c.load();
      final pali = LibraryNames(c, 'en', Script.sinhala, false);
      final english = LibraryNames(c, 'en', Script.sinhala, true);
      final mn10 = (await c.tree('M-i')).firstWhere((n) => n.ref == 'MN 10');
      for (final mode in [pali, english]) {
        for (final query in [
          'mn10',
          'mahasatipatthana',
          'Establishing of Mindfulness',
          pali.branch(mn10)
        ]) {
          expect(
              (await mode.titles(query, scope: 'M-i')).map((r) => r.place.key),
              contains(mn10.place!.key),
              reason: query);
        }
      }
      expect(english.title(mn10),
          'MN 10  The Great Discourse on the Establishing of Mindfulness');
      expect(pali.title(mn10), startsWith('MN 10  ම'));
      for (final (book, ref, title, _) in selectedSuttas) {
        final text = (await c.tree(book)).firstWhere((b) => b.ref == ref);
        expect(text.label, title, reason: ref);
        expect(await c.read(text.place!, count: 1), isNotEmpty);
      }
      final previews =
          await c.quickGlosses({'vedanāsu', 'kathañca', 'bhikkhave'});
      expect(previews['kathañca']?.meaning, 'and how?');
      expect(previews['vedanāsu']?.form, 'Locative plural · feminine');
      expect(previews['bhikkhave']?.meaning, 'monks');
      SharedPreferences.setMockInitialValues({
        'savedTabs':
            '{"selected":0,"books":[{"id":"annya_bi_01","page":1,"name":"Vism"}]}'
      });
      final prefs = await SharedPreferences.getInstance();
      await db.insert('bookmark', {
        'name': 'Read again',
        'book_id': 'annya_bi_01',
        'page_number': 1,
        'note': 'Private'
      });
      await Session(prefs).importLegacy(c, restoreTabs: true);
      await Session(prefs).importLegacy(c, restoreTabs: true);
      final restored = Session(prefs);
      expect(restored.saved.where((m) => m.title == 'Read again').single.note,
          'Private');
      expect(restored.current.place.book, 'Vism-i');
      expect(
          (await db
              .query('bookmark', where: 'name=?', whereArgs: ['Read again'])),
          hasLength(1));
      expect(c.books.length, greaterThan(150));
      expect(
          (await c.read(c.books['annya_sadda_09']!.place!, count: 1))
              .first
              .pali,
          isNotEmpty);
      expect((await c.lookup('kathañca')).first.gloss, contains('and how'));
      expect((await c.grammar('vedanānupassī')).length, 8);
      expect((await c.family('vedanānupassī')), isNotEmpty);
      expect((await c.titles('M-i:313:1')).first.place.para, 313);
      expect(
          (await c.titles('satipatthanasutta', scope: 'M-i')).first.place.para,
          280);
      expect(
          (await c.linkedHeading(const Place('M-i', 313), 'Ps-i'))?.para, 1330);
      final dhp = await c.at((await c.titles('dhp')).first.place);
      expect(dhp.children.where((n) => n.isDocument), hasLength(26));
      expect((await c.titles('dhp 33-43')).first.place.key, 'Dhp:110:1');
      final dhp42 = (await c.titles('dhp 42')).first.place;
      expect(dhp42.book, 'Dhp');
      expect(source[dhp42.para], startsWith('42. '));
      final kp = (await c.tree('Khp')).where((n) => n.isDocument);
      expect(kp, hasLength(9));
      for (final (i, n) in kp.indexed) {
        final chapter = await c.libraryCompanion(n, 'Pj-i');
        expect(chapter?.book, 'Pj-i');
        expect(chapter?.para, [52, 91, 170, 314, 406, 777, 922, 1021, 1130][i],
            reason: n.ref);
      }
      expect((await c.linkedHeading(const Place('Khp', 16), 'Pj-i'))?.para, 91);
      expect(await c.links(const Place('Khp', 16), 'Pj-i'), isEmpty);
      final sn = await nikayaDocuments(c, c.books['S-i']!.parent!);
      expect(sn.take(11).map((n) => n.ref),
          [for (int i = 1; i <= 11; i++) 'SN 1.$i']);
      expect(sn.map((n) => n.place!.book).toSet().toList(),
          ['S-i', 'S-ii', 'S-iii', 'S-iv', 'S-v']);
      expect(sn.where((n) => n.ref == 'SN 12.1').single.place!.book, 'S-ii');
      for (final (ref, para, title) in const [
        ('SN 51.45–54', 1741, 'Appamādavaggo'),
        ('SN 51.55–66', 1745, 'Balakaraṇīyavaggo'),
        ('SN 51.67–76', 1749, 'Esanāvaggo'),
        ('SN 51.77–86', 1754, 'Oghādisuttadasakaṃ'),
        ('SN 56.105–107', 2821, 'Manussacutidevanirayādisuttaṃ'),
        ('SN 56.108–110', 2823, 'Devacutinirayādisuttaṃ'),
      ]) {
        final row = sn.singleWhere((n) => n.ref == ref);
        expect(row.label, title);
        expect((await c.titles(ref)).first.place.key, 'S-v:$para:1');
        expect((await c.at(row.place!)), same(row));
        expect(
            (await c.read(row.place!, count: 1)).first.pali, contains(title));
      }
      expect((await c.titles('sn51.60')).first.place.para, 1745);
      expect((await c.titles('SN 56.106')).first.place.para, 2821);
      expect((await c.titles('AN 2.52-63')).first.pali,
          'AN 2.52–63   Puggalavaggo');
      expect((await c.titles('AN 2.118')).first.pali,
          'AN 2.118–129   Āsāduppajahavaggo');
      final flatMn = await nikayaDocuments(c, c.books['M-i']!.parent!);
      expect(
          flatMn
              .where((n) => n.ref == 'MN 10')
              .single
              .children
              .map((n) => n.label),
          contains('Vedanānupassanā'));
      final mn = (await c.titles('MN 10')).first;
      expect(mn.place.key, 'M-i:280:1');
      const p = Place('M-i', 313);
      expect((await c.at(p)).path.map((n) => n.ref), contains('MN 10'));
      final rows = await c.read(p, count: 3);
      expect(rows.first.pali, contains('vedanānupassī'));
      expect(rows[1].pali, isNot(contains('[')));
      expect(c.related(p.book), contains('Ps-i'));
      expect((await c.links(rows[1].place, 'Ps-i')).first.place.para, 1331);
      expect((await c.lookup('vedanāsu')).first.gloss, contains('feeling'));
      expect(
          (await c.passages('vedanāsu', book: p.book).first)
              .any((r) => r.place.key == p.key),
          isTrue);
    } finally {
      await release.close();
    }
  }, timeout: const Timeout(Duration(minutes: 2)));
}
