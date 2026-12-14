import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/reader/library_names.dart';
import 'package:tipitaka_pali/utils/pali_script_converter.dart';

class _Corpus extends Corpus {
  _Corpus() : super(null);

  @override
  Stream<List<Passage>> passages(String query,
      {String? book, bool exact = false, String language = ''}) async* {
    for (var i = 1; i <= 2; i++) {
      yield [Passage(Place('M-i', i), '$language $query')];
    }
  }
}

void main() {
  test('Passage matches keep their language independently of the tree',
      () async {
    for (final translated in [true, false]) {
      final names = LibraryNames(_Corpus(), 'zh', Script.sinhala, translated);
      final hits = await names
          .passages('mindfulness', ['en', 'zh', 'fr'], preview: true)
          .expand((batch) => batch)
          .toList();
      expect(
          hits.map((h) => h.matchLanguage), unorderedEquals(['', 'en', 'zh']));
      expect(hits.singleWhere((h) => h.matchLanguage == 'en').pali,
          'en mindfulness');
      final filtered = await names
          .passages('mindfulness', ['en', 'zh'], only: 'en')
          .expand((batch) => batch)
          .toList();
      expect(filtered.map((h) => h.matchLanguage), ['en', 'en']);
    }
  });
}
