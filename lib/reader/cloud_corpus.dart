import 'dart:async';
import 'corpus.dart';
import 'pack_store.dart';

/// Same reading API as the bundled SQLite release. Only opaque package
/// identifiers are requested. Queries and personal data stay on the device.
class CloudCorpus extends Corpus {
  final PackStore store;
  CloudCorpus(this.store) : super(null);
  late final Map manifest;
  late final List<String> languages;
  late final List<DbRow> headings;
  final _byBook = <String, List<DbRow>>{};
  final _trees = <String, List<Branch>>{};
  final _firstChunk = <String, int>{};
  final _chunks = <(String, int)>[];
  final _glosses = <String, Gloss>{};
  final _prefetch = <String, Future<void>>{};
  final _warmPacks = <String>{};
  final _headingIds = <String, Set<int>>{};
  // A changed preview cursor or tab switch can reopen a volume larger than
  // the decoded pack cache. Retain just the last large range for this release.
  ((String, int, int?, String, bool), List<Passage>)? _lastDocument;
  Map get volumes => manifest['volumes'];
  List blocks(String book) => volumes[book][1];
  @override
  Future<void> load() async {
    manifest = await store.manifest();
    languages = List<String>.from(manifest['languages']);
    final catalog = await store.get(manifest['catalog']) as List;
    populate(
        (catalog[0] as List).cast<DbRow>(), (catalog[1] as List).cast<DbRow>());
    await loadChanting();
    headings = (catalog[2] as List).cast<DbRow>();
    for (final row in headings) {
      (_byBook[row['book_id'] as String] ??= []).add(row);
    }
    for (final book in volumes.keys.cast<String>()) {
      _firstChunk[book] = _chunks.length;
      for (int i = 0; i < blocks(book).length; i++) {
        _chunks.add((book, i));
      }
    }
  }

  @override
  Future<Map<String, String>> readTitles(String lang) async {
    final pack = manifest['titles']?[lang];
    if (pack == null) return super.readTitles(lang);
    return Map<String, String>.from(await store.get(pack) as Map);
  }

  // Resolve only references the web bootstrap can reopen unambiguously.
  String? shareReference(Place place) {
    DbRow? best;
    for (final row in _byBook[place.book] ?? const <DbRow>[]) {
      final para = row['para_id'] as int;
      if (para > place.para || (best != null && para < (best['para_id'] as int))) continue;
      final ref = row['sc_id'];
      if (ref is String && ref.isNotEmpty) best = row;
    }
    if (best == null) return null;
    final ref = best['sc_id'] as String;
    return headings.firstWhere((row) => row['sc_id'] == ref) == best &&
            ref == ref.toLowerCase()
        ? ref
        : null;
  }

  @override
  Future<List<DbRow>> headingRows() async => headings;
  @override
  Future<List<Branch>> tree(String id) async => isChantingBook(id)
      ? await super.tree(id)
      : _trees.putIfAbsent(id, () => branches(id, _byBook[id] ?? []));
  Future<(String, int)?> originalPage(Place place) async {
    if (isChantingBook(place.book)) {
      final page = await originalGuidePage(place);
      return page == null ? null : (place.book, page);
    }
    return originalPageFor(place, await store.get(manifest['pages']) as List);
  }

  static (String, int)? originalPageFor(Place place, List pages) {
    List? best, first;
    for (final row in pages) {
      if (row[2] != place.book) continue;
      if (first == null || row[3] < first[3] ||
          (row[3] == first[3] && row[4] < first[4])) {
        first = row;
      }
      if (row[3] > place.para ||
          (row[3] == place.para && row[4] > place.line)) {
        continue;
      }
      if (best == null || row[3] > best[3] ||
          (row[3] == best[3] && row[4] > best[4])) {
        best = row;
      }
    }
    if (best != null) return (best[0] as String, best[1] as int);
    // One printed TPR page can straddle two digital volumes.
    if (first == null) return null;
    final page = first[1] as int;
    final previous = page > 1 && pages.any((r) =>
        r[0] == first![0] && r[1] == page - 1 && r[2] != place.book);
    return (first[0] as String, previous ? page - 1 : page);
  }

  @override
  Future<Place?> fromPage(String book, int page) async {
    if (isChantingBook(book)) return super.fromPage(book, page);
    for (final r in await store.get(manifest['pages']) as List) {
      if (r[0] == book && r[1] >= page) return Place(r[2], r[3], r[4]);
    }
    return null;
  }

  int _block(Place p) {
    final rows = blocks(p.book);
    var low = 0, high = rows.length;
    while (low < high) {
      final mid = (low + high) ~/ 2;
      final row = rows[mid];
      if (row[0] < p.para || (row[0] == p.para && row[1] <= p.line)) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low == 0 ? 0 : low - 1;
  }

  Future<void> _translationMap(String language) async {
    final ref = manifest['translationRefs']?[language];
    if (ref == null) return;
    final groups = manifest['translationGroups'] ??= <String, dynamic>{};
    if (groups[language] == null) groups[language] = await store.get(ref);
  }

  Future<void> prepareDownloads() async {
    if (store.localOnly) return;
    for (final lang in (manifest['translationRefs'] as Map? ?? {}).keys) {
      await _translationMap(lang);
    }
  }

  Future<List<Passage>> _readBlock(
      String id, int index, String lang, bool variants,
      {void Function()? missingTranslation}) async {
    final b = blocks(id)[index];
    final rows = await store.get(b[2]) as List;
    List? trans;
    try {
      await _translationMap(lang);
    } on PackNotDownloaded {
      missingTranslation?.call();
    }
    final group = manifest['translationGroups']?[lang];
    if (lang.isNotEmpty && (group != null || b[4][lang] != null)) {
      try {
        if (group == null) {
          trans = await store.get(b[4][lang]) as List;
        } else {
          final chunk = _firstChunk[id]! + index;
          final size = group['size'] as int;
          final pack = await store.get(group['packs'][chunk ~/ size]) as List;
          trans = pack[chunk % size] as List;
        }
      } on PackNotDownloaded {
        // A previously saved Pāḷi volume remains readable offline.
        missingTranslation?.call();
      }
    }
    final titles = _headingIds.putIfAbsent(id, () => {
      for (final h in _byBook[id] ?? const <DbRow>[]) h['para_id'] as int
    });
    return [
      for (final (i, r) in rows.indexed)
        Passage(
            Place(id, r[0], r[1]), cleanText(r[2] ?? '', variants: variants),
            translation: cleanText(trans?[i] ?? '', variants: true),
            heading: r[1] == 1 && titles.contains(r[0]))
    ];
  }

  // The manifest already indexes both ends of each document. Read each
  // overlapping block once, retaining document order even on out-of-order
  // responses. Keep all rows available for Find, selection and the scrollbar.
  Future<(List<Passage>, int)> readDocument(Place at, DocumentRange range,
      String language, bool variants, bool Function() cancelled,
      {void Function(bool earlier, bool later)? onWindow}) async {
    final book = at.book;
    if (cancelled() || !volumes.containsKey(book) || blocks(book).isEmpty) {
      return (<Passage>[], 0);
    }
    (List<Passage>, int) anchored(List<Passage> rows) {
      final anchor = rows.indexWhere((row) => row.place.para > at.para ||
          (row.place.para == at.para && row.place.line >= at.line));
      return anchor < 0 ? (<Passage>[], 0) : (rows, anchor);
    }

    final key = (book, range.start, range.end, language, variants);
    final cached = _lastDocument;
    if (cached != null && cached.$1 == key && !store.localOnly) {
      // Passage identity owns the optional secondary translation in each pane.
      return anchored([
        for (final row in cached.$2)
          Passage(row.place, row.pali, translation: row.translation, heading: row.heading)
      ]);
    }
    var cacheable = !store.localOnly;
    final packs = blocks(book);
    var first = _block(Place(book, range.start));
    var end = first;
    while (end < packs.length && (range.end == null || packs[end][0] < range.end!)) {
      end++;
    }
    final partial = onWindow != null && end - first > 6;
    if (partial) {
      final anchor = _block(at).clamp(first, end - 1);
      final left = (anchor - 1).clamp(first, end - 3);
      onWindow(left > first, left + 3 < end);
      first = left;
      end = left + 3;
    }
    final parts = List<List<Passage>?>.filled(end - first, null);
    var next = first;
    var failed = false;
    Future<void> loadNext() async {
      while (next < end && !failed && !cancelled()) {
        final index = next++;
        try {
          parts[index - first] = await _readBlock(book, index, language, variants,
              missingTranslation: () => cacheable = false);
        } catch (_) {
          failed = true;
          rethrow;
        }
      }
    }
    await Future.wait([for (var i = 0; i < 4 && i < parts.length; i++) loadNext()]);
    if (cancelled()) return (<Passage>[], 0);
    final result = <Passage>[
      for (final part in parts)
        for (final row in part!)
          if (range.contains(row.place)) row
    ];
    if (!partial && parts.length > 4 && cacheable && !store.localOnly) {
      _lastDocument = (key, List.unmodifiable(result));
    }
    return anchored(result);
  }

  // Only load hover dictionaries for blocks actually on screen.
  void warmVisibleGlosses(Iterable<Passage> visible) {
    for (final row in visible) {
      final book = row.place.book;
      if (!volumes.containsKey(book) || blocks(book).isEmpty) continue;
      _warm(blocks(book)[_block(row.place)][3]);
    }
  }

  // Read the same block indices as the Pāḷi pane, even across page boundaries.
  Future<Map<String,String>> translationFor(List<Passage> rows, String language) async {
    final result = <String,String>{};
    final seen = <(String,int)>{};
    for (final row in rows) {
      final book = row.place.book;
      if (!volumes.containsKey(book) || blocks(book).isEmpty) continue;
      final index = _block(row.place);
      if (!seen.add((book,index))) continue;
      for (final translated in await _readBlock(book,index,language,false)) {
        result[translated.place.key] = translated.translation;
      }
    }
    return result;
  }

  void _warm(List ref) {
    final key = ref.first as String;
    if (_warmPacks.contains(key)) return;
    _prefetch.putIfAbsent(key, () async {
      try {
        final data = await store.get(ref) as Map;
        for (final e in data.entries) {
          if (_glosses.length >= 16000) _glosses.remove(_glosses.keys.first);
          _glosses[e.key] = Gloss(e.value[0], Gloss.expand(e.value[1]));
        }
        if (_warmPacks.length >= 4) _warmPacks.remove(_warmPacks.first);
        _warmPacks.add(key);
      } catch (_) {
        /* The passage remains readable without its dictionary. */
      } finally {
        _prefetch.remove(key);
      }
    });
  }

  @override
  Future<List<Passage>> read(Place p,
      {String language = '',
      bool variants = false,
      int count = 100,
      bool before = false}) async {
    if (isChantingBook(p.book)) {
      return super.read(p,
          language: language, variants: variants, count: count, before: before);
    }
    if (!volumes.containsKey(p.book) || blocks(p.book).isEmpty) return [];
    final packs = blocks(p.book);
    final result = <Passage>[];
    int i = _block(p);
    while (i >= 0 && i < packs.length && result.length < count) {
      if (count > 1) _warm(packs[i][3]);
      final rows = await _readBlock(p.book, i, language, variants);
      for (final row in before ? rows.reversed : rows) {
        final at = row.place;
        if ((at.para < p.para || at.para == p.para && at.line < p.line) ==
            before) {
          result.add(row);
        }
        if (result.length >= count) break;
      }
      i += before ? -1 : 1;
    }
    if (count >= 100 && i >= 0 && i < packs.length && !store.localOnly) {
      unawaited(
          store.ensure(packs[i][2]).then<void>((_) {}, onError: (Object _) {}));
    }
    return before ? result.reversed.toList() : result;
  }

  Future<List<DbRow>> _linked(Place p, String target, int through,
      {bool single = false, int? limit}) async {
    final ref = volumes[p.book]?[0];
    if (ref == null) return [];
    final links = await store.get(ref) as List;
    final rows = <DbRow>[];
    final seen = <String>{};
    for (final r in links) {
      if (r[0] < p.para ||
          r[0] > through ||
          r[2] != target ||
          single && r[1] != p.line) {
        continue;
      }
      if (!seen.add(r.join(':'))) continue;
      final dest = Place(target, r[3], r[4]);
      final line = (await read(dest, count: 1, variants: true)).firstOrNull;
      if (line?.place.key != dest.key) continue;
      rows.add({
        'src_para': r[0],
        'src_line': r[1],
        'book_id': target,
        'para_id': r[3],
        'line_id': r[4],
        'pali': line!.pali
      });
      if (rows.length == limit) break;
    }
    return rows;
  }

  @override
  Future<List<DbRow>> alignedRows(Place source, String target, int through) =>
      _linked(source, target, through);
  @override
  Future<List<Passage>> links(Place p, String target, {int? until}) async => [
        for (final r in await _linked(p, target, (until ?? p.para + 1) - 1,
            single: until == null, limit: 30))
          Passage(Place.from(r), cleanText(r['pali'] as String))
      ];

  Future<dynamic> _item(String kind, String word, {void Function()? onCold}) async {
    final shards = manifest[kind] as List;
    final shard =
        shards.lastWhere((s) => word.compareTo(s[0]) >= 0, orElse: () => null);
    if (shard == null) return null;
    if (onCold != null && !store.hasDecoded(shard[1])) onCold();
    return (await store.get(shard[1]))[word];
  }

  @override
  Future<Map<String, Gloss>> quickGlosses(Set<String> words) async {
    if (words.any((w) => !_glosses.containsKey(w))) {
      await Future.wait(_prefetch.values.toList());
    }
    return {
      for (final word in words)
        if (_glosses[word] != null) word: _glosses[word]!
    };
  }

  @override
  Future<List<Entry>> lookup(String word, {void Function()? onCold}) async {
    final w = word.toLowerCase();
    final forms = await _item('forms', w, onCold: onCold);
    final result = <Entry>[];
    for (final key in <String>{w, ...List<String>.from(forms?[0] ?? [])}) {
      final entry = await _item('entries', key, onCold: onCold);
      if (entry != null) result.add(parseEntry(key, entry[0]));
      if (result.length == 20) break;
    }
    return result;
  }

  @override
  Future<List<String>> grammar(String word) async {
    final data = await _item('forms', word.toLowerCase());
    return [for (final r in data?[1] ?? []) (r as List).join(' ')];
  }

  @override
  Future<List<String>> family(String word) async {
    final data = await _item('entries', word);
    return [
      for (final key in data?[1] ?? [])
        ...List<String>.from(await _item('families', key) ?? [])
    ];
  }

  Iterable<List> packs(
      {String? book,
      bool dictionary = false,
      bool index = false,
      bool all = false,
      String language = ''}) sync* {
    yield manifest['catalog'];
    for (final entry in (manifest['titles'] as Map? ?? {}).entries) {
      if (all || entry.key == language) yield entry.value;
    }
    if (all) yield manifest['pages'];
    if (all || index) {
      for (final entry in (manifest['indexes'] as Map).entries) {
        if (all || entry.key == language) {
          for (final shard in entry.value) {
            yield shard[1];
          }
        }
      }
    }
    if (all || dictionary) {
      for (final k in ['forms', 'entries', 'families']) {
        for (final shard in manifest[k]) {
          yield shard[1];
        }
      }
    }
    if (all || book != null) {
      for (final id in volumes.keys) {
        if (!all && id != book) continue;
        if (volumes[id][0] != null) yield volumes[id][0];
        final groups = manifest['translationGroups'] as Map? ?? {};
        for (final entry in groups.entries) {
          if (!all && entry.key != language) continue;
          final size = entry.value['size'] as int;
          final start = _firstChunk[id]!;
          final end = start + blocks(id).length;
          for (int i = start ~/ size; i * size < end; i++) {
            if (!all || i * size >= start) yield entry.value['packs'][i];
          }
        }
        for (final block in blocks(id)) {
          yield block[2];
          yield block[3];
          for (final translation in (block[4] as Map).entries) {
            if (all || translation.key == language) yield translation.value;
          }
        }
      }
    }
  }

  Future<void> download(Iterable<List> refs,
      {void Function(int, int)? progress, bool Function()? cancelled}) async {
    final todo = {for (final ref in refs) ref[0]: ref}.values.toList();
    final total = todo.fold<int>(0, (sum, r) => sum + (r[1] as int));
    int done = 0;
    final it = todo.iterator;
    Future<void> next() async {
      while (cancelled?.call() != true && it.moveNext()) {
        final ref = it.current;
        await store.ensure(ref);
        done += ref[1] as int;
        progress?.call(done, total);
      }
    }

    await Future.wait(List.generate(4, (_) => next()));
  }

  @override
  Stream<List<Passage>> indexedPassages(String query,
      {Set<String>? booksInScope, String? book, bool exact = false, String language = ''}) async* {
    try {
      final q = query.trim().toLowerCase();
      if (q.isEmpty) return;
      final index = manifest['indexes'][language] as List?;
      if (index == null) return;
      final needle = exact ? q : fold(q);
      final token =
          RegExp(r'[\p{L}\p{N}]+', unicode: true).firstMatch(fold(q))?[0];
      final candidates = <int>{};
      if (token == null) {
        candidates.addAll(Iterable.generate(_chunks.length));
      } else {
        for (int i = 0; i < index.length; i++) {
          final start = index[i][0] as String;
          if (i + 1 < index.length && token.compareTo(index[i + 1][0]) >= 0) {
            continue;
          }
          if (start.compareTo(token) > 0 && !start.startsWith(token)) break;
          final map = await store.get(index[i][1]) as Map;
          for (final e in map.entries) {
            if ((e.key as String).startsWith(token)) {
              candidates.addAll((e.value as List).cast<int>());
            }
          }
        }
      }
      for (final id in candidates.toList()..sort()) {
        final (volume, i) = _chunks[id];
        if (book != null && book != volume) continue;
        if (booksInScope != null && !booksInScope.contains(volume)) continue;
        final List<Passage> rows;
        try {
          rows = await _readBlock(volume, i, language, true);
        } on PackNotDownloaded {
          continue;
        }
        final length = rows.length;
        final hits = <Passage>[];
        String body(Passage r) => language.isEmpty ? r.pali : r.translation;
        for (int j = 0; j < length; j++) {
          String line = body(rows[j]);
          String normalized(String s) => exact ? s.toLowerCase() : fold(s);
          if (!normalized(line).contains(needle) &&
              q.contains(' ') &&
              normalized(line).contains(token ?? '')) {
            for (int k = j + 1;
                k < length + 20 &&
                    line.length - body(rows[j]).length < needle.length;
                k++) {
              if (k >= rows.length &&
                  i + 1 < blocks(volume).length &&
                  rows.length == length) {
                try {
                  rows.addAll(await _readBlock(volume, i + 1, language, true));
                } on PackNotDownloaded {
                  break;
                }
              }
              if (k >= rows.length) break;
              line += ' ${body(rows[k])}';
            }
          }
          final offset = normalized(line).indexOf(needle);
          if (offset >= 0 && offset < body(rows[j]).length) {
            hits.add(Passage(rows[j].place, line));
          }
        }
        if (hits.isNotEmpty) yield hits;
      }
    } catch (error, stack) {
      // A bilingual search cancels its sibling stream on the first error.
      // Yield the failure to active listeners only. Throwing from a pending
      // read after cancellation would instead fail the cancellation future.
      yield* Stream<List<Passage>>.error(error, stack);
    }
  }
}
