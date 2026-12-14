/// Prepare speech only. Keep the reader's display and highlight offsets intact.
/// The TPR edition joins some headings that Pratham knows as separate words.
String prathamText(String source, Set<String> lexicon) {
  final text = source
      .toLowerCase()
      .replaceAll(RegExp(r'[^a-zāīūṭḍṅñṇḷṁṃ,;:.!?]+'), ' ')
      .replaceFirst(RegExp(r'^[\s,;:.!?]+'), '')
      .trim();

  return text.replaceAllMapped(RegExp(r'[a-zāīūṭḍṅñṇḷṁṃ]+'), (match) {
    final word = match[0]!;
    if (lexicon.contains(word)) return word;
    // Only use alternative spellings actually found in the installed lexicon.
    final nasal = word.replaceAllMapped(RegExp(r'[ṃṁ](?=[kgcjṭḍtdpb])'), (m) {
      final next = word[m.end];
      if ('kg'.contains(next)) return 'ṅ';
      if ('cj'.contains(next)) return 'ñ';
      if ('ṭḍ'.contains(next)) return 'ṇ';
      if ('td'.contains(next)) return 'n';
      return 'm';
    });
    if (lexicon.contains(nasal)) return nasal;
    for (final suffix in const [
      'suttaṃ',
      'suttam',
      'vaggo',
      'kathā',
      'pāḷi',
      'vaṇṇanā',
      'suttāni',
      'nipāto'
    ]) {
      if (!word.endsWith(suffix) || !lexicon.contains(suffix)) continue;
      final prefix = word.substring(0, word.length - suffix.length);
      if (lexicon.contains(prefix)) return '$prefix $suffix';
    }
    return word;
  });
}
