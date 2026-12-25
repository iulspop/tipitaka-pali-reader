import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/pali_quotes.dart';

void main() {
  test('Roman Pāḷi display offsets preserve numbers and printed quotes', () {
    const source = '290. ‘‘ Mattāsukhaṃ ’’ ti. ‘ Evam ’ iti.';
    const shown = '290. “Mattāsukhaṃ” ti. ‘Evam’iti.';
    expect(tightenPaliQuotes(source), shown);
    final boundaries = paliQuoteBoundaries(source, shown)!;
    expect(boundaries.length, shown.length + 1);
    expect(boundaries.first, 0);
    expect(boundaries.last, source.length);
    for (var i = 0; i < shown.length; i++) {
      final glyph = source.substring(boundaries[i], boundaries[i + 1]);
      expect(tightenPaliQuotes(glyph), shown[i]);
    }
    final start = shown.indexOf('ttā'), end = shown.indexOf('ti.');
    expect(source.substring(boundaries[start], boundaries[end]), 'ttāsukhaṃ ’’ ');
  });

  test('offsets are UTF-16 and reject unrelated changes', () {
    const text = '🌿 ‘‘ a\u0304 ’’ ‘‘ evaṃ ’’';
    final display = tightenPaliQuotes(text);
    final bounds = paliQuoteBoundaries(text, display)!;
    expect(bounds[display.indexOf('evaṃ')], text.indexOf('evaṃ'));
    expect(paliQuoteBoundaries(text, display.replaceFirst('evaṃ', 'taṃ')), isNull);
  });
}
