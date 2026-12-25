import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/appearance.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/passage_actions.dart';
import 'package:tipitaka_pali/reader/session.dart';
import 'package:tipitaka_pali/reader/tpr_design_tokens.dart';

void main() {
  test('Quoted punctuation survives and the source gets its own line', () {
    final mark = Mark(const Place('M-i', 281), 'MN 10  Mahāsatipaṭṭhānasuttaṃ',
        'Evaṃ me sutaṃ — ekaṃ samayaṃ\nThus have I heard.');
    expect(mark.citation(),
        'Evaṃ me sutaṃ — ekaṃ samayaṃ\nThus have I heard.\n\nMN 10 · Mahāsatipaṭṭhānasuttaṃ');
    expect(
        Mark(const Place('annya_chant_daily', 1), 'Daily Chanting', 'Namo')
            .citation(),
        'Namo\n\nDaily Chanting');
  });

  test('Each passage keeps all of its translations in one block', () {
    final rows = [
      for (var i = 1; i <= 50; i++) ...[
        ('Dhp:290:$i', 'Pāḷi $i'),
        ('Dhp:290:$i', 'English $i'),
        ('Dhp:290:$i', 'Chinese $i'),
      ],
    ];
    final blocks = formatQuoteRows(rows).split('\n\n');
    expect(blocks, hasLength(50));
    for (var i = 1; i <= 50; i++) {
      expect(blocks[i - 1], 'Pāḷi $i\nEnglish $i\nChinese $i');
    }
  });

  test('Previously saved quotes use the same spacing without changing offsets',
      () {
    final mark = Mark(const Place('Dhp', 290), 'DHP 290–305  Pakiṇṇakavaggo',
        'First\nOne\nSecond\nTwo',
        spans: const {
          'Dhp:290:1/': [0, 5],
          'Dhp:290:1/en': [0, 3],
          'Dhp:290:2/': [0, 6],
          'Dhp:290:2/en': [0, 3],
        });
    expect(mark.citation(),
        'First\nOne\n\nSecond\nTwo\n\nDHP 290–305 · Pakiṇṇakavaggo');
    expect(mark.excerpt, 'First\nOne\nSecond\nTwo');
  });

  test('Editing a private note keeps the same highlight and folder', () {
    final mark = Mark(const Place('Dhp', 290), 'DHP 290', 'Caje', spans: const {
      'Dhp:290:1/': [0, 4]
    })
      ..parent = 'f1'
      ..order = 7;
    final annotated = Mark.from(mark.withNote('Private').toJson());
    expect(annotated.kind, 'Note');
    expect(annotated.note, 'Private');
    expect(annotated.matchesHighlight(mark), isTrue);
    expect(mark.matchesHighlight(annotated), isFalse);
    expect(annotated.rangeFor(mark.place, ''), (0, 4));
    expect(annotated.linkedQuote(Uri.parse('https://example.com')),
        'Caje\n\nDHP 290\nhttps://example.com');
    final cleared = mark.withNote('Private').withNote(' ');
    expect(cleared.kind, 'Highlight');
    expect(cleared.note, isEmpty);
    expect(cleared.parent, 'f1');
    expect(cleared.order, 7);
    expect(cleared.matchesHighlight(annotated), isTrue);
    expect(
        cleared
            .matchesHighlight(Mark(mark.place, 'DHP 290', 'Caj', spans: const {
          'Dhp:290:1/': [0, 3]
        })),
        isFalse);
  });

  for (final width in [288.0, 448.0]) {
    testWidgets('Quote actions at $width', (t) async {
      final mark = Mark(
          const Place('Dhp', 200), 'Dhp 200', 'Susukhaṃ vata jīvāma\n' * 9,
          note: 'Private');
      final link = Uri.parse('https://tipitakapalireader.org/read/dhp#p200-1');
      String? copied, shared;
      await t.pumpWidget(MaterialApp(
          theme: const Paper(TprMode.night).theme,
          home: Scaffold(
              body: SizedBox(
                  width: width,
                  child: PassageActions(
                    mark: mark,
                    link: link,
                    onCopy: (s) => copied = s,
                    onShare: (s) => shared = s,
                    languages: {
                      'Pāḷi': (Mark(mark.place, mark.title, 'Sukhaṃ'), link)
                    },
                  )))));
      await t.pumpAndSettle();
      Future<void> tap(String label) async {
        await t.tap(find.text(label));
        await t.pumpAndSettle();
      }

      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.textContaining('Private'), findsNothing);
      await tap('Copy');
      expect(copied, '${mark.citation()}\n$link');
      await tap('Share');
      expect(shared, copied);
      await tap('Quote');
      await tap('Copy');
      expect(copied, mark.citation());
      await tap('Share');
      expect(shared, mark.citation());
      await tap('All selected languages');
      await t.tap(find.text('Pāḷi').last);
      await t.pumpAndSettle();
      await tap('Share');
      expect(shared, 'Sukhaṃ\n\nDhp 200');
      await tap('Link');
      expect(find.byType(CheckboxListTile), findsNothing);
      await tap('Share');
      expect(shared, link.toString());
      expect(t.takeException(), isNull);
    });
  }
}
