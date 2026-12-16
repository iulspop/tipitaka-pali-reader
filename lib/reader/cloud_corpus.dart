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
  final _chunks = <(String, int)>[];
  final _glosses = <String, Gloss>{};
  final _prefetch = <String, Future<void>>{};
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

  @override
  Future<List<DbRow>> headingRows() async => headings;
  @override
  Future<List<Branch>> tree(String id) async => isChantingBook(id)
      ? await super.tree(id)
      : _trees.putIfAbsent(id, () => branches(id, _byBook[id] ?? []));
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
    return rows
        .lastIndexWhere(
            (r) => r[0] < p.para || (r[0] == p.para && r[1] <= p.line))
        .clamp(0, rows.length - 1);
  }

  Future<List<Passage>> _readBlock(
      String id, int index, String lang, bool variants) async {
    final b = blocks(id)[index];
    final rows = await store.get(b[2]) as List;
    List? trans;
    if (lang.isNotEmpty && b[4][lang] != null) {
      try {
        trans = await store.get(b[4][lang]) as List;
      } on PackNotDownloaded {
        // A previously saved Pāḷi volume remains readable offline.
      }
    }
    final titles = {for (final h in _byBook[id] ?? <DbRow>[]) h['para_id']};
    return [
      for (final (i, r) in rows.indexed)
        Passage(
            Place(id, r[0], r[1]), cleanText(r[2] ?? '', variants: variants),
            translation: cleanText(trans?[i] ?? '', variants: true),
            heading: r[1] == 1 && titles.contains(r[0]))
    ];
  }

  void _warm(List ref) {
    final key = ref.first as String;
    _prefetch.putIfAbsent(key, () async {
      try {
        final data = await store.get(ref) as Map;
        for (final e in data.entries) {
          if (_glosses.length >= 16000) _glosses.remove(_glosses.keys.first);
          _glosses[e.key] = Gloss(e.value[0], Gloss.expand(e.value[1]));
        }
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

  Future<dynamic> _item(String kind, String word) async {
    final shards = manifest[kind] as List;
    final shard =
        shards.lastWhere((s) => word.compareTo(s[0]) >= 0, orElse: () => null);
    return shard == null ? null : (await store.get(shard[1]))[word];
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
  Future<List<Entry>> lookup(String word) async {
    final w = word.toLowerCase();
    final forms = await _item('forms', w);
    final result = <Entry>[];
    for (final key in <String>{w, ...List<String>.from(forms?[0] ?? [])}) {
      final entry = await _item('entries', key);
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
      {String? book, bool exact = false, String language = ''}) async* {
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
  }
}
