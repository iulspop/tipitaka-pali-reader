import 'dart:convert';
import 'work_catalog.g.dart';
import 'corpus.dart';

/// Short links redirect to the same path and query on the canonical reader.
const readerShareHost = 'palireader.org';

Uri markedShareLink(Uri link) {
  final marked = link.replace(queryParameters: {...link.queryParameters, 'via': 'share'});
  return fitsReaderLink(marked) ? marked : link;
}

bool fitsReaderLink(Uri link) =>
    link.replace(host: 'tipitakapalireader.org').toString().length <= 4096;

/// Editorial records, independent of release heading order. End is exclusive.
class WorkRecord {
  final String key, book, source;
  final int start;
  final int? end;
  final List<String> aliases;
  final bool published;
  const WorkRecord(this.key, this.book, this.start, this.end,
      {this.aliases = const [],
      this.source = 'epitaka-vri',
      this.published = false});

  String get path => '/read/$key';
  bool contains(Place p) =>
      p.book == book && p.para >= start && (end == null || p.para < end!);
  Map<String, Object?> toJson() => {
        'key': key,
        'book': book,
        'start': start,
        'end': end,
        'aliases': aliases,
        'source': source,
        'published': published,
      };
}

const reviewedWorks = [
  WorkRecord('sn1.1', 'S-i', 6, 11, published: true),
  WorkRecord('sn56.11', 'S-v', 2474, 2488, published: true),
  WorkRecord('mn10', 'M-i', 280, 415, published: true),
  WorkRecord('chanting/daily', 'annya_chant_daily', 1, null,
      aliases: ['annya_chant_daily~1'],
      source: 'tpr-chanting',
      published: true),
  WorkRecord('mn9', 'M-i', 237, 280),
  WorkRecord('mn100', 'M-ii', 1653, null),
  WorkRecord('iti43', 'It', 387, 397),
  WorkRecord('iti44', 'It', 397, 408),
];

typedef ReferenceSpan = ({WorkRecord work, Place start, Place? endExclusive});

class WorkRegistry {
  final _keys = <String, WorkRecord>{};
  final List<WorkRecord> works;
  final _volumes = <String, List<WorkRecord>>{};
  WorkRegistry(Iterable<WorkRecord> records)
      : works = List.unmodifiable(records) {
    for (final work in works) {
      for (final key in [work.key, ...work.aliases]) {
        if (!RegExp(r'^[a-z0-9][a-z0-9._~-]*(/[a-z0-9][a-z0-9._~-]*)*$')
                .hasMatch(key) ||
            _keys.containsKey(key)) {
          throw StateError('Invalid or repeated work key $key');
        }
        _keys[key] = work;
      }
      (_volumes[work.book] ??= []).add(work);
    }
    for (final volume in _volumes.values) {
      volume.sort((a, b) => a.start.compareTo(b.start));
      WorkRecord? previous;
      for (final work in volume) {
        if (work.start < 1 ||
            (work.end != null && work.end! <= work.start) ||
            (previous != null &&
                (previous.end == null || previous.end! > work.start))) {
          throw StateError('Conflicting work bounds for ${work.key}');
        }
        previous = work;
      }
    }
    for (final key in _keys.keys) {
      final parts = key.split('/');
      for (var i = 1; i < parts.length; i++) {
        if (_keys.containsKey(parts.take(i).join('/'))) {
          throw StateError('Ambiguous path $key');
        }
      }
    }
  }
  WorkRecord? lookup(String id) => _keys[id.toLowerCase()];
  WorkRecord? at(Place p) {
    final volume = _volumes[p.book];
    if (volume == null) return null;
    var low = 0, high = volume.length;
    while (low < high) {
      final middle = (low + high) ~/ 2;
      if (volume[middle].start <= p.para) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low > 0 && volume[low - 1].contains(p) ? volume[low - 1] : null;
  }

  // A page is an interval in its authority's pagination, sometimes across works.
  static const _pages = {
    'ptsmi55': (Place('M-i', 275, 2), Place('M-i', 283, 1))
  };
  List<ReferenceSpan> resolve(String citation) {
    final key = citation.toLowerCase().replaceAll(RegExp(r'\s+'), '');
    final page = _pages[key];
    if (page != null) {
      final (start, end) = page;
      final matches = <ReferenceSpan>[];
      for (final w in works.where((w) => w.book == start.book)) {
        final first = w.start > start.para ? Place(w.book, w.start) : start;
        final last =
            w.end != null && w.end! <= end.para ? Place(w.book, w.end!) : end;
        if (first.para < last.para ||
            first.para == last.para && first.line < last.line) {
          matches.add((work: w, start: first, endExclusive: last));
        }
      }
      return matches..sort((a, b) => a.start.para.compareTo(b.start.para));
    }
    final w = lookup(key);
    return w == null
        ? []
        : [
            (
              work: w,
              start: Place(w.book, w.start),
              endExclusive: w.end == null ? null : Place(w.book, w.end!)
            )
          ];
  }
}

final workRegistry = WorkRegistry(
  (jsonDecode(workCatalogJson) as List).map((row) {
    final chanting = (row[0] as String).startsWith('chanting/');
    return WorkRecord(row[0], row[1], row[2], row[3],
        source: chanting ? 'tpr-chanting' : 'epitaka-vri',
        aliases: chanting ? ['${row[1]}~1'] : const [],
        published: true);
  }),
);

String passageAnchor(Place p) => 'p${p.para}-${p.line}';

/// Keep the clip range independent of the share URL. Only public anchors
/// and languages cross the preview API, never note text or character offsets.
Map<String, List<String>>? clipAnchors(
    Place first, String language, Iterable<String> spans) {
  final work = workRegistry.at(first);
  if (work == null || !work.published) return null;
  final ids = <String>{}, languages = <String>{};
  for (final key in spans) {
    final parts = key.split('/');
    final at = Place.parse(parts.first);
    if (!work.contains(at)) break;
    ids.add(passageAnchor(at));
    languages.add(parts.last.isEmpty ? 'pi' : parts.last);
  }
  if (ids.isEmpty) {
    ids.add(passageAnchor(first));
    languages.add(language.isEmpty ? 'pi' : language);
  }
  return {'ids': ids.toList(), 'languages': languages.toList()};
}

class ReadingAddress {
  final WorkRecord work;
  final String? language, edition;
  final Place? from, to;
  final Map<String, String> options;
  const ReadingAddress._(
      this.work, this.language, this.edition, this.from, this.to, this.options);
  static final _anchor = RegExp(r'^p([1-9]\d{0,7})-([1-9]\d{0,5})$');
  static final _language = RegExp(r'^[a-z]{2,3}(-[a-z0-9]{2,8})*$');
  static final _key = RegExp(r'^[a-zA-Z0-9._-]{1,64}$');
  static const _choices = {
    'layout': {'single', 'interleaved', 'split', 'columns'},
    'theme': {'light', 'dark', 'auto'},
    'listen': {'pi', 'en', 'pi,en', 'en,pi'},
  };

  static ReadingAddress? parse(Uri uri, {WorkRegistry? registry}) {
    final catalog = registry ?? workRegistry;
    if (uri.toString().length > 4096) return null;
    final segments = uri.pathSegments.toList();
    if (segments.isNotEmpty && segments.last.isEmpty) segments.removeLast();
    if (segments.length < 2 ||
        segments.first != 'read' ||
        segments.any((s) => s.isEmpty || s.contains('/') || s.contains('%'))) {
      return null;
    }
    WorkRecord? work;
    var index = 1;
    while (work == null && index < segments.length) {
      work = catalog.lookup(segments.sublist(1, ++index).join('/'));
    }
    if (work == null || segments.length > index + 2) return null;
    final lang = segments.elementAtOrNull(index)?.toLowerCase();
    final edition = segments.elementAtOrNull(index + 1)?.toLowerCase();
    if (lang != null && !_language.hasMatch(lang) ||
        edition != null && (lang != 'pi' || !_key.hasMatch(edition))) {
      return null;
    }
    final q = <String, String>{};
    for (final e in uri.queryParametersAll.entries) {
      final k = e.key;
      if (!{
        'from',
        'to',
        'mark',
        'src',
        'sel',
        'primary',
        'secondary',
        'script',
        'widths',
        ..._choices.keys
      }.contains(k)) {
        continue;
      }
      if (e.value.length != 1 || e.value.single.isEmpty) return null;
      final v = e.value.single;
      if (_choices.containsKey(k) && !_choices[k]!.contains(v)) return null;
      q[k] = v;
    }
    for (final v in [q['primary'], q['secondary']]) {
      if (v != null && (!_language.hasMatch(v) || v == 'pi')) return null;
    }
    if (q['secondary'] != null &&
        (q['primary'] == null || q['primary'] == q['secondary'])) {
      return null;
    }
    if (q['script'] != null &&
        !RegExp(r'^[a-zA-Z]{4}$').hasMatch(q['script']!)) {
      return null;
    }
    if (q['widths'] != null) {
      final widths = q['widths']!
          .split(',')
          .map((s) => RegExp(r'^\d+$').hasMatch(s) ? int.tryParse(s) ?? 0 : 0)
          .toList();
      if (widths.length < 2 ||
          widths.length > 3 ||
          widths.any((n) => n <= 0) ||
          widths.reduce((a, b) => a + b) != 100) {
        return null;
      }
    }
    final raw = q['from'] ?? (uri.fragment.isEmpty ? null : uri.fragment);
    Place? parseAnchor(String? s) {
      if (s == null) return null;
      final match = _anchor.firstMatch(s);
      if (match == null) return null;
      final p = Place(work!.book, int.parse(match[1]!), int.parse(match[2]!));
      return work.contains(p) ? p : null;
    }

    final start = parseAnchor(raw), end = parseAnchor(q['to']);
    if (raw != null && start == null ||
        uri.fragment.isNotEmpty && uri.fragment != raw ||
        q.containsKey('to') &&
            (end == null ||
                start == null ||
                end.para < start.para ||
                end.para == start.para && end.line < start.line)) {
      return null;
    }
    if (q['sel'] case final selector?) {
      final parts = selector.split(',');
      if (start == null ||
          end != null ||
          lang != null ||
          q.containsKey('mark') ||
          q.containsKey('src') ||
          parts.length > 32) {
        return null;
      }
      var previous = start;
      for (final (index, piece) in parts.indexed) {
        final fields = piece.split(':');
        if (fields.length != 4 ||
            parseAnchor(fields.first) == null ||
            index == 0 && fields.first != raw ||
            !_language.hasMatch(fields[1]) ||
            !_key.hasMatch(fields.last)) {
          return null;
        }
        final position = parseAnchor(fields.first)!;
        if (position.para < previous.para ||
            position.para == previous.para && position.line < previous.line) {
          return null;
        }
        previous = position;
        final match = RegExp(r'^(\d{1,8})-(\d{1,8})$').firstMatch(fields[2]);
        if (match == null || int.parse(match[1]!) >= int.parse(match[2]!)) {
          return null;
        }
      }
    }
    if (q.containsKey('mark')) {
      final match = RegExp(r'^(\d{1,8})-(\d{1,8})$').firstMatch(q['mark']!);
      if (match == null ||
          start == null ||
          lang == null ||
          q['src'] == null ||
          (end == null || end.key == start.key) &&
              int.parse(match[1]!) >= int.parse(match[2]!)) {
        return null;
      }
    }
    if (q['src'] != null && !_key.hasMatch(q['src']!)) return null;
    return ReadingAddress._(
        work, lang, edition, start, end, Map.unmodifiable(q));
  }

  Uri get uri => Uri(
      path: [
        work.path,
        if (language != null) language!,
        if (edition != null) edition!
      ].join('/'),
      queryParameters: options.isEmpty ? null : options,
      fragment: from == null ? null : passageAnchor(from!));
}
