// Emit the exact navigation projection used by Flutter after citation repairs.
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/corpus.dart';
import 'package:tipitaka_pali/utils/pali_script_converter.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('export normalized branches and reader document boundaries', () async {
    final manifest =
        jsonDecode(await File('build/content/manifest.json').readAsString());
    final key = manifest['catalog'][0] as String;
    final blob = await File('build/content/$key').readAsBytes();
    expect(sha256.convert(blob).toString(), key);
    final catalog = jsonDecode(utf8.decode(gzip.decode(blob))) as List;
    final c = Corpus(null);
    c.populate(
        (catalog[0] as List).cast<DbRow>(), (catalog[1] as List).cast<DbRow>());
    await c.loadChanting();
    final groups = <String, List<DbRow>>{};
    for (final row in (catalog[2] as List).cast<DbRow>()) {
      (groups[row['book_id'] as String] ??= []).add(row);
    }
    final trees = <String, List<Branch>>{};
    for (final id in c.books.keys) {
      trees[id] = isChantingBook(id)
          ? await c.tree(id)
          : c.branches(id, groups[id] ?? []);
    }
    final reader = _AuditCorpus(trees);
    final rows = <Map<String, Object?>>[];
    for (final tree in trees.values) {
      for (final b in tree) {
        final p = b.place!;
        final range =
            b.isLibraryDocument ? await DocumentRange.resolve(reader, p) : null;
        rows.add({
          'book': p.book,
          'para': p.para,
          'line': p.line,
          'label': b.label,
          'ref': b.ref,
          'kind': b.isDocument
              ? 'document'
              : b.isLibraryDocument
                  ? 'commentary'
                  : b == tree.first
                      ? 'volume'
                      : 'section',
          if (range != null) ...{'start': range.start, 'end': range.end}
        });
      }
    }
    expect(groups.keys.toSet().difference(trees.keys.toSet()), isEmpty);
    await File('build/identity-tree.json').writeAsString(jsonEncode({
      'catalog': key,
      'chanting': sha256
          .convert(await File('assets/chanting.json.gz').readAsBytes())
          .toString(),
      'scripts': listOfScripts.map((s) => s.script.name).toList(),
      'rows': rows
    }));
  }, timeout: const Timeout(Duration(minutes: 3)));
}

class _AuditCorpus extends Corpus {
  final Map<String, List<Branch>> trees;
  _AuditCorpus(this.trees) : super(null);
  @override
  Future<List<Branch>> tree(String id) async => trees[id]!;
}
