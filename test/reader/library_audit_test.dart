import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'release_data.dart';

// Last public references per chapter in SuttaCentral bilara-data 7ec592be.
// Check coverage by expanding spans only in the test, never in the UI.
const ends = {
  'AN': [627, 479, 352, 783, 1152, 649, 1124, 627, 432, 746, 1151],
  'SN': [
    81,
    30,
    25,
    25,
    10,
    15,
    22,
    12,
    14,
    12,
    25,
    213,
    11,
    39,
    20,
    13,
    43,
    22,
    21,
    12,
    12,
    159,
    46,
    96,
    10,
    10,
    10,
    10,
    50,
    46,
    112,
    57,
    55,
    55,
    248,
    31,
    34,
    16,
    16,
    11,
    10,
    13,
    44,
    11,
    180,
    184,
    104,
    178,
    54,
    108,
    86,
    24,
    54,
    20,
    74,
    131
  ],
  'MN': [152],
  'DN': [34],
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Simplified Vinaya and Abhidhamma keep distinct chapter targets',
      () async {
    final release = ReleaseData();
    final c = Corpus(await release.open());
    addTearDown(release.close);
    await c.load();
    for (final group in [c.root, c.root.group('Aṭṭhakathā'), c.root.group('Ṭīkā')]) {
      expect(group.children.take(3).map((b) => b.label),
          ['Vinaya Piṭaka', 'Sutta Piṭaka', 'Abhidhamma Piṭaka']);
    }
    expect(c.root.children.first.children.take(4).map((n) => n.place!.book),
        ['Vin-i', 'Vin-ii', 'Vin-ii-b', 'Vin-iii']);
    final range = await DocumentRange.resolve(c, const Place('It', 175));
    expect(range.previous?.ref, 'ITI 21');
    expect(range.next?.ref, 'ITI 23');
    final rows = await c.read(const Place('It', 161));
    final iti22 = rows.where((row) => range.contains(row.place));
    expect(iti22.first.place.para, 171);
    expect(iti22.last.place.para, 180);
    final seen = <String>{};
    final sizes = <String, int>{};
    for (final volume in c.books.values) {
      if (volume.parent?.parent != c.root ||
          !const {'Vinaya Piṭaka', 'Abhidhamma Piṭaka'}
              .contains(volume.parent?.label)) {
        continue;
      }
      final rows =
          volume.isDocument ? [volume] : await nikayaDocuments(c, volume);
      sizes[volume.place!.book] = rows.length;
      for (final row in rows) {
        expect(row.isDocument, isTrue, reason: row.title);
        expect(row.label.trim(), isNotEmpty);
        expect(row.place!.book, volume.place!.book);
        // The Verañjā narrative precedes the first Pārājika rule.
        if (row.place!.key != 'Vin-i:4:1') {
          expect(row.ref, isNotEmpty, reason: row.title);
          final hit = (await c.titles(row.ref)).first.place;
          expect(hit.key, row.place!.key, reason: row.title);
        }
        if (row.ref.isEmpty) continue;
        expect(seen.add(row.ref), isTrue, reason: row.ref);
        expect(row.ref, isNot(contains('PLI-TV')));
      }
    }
    expect(sizes, {
      'Vin-i': 50,
      'Vin-ii': 104,
      'Vin-ii-b': 126,
      'Vin-iii': 10,
      'Vin-iv': 12,
      'Vin-v': 51,
      'Dvem-bhk': 1,
      'Dvem-bhni': 1,
      'Dhs': 21,
      'Vibh': 18,
      'Dhatuk': 19,
      'Pp': 20,
      'Kv': 219,
      'Yam-i': 5,
      'Yam-ii': 3,
      'Yam-iii': 2,
      'Paṭṭh-i': 6,
      'Paṭṭh-ii': 17,
      'Paṭṭh-iii': 10,
      'Paṭṭh-iv': 24,
      'Paṭṭh-v': 20
    });
    for (final (query, book, para) in [
      ('YA 3.1.1', 'Yam-i', 1463),
      ('PATTH 2.7', 'Paṭṭh-iii', 2964),
      ('PAṬṬH 3.7', 'Paṭṭh-iv', 4506),
      ('PAṬṬH 4.8', 'Paṭṭh-iv', 7765),
      ('PAṬṬH 24', 'Paṭṭh-v', 4965),
      ('KD 11', 'Vin-iv', 4),
      ('KD 22', 'Vin-iv', 2734),
      ('BU PJ 1', 'Vin-i', 35),
      ('BI SS 10', 'Vin-ii-b', 2389),
      ('BI SS 13', 'Vin-ii-b', 2460),
      ('BU SK 74', 'Vin-ii', 2057),
      ('PAṬṬH 1.7', 'Paṭṭh-ii', 7),
      ('DS 2.4.2', 'Dhs', 2242)
    ]) {
      final place = (await c.titles(query)).first.place;
      expect((place.book, place.para), (book, para), reason: query);
    }
  });

  test(
      'Simplified Nikāya rows retain their targets and cover each citation once',
      () async {
    final release = ReleaseData();
    final db = await release.open();
    addTearDown(release.close);
    final c = Corpus(db);
    await c.load();
    final issues = <String>[];
    final pattern = RegExp(r'^(AN|SN|MN|DN) (?:(\d+)\.)?(\d+)(?:–(\d+))?$');
    final remaining = c.books['D-i']!.parent!.parent!.children.toSet();
    var total = 0;
    for (final (book, prefix) in [
      ('D-i', 'DN'),
      ('M-i', 'MN'),
      ('A-i', 'AN'),
      ('S-i', 'SN'),
      ('It', 'KN')
    ]) {
      final rows = await nikayaDocuments(c, c.books[book]!.parent!);
      remaining.remove(c.books[book]!.parent);
      total += rows.length;
      final seen = <String>{};
      for (final row in rows) {
        if (row.label.endsWith('paṇṇāsakaṃ') ||
            RegExp(r'^\(?\d+[-.)]').hasMatch(row.label)) {
          issues.add('Unexpected label ${row.title}');
        }
        if (prefix == 'KN') {
          // Theragāthā introductory verses precede the numbered poems.
          if (row.place!.key != 'Th:4:1') {
            expect(row.ref, isNotEmpty, reason: row.title);
          }
          if (row.ref != '' && !seen.add(row.ref)) {
            issues.add('Duplicate ${row.ref}');
          }
          continue;
        }
        final m = pattern.firstMatch(row.ref);
        if (m == null || m[1] != prefix) {
          issues.add('Missing citation ${row.title}');
          continue;
        }
        final from = int.parse(m[3]!);
        final to = int.parse(m[4] ?? m[3]!);
        for (var n = from; n <= to; n++) {
          final key = '${m[2] ?? 1}.$n';
          if (!seen.add(key)) issues.add('Duplicate $prefix $key');
        }
      }
      for (final (chapter, last) in (ends[prefix] ?? <int>[]).indexed) {
        for (var i = 1; i <= last; i++) {
          if (!seen.remove('${chapter + 1}.$i')) {
            issues.add('Gap $prefix ${chapter + 1}.$i');
          }
        }
      }
      if (prefix == 'KN') {
        for (int i = 1; i <= 563; i++) {
          if (!seen.contains('THA-AP$i')) issues.add('Missing THA-AP$i');
        }
      }
      if (prefix != 'KN' && seen.isNotEmpty) {
        issues.add('Unexpected $prefix ${seen.take(10)}');
      }
    }
    for (final (query, key) in [
      ('BV', 'Bv:3:1'),
      ('MND', 'Nidd-i:3:1'),
      ('CND', 'Nidd-ii:3:1'),
      ('AN 3.62', 'A-iii:552:1'),
      ('AN 7.96', 'A-vii:761:1'),
      ('AN 7.615', 'A-vii:783:1'),
      ('AN 8.118', 'A-viii:1034:1'),
      ('AN 9.74', 'A-ix:480:1'),
      ('SN 46.38', 'S-v:583:1'),
      ('SN 53.23', 'S-v:1859:1'),
      ('iti43', 'It:387:1'),
      ('tha-ap324', 'Ap-i:9448:1'),
      ('tha-ap563', 'Ap-ii:6472:1')
    ]) {
      final target = (await c.titles(query)).first.place;
      expect(target.key, key, reason: query);
      expect((await c.read(target, count: 1)).first.place.key, key);
      expect((await c.at(target)).place!.key, key);
    }
    expect((await c.at(const Place('S-v', 739))).parent!.ref, 'SN 46.57');
    expect((await c.at(const Place('Ja-ii', 8076))).parent!.ref, 'JA 546');
    expect((await c.at(const Place('A-viii', 675))).label,
        contains('Dutiyapaṇṇāsakaṃ'));
    expect(remaining, isEmpty);
    expect(total, 5651);
    expect(issues, isEmpty, reason: issues.take(35).join(', '));
  });
}
