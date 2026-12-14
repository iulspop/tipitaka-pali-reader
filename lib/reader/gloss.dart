part of 'corpus.dart';

/// Only the summary and a possible grammatical reading are needed on hover.
class Gloss {
  final String meaning, form;
  const Gloss(this.meaning, this.form);

  static const _labels = {
    'masc': 'masculine',
    'fem': 'feminine',
    'nt': 'neuter',
    'pl': 'plural',
    'sg': 'singular',
    'nom': 'nominative',
    'acc': 'accusative',
    'loc': 'locative',
    'voc': 'vocative',
    'dat': 'dative',
    'gen': 'genitive',
    'abl': 'ablative',
    'instr': 'instrumental',
    'pr': 'present',
    'adj': 'adjective',
    'ind': 'indeclinable',
    'indeclineable': 'indeclinable',
    '1st': 'first person',
    '2nd': 'second person',
    '3rd': 'third person'
  };

  static String expand(String value) {
    if (value.isEmpty) return '';
    final tokens = value.split(' ');
    final gender = ['masc', 'fem', 'nt'].contains(tokens.first)
        ? tokens.removeAt(0)
        : null;
    final words = tokens.map((v) => _labels[v] ?? v).join(' ');
    final form = [
      if (words.isNotEmpty) words,
      if (gender != null) _labels[gender]!
    ].join(' · ');
    return form.isEmpty ? '' : form[0].toUpperCase() + form.substring(1);
  }

  static Gloss parse(String summary, String? grammar, String headword) {
    final doc = html.parseFragment(summary);
    final bold = doc.querySelectorAll('b');
    final text = bold.length > 1
        ? bold[1].text
        : (doc.text ?? '').replaceFirst(RegExp(r'^[^:]+:\s*'), '');
    final meaning = text.split(';').first.trim();
    final lemma = headword.replaceFirst(RegExp(r' \d+.*$'), '');
    var form = '';
    if (grammar != null) {
      final rows = html.parseFragment(grammar).querySelectorAll('tr');
      for (final row in rows) {
        final cells =
            row.querySelectorAll('td').map((e) => e.text.trim()).toList();
        if (cells.length < 2 ||
            (cells.length >= 4 &&
                cells.last != lemma &&
                cells.last != headword)) {
          continue;
        }
        form = expand(cells[1]);
        break;
      }
    }
    if (form.isEmpty) {
      form = RegExp(r':\s*([a-z]+)\.').firstMatch(doc.text ?? '')?[1] ?? '';
      form = _labels[form] ?? form;
    }
    return Gloss(
        meaning, form.isEmpty ? '' : form[0].toUpperCase() + form.substring(1));
  }
}
