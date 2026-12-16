import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/cloud_audio.dart';
import 'package:tipitaka_pali/reader/corpus.dart';

void main() {
  List<Passage> passages(String translation) => [
        for (var i = 0; i < 24; i++)
          Passage(Place('fixture', i), 'Pāḷi ' * 6,
              translation: i == 1 ? translation : 'Translation $i'),
      ];

  test('a longer or shorter translation only changes its own audio group', () {
    final starts = <int>{};
    final initial =
        AudioPlan(passages('Original ' * 18), captureStarts: starts);
    for (final change in ['Short.', 'Extra detail. ' * 36, '']) {
      final rows = passages(change);
      final revised = AudioPlan(rows, boundaries: starts);
      expect(revised.id, isNot(initial.id));
      expect(revised.index.containsKey(3), change.isNotEmpty);
      for (final batch in initial.groups) {
        if (batch.contains(3)) continue;
        final retained = revised.groups[revised.index[batch.last]!];
        expect(retained.text, batch.text);
        expect(
          [
            for (final l in retained.alignment) [l.position, l.start, l.words]
          ],
          [
            for (final l in batch.alignment) [l.position, l.start, l.words]
          ],
        );
      }
    }
  });

  test('SN 1.1 boundaries require the full ordered passage layout', () {
    final rows = [
      for (var para = 1; para <= 10; para++)
        for (var line = 1;
            line <= (const {7: 10, 9: 2, 10: 4}[para] ?? 1);
            line++)
          Passage(Place('S-i', para, line), 'A', translation: 'B')
    ];
    expect(AudioPlan(rows).groups.length, 8);
    final moved = [...rows]..[5] =
        const Passage(Place('S-i', 99), 'A', translation: 'B');
    expect(AudioPlan(moved).groups.length, 1);
    expect(AudioPlan(rows.reversed.toList()).groups.length, 1);
    expect(AudioPlan([]).groups, isEmpty);
  });
}
