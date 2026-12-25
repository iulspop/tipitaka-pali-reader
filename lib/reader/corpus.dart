import 'dart:convert';
import 'package:archive/archive.dart' show GZipDecoder;
import 'package:flutter/foundation.dart' show compute, ByteData, Uint8List, debugPrint;
import 'package:flutter/services.dart' show rootBundle;
import 'dart:math' as math;
import 'package:html/parser.dart' as html;
import 'package:sqflite/sqflite.dart';
import 'native_reader.dart' if (dart.library.js_interop) 'browser_reader.dart'
    show installedReaderLanguages, localSearchReady;
import '../services/database/reading_first.dart';
import 'library_order.g.dart';
import 'dhp_anchors.g.dart';

part 'gloss.dart';
part 'chanting.dart';
part 'library_headings.dart';

typedef DbRow = Map<String, Object?>;

// Accept both SN 43:1 and SN 43.1. Only normalize citation candidates,
// leaving the original query intact for title, passage and book:para:line lookup.
String compactCitation(String text) => text
    .toLowerCase()
    .replaceAll(RegExp(r'\s+'), '')
    .replaceAll(RegExp('[–—]'), '-')
    .replaceAllMapped(RegExp(r'(\d):(?=\d|$)'), (m) => '${m[1]}.');

class Place {
  final String book;
  final int para, line;
  const Place(this.book, this.para, [this.line = 1]);
  String get key => '$book:$para:$line';
  static Place parse(String key) {
    final b = key.split(':');
    return Place(b.first, int.parse(b[1]), int.parse(b[2]));
  }

  factory Place.from(DbRow row) => Place(row['book_id'] as String,
      row['para_id'] as int, row['line_id'] as int? ?? 1);
}

final _localNumber = RegExp(
    r'^(?:\(\d+\)\s*(?:\d+\s*)?|\d+(?:\s*[-–—]\s*\d+)*)\.\s*(?=[^\d\s])');
String libraryLabel(String title) => title.replaceFirst(_localNumber, '');
// Keep the full Vinaya ID searchable, but show the collection and rule
// in the reader, where the volume already identifies the division.
String displayCitation(String id) {
  final short = id
      .toLowerCase()
      .replaceFirst('pli-tv-bu-vb-', 'Bu ')
      .replaceFirst('pli-tv-bi-vb-', 'Bi ')
      .replaceFirst('pli-tv-', '')
      .replaceFirst('patthana', 'paṭṭh');
  return short
      .toUpperCase()
      .replaceFirstMapped(
          RegExp(r'^((?:(?:BU|BI) )?[A-ZṬ]+)(\d)'), (m) => '${m[1]} ${m[2]}')
      .replaceFirstMapped(RegExp(r'(\d)-(\d)'), (m) => '${m[1]}–${m[2]}');
}

// Whole works with no individually cited chapters in this edition.
const _wholeWorks = {
  'Dvem-bhk': 'BU PM',
  'Dvem-bhni': 'BI PM',
  'Bv': 'BV',
  'Nidd-i': 'MND',
  'Nidd-ii': 'CND',
};

class Branch {
  final String label, ref;
  final Place? place;
  final Branch? parent;
  final int level;
  final children = <Branch>[];
  Branch(this.label, {this.ref = '', this.place, this.parent, this.level = 0}) {
    parent?.children.add(this);
  }
  // The two introductory passages precede the numbered works.
  bool get isDocument =>
      ref.isNotEmpty ||
      (level == 0 && isChantingBook(place?.book ?? '')) ||
      (place?.book == 'Vin-i' && place?.para == 4) ||
      (place?.book == 'Th' && place?.para == 4);

  // The commentary volumes use numbered discourse headings without SC IDs.
  static final commentaryTitle =
      RegExp(r'^\d+\.\s*.*suttavaṇṇanā$', caseSensitive: false);
  bool get isLibraryDocument =>
      isDocument || (place != null && commentaryTitle.hasMatch(label));
  Branch get libraryEntry =>
      path.firstWhere((n) => n.isLibraryDocument, orElse: () => this);

  List<Branch> get path => [...?parent?.path, this];
  String get title => ref.isEmpty ? label : '$ref  $label';
  Branch group(String name) => children.firstWhere((n) => n.label == name,
      orElse: () => Branch(name, parent: this));
}

/// Ordered catalog headings define the limits, including grouped citations.
/// Sections inside a discourse remain part of it.
class DocumentRange {
  final int start;
  final int? end;
  final Branch? previous, next;
  const DocumentRange(this.start, this.end, this.previous, this.next);

  bool contains(Place row) =>
      row.para >= start && (end == null || row.para < end!);

  static Future<DocumentRange> resolve(Corpus corpus, Place at) async {
    final tree = await corpus.tree(at.book);
    final volume = tree.first;
    final here =
        tree.lastWhere((b) => b.place!.para <= at.para, orElse: () => volume);
    final doc = here.libraryEntry;
    final start = doc.isLibraryDocument ? doc.place!.para : here.place!.para;
    final earlier =
        tree.where((b) => b.isLibraryDocument && b.place!.para < start);
    final later =
        tree.where((b) => b.isLibraryDocument && b.place!.para > start);
    var previous = earlier.lastOrNull;
    var next = later.firstOrNull;
    final boundary = doc.isLibraryDocument
        ? tree
            .where((b) =>
                b.place!.para > start &&
                (b.isLibraryDocument || b.level <= doc.level))
            .firstOrNull
        : next;
    final collection = volume.parent;
    if (collection != null && collection.label.endsWith('Nikāya')) {
      final volumes = collection.children;
      final index = volumes.indexOf(volume);
      Future<Branch?> neighbor(int delta) async {
        if (index < 0 || index + delta < 0) return null;
        final book = volumes.elementAtOrNull(index + delta)?.place?.book;
        if (book == null) return null;
        final entries =
            (await corpus.tree(book)).where((b) => b.isLibraryDocument);
        return delta < 0 ? entries.lastOrNull : entries.firstOrNull;
      }

      previous ??= await neighbor(-1);
      next ??= await neighbor(1);
    }
    // Unnumbered works have no smaller addressable units. Keep their
    // sections together. An opening before a numbered text stays readable.
    final lower = doc.isLibraryDocument
        ? start
        : previous?.place?.book == at.book
            ? start
            : 0;
    return DocumentRange(
        math.min(lower, at.para), boundary?.place?.para, previous, next);
  }
}

/// A display-only projection. Keep the original Branch instances and parents
/// for the address bar, document contents, linked works and expansion state.
Future<List<Branch>> nikayaDocuments(Corpus corpus, Branch nikaya) async {
  final result = <Branch>[];
  // Keep unnumbered works available when a collection has partial coverage.
  bool project(Branch branch) {
    if (_isDivider(branch)) return false;
    if (branch.isDocument) {
      result.add(branch);
      return true;
    }
    final start = result.length;
    var numbered = false;
    for (final child in branch.children) {
      if (project(child)) numbered = true;
    }
    if (!numbered) {
      result.removeRange(start, result.length);
      result.add(branch);
    }
    return numbered;
  }

  for (final volume in nikaya.place == null ? nikaya.children : [nikaya]) {
    final book = volume.place?.book;
    if (book != null) await corpus.tree(book);
    if (volume == nikaya) {
      for (final child in volume.children) {
        project(child);
      }
    } else {
      project(volume);
    }
  }
  return result;
}

// KP 1–4 have no sentence links in ePitaka. These nine Pj-i headings
// correspond to whole texts, so never inject them into interleaved passages.
extension LibraryCompanions on Corpus {
  Future<Place?> _kpChapter(Branch source, String target) async {
    if (source.place?.book != 'Khp' || target != 'Pj-i') return null;
    const headings = {
      'KP 1': '1. Saraṇattayavaṇṇanā',
      'KP 2': '2. Sikkhāpadavaṇṇanā',
      'KP 3': '3. Dvattiṃsākāravaṇṇanā',
      'KP 4': '4. Kumārapañhavaṇṇanā',
      'KP 5': '5. Maṅgalasuttavaṇṇanā',
      'KP 6': '6. Ratanasuttavaṇṇanā',
      'KP 7': '7. Tirokuṭṭasuttavaṇṇanā',
      'KP 8': '8. Nidhikaṇḍasuttavaṇṇanā',
      'KP 9': '9. Mettasuttavaṇṇanā',
    };
    final label = headings[source.ref];
    if (label == null) return null;
    return (await tree(target))
        .where((b) => b.level == 2 && b.label == label)
        .firstOrNull
        ?.place;
  }

  Future<Place?> libraryCompanion(Branch source, String target) async {
    final chapter = await _kpChapter(source, target);
    if (chapter != null) return chapter;
    final place = source.place!;
    final nodes = await tree(place.book);
    final next = nodes
        .skipWhile((b) => b != source)
        .skip(1)
        .where((b) => b.level <= source.level)
        .firstOrNull;
    final matches =
        await links(place, target, until: next?.place?.para ?? 2147483647);
    return matches.firstOrNull?.place;
  }
}

class Passage {
  final Place place;
  final String pali, translation;
  final String matchLanguage;
  final bool heading, chantNote;
  // Alternating start/end offsets for the Roman edition's chant marks.
  final List<int> chantMarks;
  bool get englishProse =>
      pali.isEmpty && translation.isNotEmpty && isChantingBook(place.book);
  const Passage(this.place, this.pali,
      {this.translation = '',
      this.heading = false,
      this.chantNote = false,
      this.chantMarks = const [],
      this.matchLanguage = ''});

  bool get chantMetadata =>
      chantNote || (heading && isChantingBook(place.book));

  String speechText(bool original) {
    if (chantMetadata) return '';
    final text = original ? pali : translation;
    if (!isChantingBook(place.book)) return text;
    // Mask beat marks and rubrics without shifting word highlight offsets.
    return text.replaceAllMapped(_rubrics, (m) => ' ' * (m.end - m.start));
  }

  static final _rubrics = RegExp(r'\([23]×\)|\(Women:[^)]*\)|\||\{\d+\}|\[\d+\]');
}

class Entry {
  final String word, gloss, source, details;
  final Map<String, String> parts;
  Entry(this.word, this.gloss, this.source, this.details, this.parts);
  String get lemma =>
      parts['Pāḷi'] ?? word.replaceFirst(RegExp(r' \d+(?:\.\d+)*$'), '');
}

String fold(String s) => s.toLowerCase().replaceAllMapped(
    RegExp('[āīūṅñṭḍṇḷṃṁ]'),
    (m) => 'aiunntdnlmm'['āīūṅñṭḍṇḷṃṁ'.indexOf(m[0]!)]);
String cleanText(String s, {bool variants = false}) {
  if (s.contains('<') || s.contains('&')) s = html.parseFragment(s).text ?? '';
  if (!variants) s = s.replaceAll(RegExp(r'\[[^\]]*\]'), '');
  return s.replaceAll(RegExp(r'\s+'), ' ').trim();
}

Map<String, String> _decode(Uint8List bytes) => Map<String, String>.from(
    jsonDecode(utf8.decode(GZipDecoder().decodeBytes(bytes))));

Future<Map<String, String>> _englishHeadings() async {
  final bytes = await rootBundle.load('assets/reader_titles_en.json.gz');
  return compute(_decode,
      bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes));
}

/// Keep ePitaka coordinates until crossing the legacy bookmark boundary.
class Corpus {
  final Database? _db;
  Database get db =>
      _db ?? (throw StateError('No local database for this corpus'));
  final _guides = <String, _Guide>{};

  final _loadingGuides = <String, Future<_Guide>>{};

  Future<_Guide> _completeGuide(String book) async {
    final guide = _guides[book]!;
    if (guide.rows.isNotEmpty) return guide;
    return _loadingGuides.putIfAbsent(book, () async {
      try {
        return _guides[book] = (await _loadGuides(book))[book]!;
      } catch (_) {
        // Previously installed shells may have only the complete offline bundle.
        final all = await _loadGuides('assets/chanting');
        return _guides[book] = all[book]!;
      } finally {
        _loadingGuides.remove(book);
      }
    });
  }

  // The outline can sample already decoded guides without loading more pages.
  Iterable<Passage>? chantPassages(String book) {
    final rows = _guides[book]?.rows;
    return rows == null || rows.isEmpty ? null : rows;
  }

  Future<void> loadChanting() async {
    if (_guides.isNotEmpty) return;
    _guides.addAll(await _loadGuides());
    for (final entry in _guides.entries) {
      final title = entry.value.headings.first;
      books[entry.key] = Branch(title['title'] as String,
          parent: root.group('Chanting'), place: Place.from(title));
    }
  }

  final extra = <String>{};
  final root = Branch('Library');
  final books = <String, Branch>{};
  final records = <String, DbRow>{};
  final _trees = <String, Future<List<Branch>>>{};
  Corpus(this._db);

  final translatedTitles = <String, Map<String, String>>{};
  final _foldedTitles = <String, Map<String, String>>{};
  final _loadingTitles = <String, Future<void>>{};
  Future<Map<String, String>> readTitles(String lang) async {
    if (lang == 'en') return _englishHeadings();
    if (!installedReaderLanguages.contains(lang) ||
        !RegExp(r'^[a-z0-9_]+$').hasMatch(lang)) {
      return {};
    }
    final rows = await db.rawQuery('''SELECT h.book_id,h.para_id,t.translation
      FROM epi.headings h JOIN lang_$lang.sentences t USING(book_id,para_id)
      WHERE h.level<10 AND t.line_id=1 AND length(t.translation) BETWEEN 1 AND 220''');
    return {
      for (final r in rows)
        Place.from(r).key: cleanText(r['translation'] as String)
    };
  }

  Future<void> prepareTitles(String language) async {
    await Future.wait(_titleLanguages(language)
        .map((lang) => _loadingTitles.putIfAbsent(lang, () async {
              try {
                final names = await readTitles(lang);
                translatedTitles[lang] = names;
                _foldedTitles[lang] =
                    names.map((key, text) => MapEntry(key, fold(text)));
              } catch (error) {
                // An unavailable offline pack must never block Pāḷi search.
                debugPrint('Could not load $lang titles: $error');
                _loadingTitles.remove(lang);
              }
            })));
  }

  Set<String> _titleLanguages(String language) =>
      {'en', if (language.isNotEmpty) language};

  Future<void> load() async {
    populate(await db.rawQuery('SELECT * FROM epi.books ORDER BY id'),
        await db.rawQuery('''SELECT b.id,b.name,min(e.para_id) AS first_para
      FROM ext.extra_sentence e JOIN books b ON e.book_id=b.id GROUP BY b.id'''));
    await loadChanting();
  }

  void populate(Iterable<DbRow> volumes, Iterable<DbRow> extras) {
    // Folder order follows the first volume inserted. ePiṭaka row IDs
    // start with Sutta, whereas TPR's books.sort_order starts with Vinaya.
    Iterable<DbRow> ordered(Iterable<DbRow> rows, String field) sync* {
      final remaining = {for (final row in rows) row[field]: row};
      for (final id in libraryBookOrder) {
        final row = remaining.remove(id);
        if (row != null) yield row;
      }
      // New volumes must remain reachable before the next order refresh.
      yield* remaining.values;
    }

    for (final r in ordered(volumes, 'book_id')) {
      final id = r['book_id'] as String;
      if (books.containsKey(id)) continue;
      records[id] = r;
      final layer = r['category'] as String;
      var parent = layer == 'Mūla' ? root : root.group(layer);
      for (final name in [r['nikaya'], r['sub_nikaya']]) {
        if (name is String && name.isNotEmpty && name != parent.label) {
          parent = parent.group(name);
        }
      }
      final name =
          (r['book_name'] as String).replaceFirst(RegExp(r'^[A-Z]+\d+-'), '');
      books[id] = Branch(name,
          ref: _wholeWorks[id] ?? '',
          parent: parent,
          place: Place(id, r['para_id'] as int? ?? 1));
    }
    for (final row in ordered(extras, 'id')) {
      final id = row['id'] as String;
      extra.add(id);
      books[id] = Branch(row['name'] as String,
          parent: root.group('Añña').group('Byākaraṇa'),
          place: Place(id, row['first_para'] as int));
    }
  }

  Future<List<Branch>> tree(String id) =>
      _trees.putIfAbsent(id, () => _loadTree(id));
  Future<List<Branch>> _loadTree(String id) async {
    final guide = _guides[id];
    if (guide != null) return branches(id, guide.headings);
    final rows = await db.rawQuery(
        'SELECT * FROM epi.headings WHERE book_id=? AND level<10 ORDER BY para_id,level',
        [id]);
    return branches(id, rows);
  }

  List<Branch> branches(String id, Iterable<DbRow> rows) {
    final volume = books[id]!;
    final stack = [volume], all = [volume];
    for (final r in _navigationRows(rows)) {
      final level = r['level'] as int;
      final place = Place.from(r);
      if (level == 1 && place.para == volume.place!.para) continue;
      while (stack.last.level >= level && stack.length > 1) {
        stack.removeLast();
      }
      final sc = (r['sc_id'] as String? ?? '').trim();
      final ref = sc.isEmpty || stack.any((b) => b.isDocument)
          ? ''
          : displayCitation(sc);
      final title = cleanText(r['title'] as String);
      final n = Branch(
          ref.isEmpty
              ? title
              : libraryLabel(title).replaceFirst(' (bhikkhunīvibhaṅgo)', ''),
          ref: ref,
          level: level,
          parent: stack.last,
          place: place);
      stack.add(n);
      all.add(n);
    }
    if (const bool.fromEnvironment('TPR_OBSERVE')) {
      _documentStarts[id] = [
        for (final branch in all)
          if (branch.isLibraryDocument && branch.libraryEntry == branch)
            branch.place!.para,
      ]..sort();
    }
    return all;
  }

  // Public library boundaries only. Never emit a cursor, line or selected text.
  final _documentStarts = <String, List<int>>{};
  String activityDocument(Place place) {
    final starts = _documentStarts[place.book];
    var lo = 0, hi = starts?.length ?? 0;
    while (lo < hi) {
      final mid = (lo + hi) ~/ 2;
      if (starts![mid] <= place.para) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return '${place.book}:${lo == 0 || isChantingBook(place.book) ? 0 : starts![lo - 1]}';
  }

  Future<Branch> at(Place p) async {
    final list = await tree(p.book);
    return list.lastWhere((b) => b.place!.para <= p.para,
        orElse: () => list.first);
  }

  Future<int?> originalGuidePage(Place place) async {
    final guide = await _completeGuide(place.book);
    if (guide.pages.isEmpty) return null;
    return math.max(1, guide.pages.lastIndexWhere((p) => p <= place.para) + 1);
  }

  Future<Place?> fromPage(String book, int page) async {
    final guide = _guides[book];
    if (guide != null) {
      return (_splitGuides ? await _completeGuide(book) : guide).fromPage(page);
    }
    final rows = await db.rawQuery(
        'SELECT * FROM ext.page_break WHERE tpr_book=? AND tpr_page>=? ORDER BY tpr_page LIMIT 1',
        [book, page]);
    return rows.isEmpty ? null : Place.from(rows.first);
  }

  Future<List<Passage>> read(Place p,
          {String language = '',
          bool variants = false,
          int count = 100,
          bool before = false}) =>
      ReadingFirst.run(() async {
        final guide = _guides[p.book];
        if (guide != null) {
          final loaded = _splitGuides ? await _completeGuide(p.book) : guide;
          return loaded.read(p, count, before, language);
        }
        final translated = installedReaderLanguages.contains(language) &&
            RegExp(r'^[a-z0-9_]+$').hasMatch(language);
        final dir = before ? 'DESC' : 'ASC';
        final rows = await db.rawQuery('''
 SELECT s.*, ${translated ? 't.translation' : 'NULL AS translation'},
 EXISTS (SELECT 1 FROM epi.headings h WHERE h.book_id=s.book_id AND h.para_id=s.para_id AND h.level<10) AS heading
 FROM ${extra.contains(p.book) ? "ext.extra_sentence" : "epi.sentences"} s
 ${translated ? 'LEFT JOIN lang_$language.sentences t USING(book_id,para_id,line_id)' : ''}
 WHERE s.book_id=? AND (s.para_id,s.line_id) ${before ? '<' : '>='} (?,?)
 ORDER BY s.para_id $dir,s.line_id $dir LIMIT ?''',
            [p.book, p.para, p.line, count]);
        return [
          for (final r in before ? rows.reversed : rows)
            Passage(Place.from(r),
                cleanText(r['pali'] as String? ?? '', variants: variants),
                translation: cleanText(r['translation'] as String? ?? '',
                    variants: true),
                heading: r['heading'] == 1 && r['line_id'] == 1)
        ];
      });
  List<String> related(String id) => [
        for (final key in ['attha_ref', 'tika_ref'])
          if (records[id]?[key] case final String ref
              when books.containsKey(ref))
            ref
      ];
  Future<List<DbRow>> alignedRows(
      Place source, String target, int through) async {
    return db.rawQuery(
        '''SELECT DISTINCT l.src_para,l.src_line,d.* FROM epi.book_links l
 JOIN epi.sentences d ON d.book_id=l.dst_book AND d.para_id=l.dst_para AND d.line_id=l.dst_line
 WHERE l.src_book=? AND l.dst_book=? AND l.src_para BETWEEN ? AND ?
 ORDER BY l.src_para,l.src_line,d.para_id,d.line_id''',
        [source.book, target, source.para, through]);
  }

  Future<List<Passage>> links(Place p, String target, {int? until}) async {
    final rows = await db.rawQuery('''
 SELECT DISTINCT s.book_id,s.para_id,s.line_id,s.pali FROM epi.book_links l
 JOIN epi.sentences s ON s.book_id=l.dst_book AND s.para_id=l.dst_para AND s.line_id=l.dst_line
 WHERE l.src_book=? AND l.dst_book=? AND l.src_para>=? AND l.src_para<?
 ${until == null ? 'AND l.src_line=?' : ''}
 ORDER BY s.para_id,s.line_id LIMIT 30''', [
      p.book,
      target,
      p.para,
      until ?? p.para + 1,
      if (until == null) p.line
    ]);
    return [
      for (final r in rows)
        Passage(Place.from(r), cleanText(r['pali'] as String))
    ];
  }

  Future<List<String>> grammar(String word) async {
    final rows = await db.rawQuery(
        'SELECT definition FROM dpd_grammar WHERE word=?',
        [word.toLowerCase()]);
    return [
      for (final r in rows)
        for (final tr in html
            .parseFragment(r['definition'] as String)
            .querySelectorAll('tr'))
          tr.querySelectorAll('td').map((c) => c.text.trim()).join(' ')
    ];
  }

  Future<List<String>> family(String word) async {
    final rows = await db.rawQuery(
        """SELECT f.data FROM dpd d JOIN dpd__word_family_compound w ON d.id=w.id
      JOIN dpd__family_compound f ON instr(' '||w.family_compound||' ',' '||f.compound_family||' ')>0
      WHERE d.word=?""", [word]);
    return [
      for (final r in rows)
        for (final item in jsonDecode(r['data'] as String) as List)
          if (item is List && item.length >= 3) item.take(3).join(' · ')
    ];
  }

  // Fetch only short summaries for a batch of visible words. Keep the same
  // exact-match priority and headword order as the full dictionary.
  Future<Map<String, Gloss>> quickGlosses(Set<String> words) async {
    if (words.isEmpty) return {};
    String slots(int count) => List.filled(count, '?').join(',');
    final rows = await db.rawQuery('''
      SELECT i.inflection, i.headwords, g.definition AS grammar
      FROM dpd_inflections_to_headwords i
      LEFT JOIN dpd_grammar g ON g.word=i.inflection
      WHERE i.inflection IN (${slots(words.length)})''', words.toList());
    final forms = {for (final w in words) w: <String>{}};
    final grammar = <String, String?>{};
    for (final r in rows) {
      final w = r['inflection'] as String;
      forms[w]!.addAll((r['headwords'] as String).split(','));
      grammar[w] = r['grammar'] as String?;
    }
    final keys = {...words, ...forms.values.expand((v) => v)}.toList();
    final summaries = <String, String>{};
    for (int i = 0; i < keys.length; i += 500) {
      final chunk = keys.skip(i).take(500).toList();
      final entries = await db.rawQuery('''
        SELECT word, substr(definition,1,CASE WHEN instr(definition,'</summary>')>0
          THEN instr(definition,'</summary>')-1 ELSE 512 END) AS summary
        FROM dpd WHERE word IN (${slots(chunk.length)})''', chunk);
      for (final r in entries) {
        summaries[r['word'] as String] = r['summary'] as String;
      }
    }
    final result = <String, Gloss>{};
    for (final w in words) {
      for (final key in [w, ...(forms[w]!.toList()..sort())]) {
        final summary = summaries[key];
        if (summary == null) continue;
        final gloss = Gloss.parse(summary, grammar[w], key);
        if (gloss.meaning.isNotEmpty) {
          result[w] = gloss;
          break;
        }
      }
    }
    return result;
  }

  Future<List<Entry>> lookup(String word) async {
    final w = word.toLowerCase();
    final matches = await db.rawQuery(
        'SELECT headwords FROM dpd_inflections_to_headwords WHERE inflection=?',
        [w]);
    final forms = {
      w,
      for (final row in matches) ...(row['headwords'] as String).split(',')
    };
    final entries = await db.rawQuery(
        'SELECT word,definition FROM dpd WHERE word IN (${forms.map((_) => '?').join(',')}) ORDER BY word=? DESC,word LIMIT 20',
        [...forms, w]);
    if (entries.isEmpty) {
      final fallback = await db.rawQuery(
          'SELECT d.word,d.definition,b.name FROM dictionary d JOIN dictionary_books b ON b.id=d.book_id WHERE d.word=? AND b.user_choice=1 ORDER BY b.user_order LIMIT 12',
          [w]);
      return [
        for (final r in fallback)
          Entry(w, cleanText(r['definition'] as String), r['name'] as String,
              r['definition'] as String, {})
      ];
    }
    return entries
        .map((r) => parseEntry(r['word'] as String, r['definition'] as String))
        .toList();
  }

  Entry parseEntry(String word, String raw) {
    final doc = html.parseFragment(raw);
    final parts = <String, String>{};
    for (final tr in doc.querySelectorAll('tr')) {
      final label = tr.querySelector('th')?.text.trim();
      final value = tr.querySelector('td')?.text.trim();
      if (label != null && value != null && value.isNotEmpty) {
        parts[label] = value;
      }
    }
    final gloss = doc.querySelector('summary')?.text ?? doc.text ?? '';
    return Entry(word, gloss.replaceFirst(RegExp(r'^[^:]+:\s*'), ''),
        'Digital Pāḷi Dictionary', raw, parts);
  }

  Future<List<DbRow>> headingRows() => db.rawQuery(
      'SELECT book_id,para_id,level,title,sc_id FROM epi.headings WHERE level<10 ORDER BY book_id,para_id');

  // Headings are small enough to normalize once per open library. SQLite's
  // built-in lower() only handles ASCII, including on Android.
  Future<List<({Passage hit, String title, String folded, String ref})>>?
      _headings;
  Future<List<({Passage hit, String title, String folded, String ref})>>
      _indexTitles() async {
    final rows = (await headingRows())
        .followedBy(_guides.values.expand((guide) => guide.headings));
    final result = <({Passage hit, String title, String folded, String ref})>[];
    for (final row in _navigationRows(rows)) {
      if (!books.containsKey(row['book_id'])) continue;
      final ref = (row['sc_id'] as String? ?? '').trim().toLowerCase();
      final title = row['title'] as String? ?? '';
      final text = ref.isEmpty
          ? title
          : '${displayCitation(ref)}   ${libraryLabel(title)}';
      result.add((
        hit: Passage(Place.from(row), text, heading: true),
        title: title.toLowerCase(),
        folded: fold(title),
        ref: ref
      ));
      // The first subsection shares the Āyatanayamaka chapter heading.
      if (ref == 'ya3' && row['book_id'] == 'Yam-i' && row['para_id'] == 1463) {
        result
            .add((hit: result.last.hit, title: '', folded: '', ref: 'ya3.1.1'));
      }
      if (result.length % 1000 == 0) await Future<void>.delayed(Duration.zero);
    }
    return result;
  }

  Future<List<Passage>> titles(String query,
      {int limit = 40,
      bool exact = false,
      String scope = '',
      String language = '',
      String? original}) =>
      scopedTitles(query, limit: limit, exact: exact, scope: scope,
          language: language, original: original);

  Future<List<Passage>> scopedTitles(String query,
      {int limit = 40, bool exact = false, String scope = '',
      String language = '', String? original, Set<String>? booksInScope,
      bool translationOnly = false}) async {
    bool inScope(String id) => (scope.isEmpty || scope == id) &&
        (booksInScope == null || booksInScope.contains(id));
    if (language.isNotEmpty) await prepareTitles(language);
    final q = query.trim().toLowerCase();
    final parts = q.split(':');
    if (parts.length == 3) {
      final id =
          books.keys.where((k) => k.toLowerCase() == parts[0]).firstOrNull;
      final para = int.tryParse(parts[1]), line = int.tryParse(parts[2]);
      if (id != null && inScope(id) && para != null && line != null) {
        return read(Place(id, para, line), count: 1);
      }
    }
    final ref = compactCitation(q)
        .replaceFirstMapped(RegExp(r'^(bu|bi)(pj|ss|ay|np|pc|pd|sk|as)(?=\d)'),
            (m) => 'pli-tv-${m[1]}-vb-${m[2]}')
        .replaceFirstMapped(RegExp(r'^(kd|pvr)(?=\d)'), (m) => 'pli-tv-${m[1]}')
        .replaceFirst(RegExp(r'^pa[ṭt][ṭt]h(?=\d)'), 'patthana');
    for (final work in _wholeWorks.entries) {
      final volume = books[work.key];
      if (volume != null &&
          inScope(work.key) &&
          work.value.toLowerCase().replaceAll(' ', '') == ref) {
        return [Passage(volume.place!, volume.title, heading: true)];
      }
    }
    final index = await (_headings ??= _indexTitles());
    final needle = exact ? q : fold(q);

    final translatedNeedle = exact
        ? (original ?? query).trim().toLowerCase()
        : fold((original ?? query).trim());
    final aliases = [
      if (language.isNotEmpty)
        for (final lang in _titleLanguages(language))
          if ((exact ? translatedTitles : _foldedTitles)[lang]
              case final names?)
            names
    ];
    bool translated(Place place) => aliases.any((names) {
          final text = names[place.key];
          return text != null &&
              (exact ? text.toLowerCase() : text).contains(translatedNeedle);
        });
    final scoped = index.where((h) => inScope(h.hit.place.book));
    var match =
        ref.isEmpty ? null : scoped.where((h) => h.ref == ref).firstOrNull;
    final single =
        RegExp(r'^([a-z]+(?:\d+\.)?|pli-tv-(?:bu|bi)-vb-[a-z]+)(\d{1,9})$')
            .firstMatch(ref);
    if (match == null && single != null) {
      final number = int.parse(single[2]!);
      final prefix = single[1]!;
      match = scoped.where((h) {
        if (!h.ref.startsWith(prefix)) return false;
        final range = h.ref.substring(prefix.length).split('-');
        return range.length == 2 &&
            (int.tryParse(range.first) ?? number + 1) <= number &&
            (int.tryParse(range.last) ?? -1) >= number;
      }).firstOrNull;
    }
    if (match != null && match.hit.place.book == 'Dhp' &&
        RegExp(r'^dhp[1-9]\d{0,2}$').hasMatch(ref)) {
      final n = int.parse(ref.substring(3));
      if (n < dhpStarts.length) {
        final name = match.hit.pali.split('   ').last;
        return [Passage(Place('Dhp', dhpStarts[n]), 'DHP $n   $name', heading: true)];
      }
    }
    // Some divisions have no citation on the parent heading. Only match
    // complete components (SN 4 must not include SN 40). The navigation
    // index is already in reading order and can repeat a work on subheadings.
    if (match == null && RegExp(r'^[a-z-]+\d+(?:\.\d+)*\.?$').hasMatch(ref)) {
      final prefix = ref.endsWith('.') ? ref : '$ref.';
      final seen = <String>{};
      final children = scoped
          .where((h) => h.ref.startsWith(prefix) && seen.add(h.ref))
          .take(limit)
          .map((h) => h.hit)
          .toList();
      if (children.isNotEmpty) return children;
    }
    return [
      if (match != null) match.hit,
      for (final b in books.values)
        if (inScope(b.place!.book) &&
            ((!translationOnly && (exact ? b.label.toLowerCase() : fold(b.label)).contains(needle)) ||
                b.place!.book.toLowerCase() == q ||
                translated(b.place!)))
          Passage(b.place!, b.title, heading: true),
      ...scoped
          .where((h) =>
              (ref.isEmpty || h.ref != ref) &&
              ((!translationOnly && (exact ? h.title : h.folded).contains(needle)) ||
                  translated(h.hit.place)))
          .take(limit)
          .map((h) => h.hit),
    ];
  }

  /// Restrict a coarse alignment to the section that contains the passage.
  Future<Place?> linkedHeading(Place source, String target) async {
    final section = await at(source);
    if (section.level == 0) return null;
    final treeNodes = await tree(source.book);
    final next = treeNodes
        .skipWhile((n) => n != section)
        .skip(1)
        .where((n) => n.level <= section.level)
        .firstOrNull;
    final candidates = await links(section.place!, target,
        until: next?.place?.para ?? 2147483647);
    if (candidates.isEmpty) return _kpChapter(section, target);
    final heading = await at(candidates.first.place);
    return heading.level == 0 ? null : heading.place;
  }

  /// Search each index in batches. Use a cursor rather than OFFSET so late
  /// pages cost the same as the first one. Several units can hit one sentence.
  Stream<List<Passage>> passages(String query,
      {String? book, bool exact = false, String language = ''}) =>
      scopedPassages(query, book: book, exact: exact, language: language);

  Stream<List<Passage>> scopedPassages(String query,
      {String? book, bool exact = false, String language = '', Set<String>? booksInScope}) async* {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return;
    if (book == null || !_guides.containsKey(book)) {
      yield* indexedPassages(query,
          book: book, exact: exact, language: language, booksInScope: booksInScope);
    }
    if (language.isNotEmpty && language != 'en') return;
    final needle = exact ? q : fold(q);
    for (final entry in _guides.entries) {
      if (book != null && entry.key != book) continue;
      if (booksInScope != null && !booksInScope.contains(entry.key)) continue;
      final hits = <Passage>[];
      final guide = _splitGuides ? await _completeGuide(entry.key) : entry.value;
      for (final row in guide.rows) {
        if (row.chantMetadata) continue;
        final text = language.isEmpty ? row.pali : row.translation;
        if ((exact ? text.toLowerCase() : fold(text)).contains(needle)) {
          hits.add(Passage(row.place, text));
          if (hits.length == 32) {
            yield hits.toList();
            hits.clear();
          }
        }
      }
      if (hits.isNotEmpty) yield hits;
    }
  }

  Stream<List<Passage>> indexedPassages(String query,
      {Set<String>? booksInScope, String? book, bool exact = false, String language = ''}) async* {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return;
    final translation = language.isNotEmpty;
    if (translation &&
        (!installedReaderLanguages.contains(language) ||
            !RegExp(r'^[a-z0-9_]+$').hasMatch(language))) {
      return;
    }
    final indexed =
        localSearchReady && RegExp(r'[\p{L}\p{N}]', unicode: true).hasMatch(q);
    final table = translation ? 'lang_$language.sentences' : 'epi.sentences';
    final field = translation ? 'translation' : 'pali';
    final fts = translation ? 'fts_translation_unit' : 'fts_unit';
    final filter = translation
        ? 'JOIN search_translation_unit tr ON tr.rowid_=f.rowid JOIN search_unit u ON tr.unit_id=u.id'
        : 'JOIN search_unit u ON f.rowid=u.id';
    const size = 32;
    int last = 0;
    final seen = <String>{};
    while (true) {
      final rows = await db.rawQuery(
          indexed
              ? '''
 WITH hits AS (SELECT u.*,f.rowid AS cursor FROM $fts f $filter
 WHERE $fts MATCH ? AND f.rowid>? ${translation ? 'AND tr.lang=?' : ''}
 ${book == null ? '' : 'AND u.epi_book=?'} ORDER BY f.rowid LIMIT $size)
 SELECT h.cursor,h.epi_book AS book_id,s.para_id,s.line_id,s.$field AS body
 FROM hits h LEFT JOIN $table s ON s.book_id=h.epi_book AND s.para_id BETWEEN h.start_para AND h.end_para
 ${translation ? '' : '''UNION ALL SELECT h.cursor,h.epi_book AS book_id,e.para_id,e.line_id,e.pali AS body
 FROM hits h JOIN ext.extra_sentence e ON e.book_id=h.epi_book AND e.para_id BETWEEN h.start_para AND h.end_para'''}
 ORDER BY cursor,para_id,line_id'''
              : '''
 SELECT rowid AS cursor,book_id,para_id,line_id,$field AS body FROM $table WHERE instr(lower($field),?)>0 AND rowid>?
 ${book == null ? '' : 'AND book_id=?'} ORDER BY rowid LIMIT $size''',
          [
            indexed ? '"${q.replaceAll('"', '""')}"*' : q,
            last,
            if (indexed && translation) language,
            if (book != null) book
          ]);
      if (rows.isEmpty) return;
      last = rows.last['cursor'] as int;
      final batch = <Passage>[];
      final needle = exact ? q : fold(q);
      for (int i = 0; i < rows.length; i++) {
        final r = rows[i];
        if (booksInScope != null && !booksInScope.contains(r['book_id'])) continue;
        if (r['body'] == null || !books.containsKey(r['book_id'])) continue;
        final place = Place.from(r);
        var text = cleanText(r['body'] as String, variants: true);
        var haystack = exact ? text.toLowerCase() : fold(text);
        if (!haystack.contains(needle) && q.contains(' ') && indexed) {
          final length = haystack.length;
          for (int j = i + 1;
              j < rows.length &&
                  rows[j]['cursor'] == r['cursor'] &&
                  haystack.length - length < needle.length;
              j++) {
            final next =
                cleanText(rows[j]['body'] as String? ?? '', variants: true);
            text += ' $next';
            haystack += ' ${exact ? next.toLowerCase() : fold(next)}';
          }
          final offset = haystack.indexOf(needle);
          if (offset < 0 || offset >= length) continue;
        }
        if (haystack.contains(needle) && seen.add(place.key)) {
          batch.add(Passage(place, text));
        }
      }
      if (batch.isNotEmpty) yield batch;
      if (!indexed && rows.length < size) return;
    }
  }
}
