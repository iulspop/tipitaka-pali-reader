part of 'corpus.dart';

// Original TPR downloads use these IDs for bookmarks and page links.
bool isChantingBook(String book) =>
    book.startsWith('annya_chant_') ||
    book == 'annya_iit_chants' ||
    book == 'annya_sbs_chants';

const _splitGuides = bool.fromEnvironment('TPR_SPLIT_GUIDES');

class _Guide {
  final List<int> pages;
  final Map<int, int> aliases = {};
  final Map<int, int> indices = {};
  final List<Passage> rows = [];
  final List<DbRow> headings = [];

  _Guide.outline(String id, List entries) : pages = const [] {
    for (final row in entries) {
      headings.add(
          {'book_id': id, 'para_id': row[0], 'title': row[2], 'level': row[1]});
    }
  }

  _Guide(String id, List data) : pages = List<int>.from(data[0]) {
    for (final (i, line) in (data[1] as List).indexed) {
      if (line is int) {
        aliases[i + 1] = line;
        continue;
      }
      indices[i + 1] = rows.length;
      final at = Place(id, i + 1);
      final heading = line[0] > 0;
      rows.add(Passage(at, line[1],
          translation: line[2],
          heading: heading,
          chantNote: line[0] < 0,
          chantMarks: line.length > 3 ? List<int>.from(line[3]) : const []));
      if (heading) {
        headings.add({
          'book_id': id,
          'para_id': at.para,
          'title': line[1],
          'level': line[0]
        });
      }
    }
  }

  Place? fromPage(int page) {
    if (page < 1 || page > pages.length) return null;
    final para = pages[page - 1];
    return Place(rows.first.place.book, aliases[para] ?? para);
  }

  List<Passage> read(Place p, int count, bool before, String language) {
    // Each output row owns a paragraph. A cursor at line 2 skips that row.
    final index =
        indices[aliases[p.para] ?? p.para] ?? (p.para <= 0 ? 0 : rows.length);
    final at = (index + (p.line > 1 ? 1 : 0)).clamp(0, rows.length);
    final start = before ? math.max(0, at - count) : at;
    final end = before ? at : math.min(rows.length, at + count);
    return [
      for (final row in rows.getRange(start, end))
        if (language == 'en' || row.englishProse)
          row
        else
          Passage(row.place, row.pali,
              heading: row.heading,
              chantNote: row.chantNote,
              chantMarks: row.chantMarks)
    ];
  }
}

Map<String, _Guide> _decodeGuides(Uint8List bytes) {
  final data = jsonDecode(utf8.decode(GZipDecoder().decodeBytes(bytes))) as Map;
  return {
    for (final entry in data.entries)
      entry.key as String: _Guide(entry.key, entry.value)
  };
}

Future<Map<String, _Guide>> _loadGuides([String? book]) async {
  if (_splitGuides && book == null) {
    // An older edge or service worker may only have the complete bundle.
    // Keep the library usable while a release propagates.
    final ByteData bytes;
    try {
      bytes = await rootBundle.load('guide-outline.json.gz');
    } catch (_) {
      return _loadGuides('assets/chanting');
    }
    final payload =
        bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes);
    final directory =
        jsonDecode(utf8.decode(GZipDecoder().decodeBytes(payload))) as Map;
    return {
      for (final entry in directory.entries)
        entry.key as String: _Guide.outline(entry.key, entry.value)
    };
  }
  final bytes = await rootBundle
      .load(book == null ? 'assets/chanting.json.gz' : '$book.json.gz');
  return compute(_decodeGuides,
      bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes));
}
