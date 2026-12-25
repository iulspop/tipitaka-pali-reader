import 'package:async/async.dart';
import '../utils/pali_script.dart';
import '../utils/pali_script_converter.dart';
import 'corpus.dart';

String _hitCitation(Passage hit) => compactCitation(
    RegExp(r'^(?:BU |BI )?[A-ZṬ]+\s+[\d.\-–]+').firstMatch(hit.pali)?[0] ?? '');

// Keep group suggestions separate from exact destinations. A group should
// never auto-open its first member on mobile or trigger a full passage scan.
bool referenceGroup(String query, Passage hit) {
  final ref = compactCitation(query);
  return _hitCitation(hit).startsWith(ref.endsWith('.') ? ref : '$ref.');
}

bool directReference(String query, Passage hit) {
  final ref = _hitCitation(hit);
  return (ref.isNotEmpty && compactCitation(query) == ref) ||
      query.toLowerCase() == hit.place.key.toLowerCase();
}

// Collection nodes are structural and have no corresponding sentence.
const _groups = {
  'en': {
    'Sutta Piṭaka': 'Discourses',
    'Vinaya Piṭaka': 'Monastic Discipline',
    'Abhidhamma Piṭaka': 'Higher Teachings',
    'Dīgha Nikāya': 'Long Discourses',
    'Majjhima Nikāya': 'Middle-Length Discourses',
    'Saṃyutta Nikāya': 'Connected Discourses',
    'Aṅguttara Nikāya': 'Numbered Discourses',
    'Khuddaka Nikāya': 'Minor Collection',
    'Aṭṭhakathā': 'Commentary',
    'Ṭīkā': 'Subcommentary',
    'Añña': 'Other Works',
    'Byākaraṇa': 'Grammar',
    'Nikāya': 'Collection',
    'Piṭaka': 'Basket',
    'Mūla': 'Root Text',
    'Saṃgāyana-pucchā Vissajjanā': 'Council Questions and Answers',
    'Leḍī Sayāḍo Gantha-saṅgaho': 'Works of Ledi Sayadaw',
    'Buddha-vandanā Gantha-saṅgaho': 'Homage to the Buddha',
    'Vaṃsa-gantha-saṅgaho': 'Chronicles',
    'Byākaraṇa Gantha-saṅgaho': 'Grammar',
    'Nīti-gantha-saṅgaho': 'Ethical Teachings',
    'Pakiṇṇaka-gantha-saṅgaho': 'Miscellaneous Works',
    'Sihaḷa-gantha-saṅgaho': 'Sinhalese Works',
    'Mūlaṭīka': 'Root Subcommentaries',
    'Anuṭīkā': 'Further Subcommentaries',
    'Visuddhimagga': 'The Path of Purification',
  },
  'zh': {
    'Sutta Piṭaka': '经藏',
    'Vinaya Piṭaka': '律藏',
    'Abhidhamma Piṭaka': '论藏',
    'Dīgha Nikāya': '长部',
    'Majjhima Nikāya': '中部',
    'Saṃyutta Nikāya': '相应部',
    'Aṅguttara Nikāya': '增支部',
    'Khuddaka Nikāya': '小部',
    'Aṭṭhakathā': '义注',
    'Ṭīkā': '复注',
    'Añña': '其他著作',
    'Byākaraṇa': '语法',
    'Nikāya': '部',
    'Piṭaka': '藏',
    'Mūla': '原文',
    'Saṃgāyana-pucchā Vissajjanā': '结集问答',
    'Leḍī Sayāḍo Gantha-saṅgaho': '雷迪西亚多文集',
    'Buddha-vandanā Gantha-saṅgaho': '礼佛文集',
    'Vaṃsa-gantha-saṅgaho': '史传',
    'Byākaraṇa Gantha-saṅgaho': '语法',
    'Nīti-gantha-saṅgaho': '格言集',
    'Pakiṇṇaka-gantha-saṅgaho': '杂集',
    'Sihaḷa-gantha-saṅgaho': '僧伽罗文集',
    'Visuddhimagga': '清净道论',
    'Others': '其他',
  },
};

String romanQuery(String text, Script script) {
  if (script == Script.roman) return text;
  final info = listOfScripts.firstWhere((s) => s.script == script);
  if (!text.runes.any(
      (c) => info.codePointRanges.any((r) => c >= r.start && c <= r.end))) {
    return text;
  }
  return PaliScript.getRomanScriptFrom(script: script, text: text);
}

/// Display preferences never change canonical branch identities or search keys.
class LibraryNames {
  final Corpus corpus;
  final String language;
  final Script script;
  final bool translated;
  const LibraryNames(this.corpus, this.language, this.script, this.translated);

  String label(String raw, [Place? place]) {
    if (raw == 'Chanting' || isChantingBook(place?.book ?? '')) return raw;
    if (translated) {
      final key = raw == 'Aṅguttaranikāya' ? 'Aṅguttara Nikāya' : raw;
      final name = _groups[language]?[key] ??
          corpus.translatedTitles[language]?[place?.key];
      if (name != null && name.isNotEmpty) return libraryLabel(name);
    }
    return script == Script.roman
        ? raw
        : PaliScript.getScriptOf(script: script, romanText: raw);
  }

  String branch(Branch n) => label(n.label, n.place);
  String title(Branch n) =>
      n.ref.isEmpty ? branch(n) : '${n.ref}  ${branch(n)}';

  String displayHit(String text, Place place) {
    final prefix = RegExp(r'^((?:(?:BU|BI) )?[A-ZṬ]+\s+[\d.\-–]+\s+)')
            .firstMatch(text)?[0] ??
        '';
    return prefix + label(text.substring(prefix.length), place);
  }

  bool matchesGroup(Branch node, String query) {
    final needle = fold(romanQuery(query.trim(), script));
    return [
      node.label,
      if (translated) branch(node),
      for (final lang in {'en', language}) _groups[lang]?[node.label]
    ].whereType<String>().any((text) => fold(text).contains(needle));
  }
}

extension LibrarySearch on LibraryNames {
  Future<List<Passage>> titles(String query,
          {int limit = 40, bool exact = false, String scope = ''}) =>
      corpus.titles(romanQuery(query, script),
          original: query,
          language: language,
          limit: limit,
          exact: exact,
          scope: scope);

  Stream<List<Passage>> passages(String query, List<String> installed,
      {String? book,
      bool exact = false,
      String only = '',
      bool preview = false,
      Set<String>? booksInScope,
      bool paliOnly = false}) {
    final languages = paliOnly
        ? {''}
        : only.isEmpty
            ? {
                '',
                for (final lang in ['en', language])
                  if (installed.contains(lang)) lang
              }
            : {only};
    Stream<List<Passage>> matches(String lang) {
      final text = lang.isEmpty ? romanQuery(query, script) : query;
      final stream = booksInScope == null
          ? corpus.passages(text, book: book, exact: exact, language: lang)
          : corpus.scopedPassages(text,
              booksInScope: booksInScope,
              book: book,
              exact: exact,
              language: lang);
      return preview ? stream.take(1) : stream;
    }

    return StreamGroup.merge([
      for (final lang in languages)
        matches(lang).map((rows) => lang.isEmpty
            ? rows
            : [
                for (final row in rows)
                  Passage(row.place, row.pali, matchLanguage: lang)
              ])
    ]);
  }
}
