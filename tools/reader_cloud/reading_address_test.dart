import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/reading_address.dart';

void main() {
  test('every published work round trips through its first passage', () {
    expect(workRegistry.works.length, greaterThan(11000));
    for (final work in workRegistry.works) {
      final url = Uri.parse('${work.path}#p${work.start}-1');
      final route = ReadingAddress.parse(url)!;
      expect(route.work, same(work), reason: work.key);
      expect(workRegistry.at(route.from!), same(work), reason: work.key);
    }
  });

  test('a dragged commentary clip keeps its range even with an anchor-only URL', () {
    final plain = ReadingAddress.parse(
        Uri.parse('/read/vol/dhp-a-4468702d61~1#p40-1'))!;
    const rows = ['40:1', '41:1', '42:1', '42:2', '43:1', '43:2', '43:3'];
    final anchors = clipAnchors(plain.from!, '', [
      for (final row in rows) ...['Dhp-a:$row/', 'Dhp-a:$row/en'],
    ]);
    expect(anchors, {
      'ids': ['p40-1', 'p41-1', 'p42-1', 'p42-2', 'p43-1', 'p43-2', 'p43-3'],
      'languages': ['pi', 'en'],
    });
    expect(clipAnchors(plain.from!, 'en', const []), {
      'ids': ['p40-1'],
      'languages': ['en'],
    });
    expect(clipAnchors(plain.from!, '', ['Dhp-a:40:1/', 'M-i:281:1/en']), {
      'ids': ['p40-1'],
      'languages': ['pi'],
    });
  });

  test('shared route fixtures parse and round trip', () {
    final cases = jsonDecode(
        File('tools/reader_cloud/route_cases.json').readAsStringSync());
    for (final e in (cases['valid'] as Map).entries) {
      final r = ReadingAddress.parse(Uri.parse(e.key))!;
      expect(r.work.key, e.value);
      final again = ReadingAddress.parse(r.uri)!;
      expect(again.uri, r.uri);
      expect(again.options, r.options);
      expect(again.from?.key, r.from?.key);
      expect(again.to?.key, r.to?.key);
    }
    for (final s in cases['invalid']) {
      expect(ReadingAddress.parse(Uri.parse(s)), isNull, reason: s);
    }
  });
  test('registry cannot conflate works or accept ambiguous aliases', () {
    expect(workRegistry.resolve('MN 10').single.start.key, 'M-i:280:1');
    expect(workRegistry.resolve('MN 100').single.start.key, 'M-ii:1653:1');
    expect(workRegistry.resolve('Iti 43').single.start.key, 'It:387:1');
    expect(workRegistry.resolve('Iti 44').single.start.key, 'It:397:1');
    expect(
        () => WorkRegistry(
            [...reviewedWorks, const WorkRecord('mn10/en', 'A', 1, 4)]),
        throwsStateError);
    expect(
        () => WorkRegistry([
              ...reviewedWorks,
              const WorkRecord('other', 'A', 1, 4, aliases: ['mn10'])
            ]),
        throwsStateError);
    final page = workRegistry.resolve('PTS M I 55');
    expect(page.map((s) => s.work.key), ['mn9', 'mn10']);
    expect(page.first.start.key, 'M-i:275:2');
    expect(page.first.endExclusive?.key, page.last.start.key);
    expect(page.last.endExclusive?.key, 'M-i:283:1');
  });
}
