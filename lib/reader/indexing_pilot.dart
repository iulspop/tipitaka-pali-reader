import 'cloud_corpus.dart';
import 'corpus.dart';
import 'reading_address.dart';

final pilotPaths = [
  for (final work in reviewedWorks)
    if (work.published) work.path
];

Future<Branch?> pilotDocument(CloudCorpus corpus, String path) async {
  final address = ReadingAddress.parse(Uri.parse(path));
  if (address == null || !address.work.published) return null;
  final work = address.work;
  if (address.edition != null &&
      !(address.edition == 'vri' && work.source == 'epitaka-vri')) {
    return null;
  }
  final tree = await corpus.tree(work.book);
  final branch = tree
      .where((b) => b.isLibraryDocument && b.place?.para == work.start)
      .singleOrNull;
  if (branch == null) return null;
  final range = await DocumentRange.resolve(corpus, branch.place!);
  if (range.start != work.start || range.end != work.end) return null;
  return branch;
}

/// Ignore obsolete anchors without ever sending readers into a neighboring work.
Future<Place?> pilotLocation(CloudCorpus corpus, Uri url) async {
  final base = ReadingAddress.parse(Uri.parse(url.path));
  if (base == null ||
      !base.work.published ||
      (base.edition != null &&
          (base.edition != 'vri' || base.work.source != 'epitaka-vri')))
    return null;
  final start = Place(base.work.book, base.work.start);
  final address = ReadingAddress.parse(url);
  if (address == null) return url.hasQuery ? null : start;
  for (final p in [address.from, address.to].whereType<Place>()) {
    final rows = await corpus.read(p, count: 1);
    if (rows.firstOrNull?.place.key != p.key) {
      return url.hasQuery ? null : start;
    }
  }
  return address.from ?? start;
}
