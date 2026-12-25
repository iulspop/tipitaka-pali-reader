// Run after build_web.py --split-guides --defer-literata.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:tipitaka_pali/reader/corpus.dart';

void main() {
  final messenger =
      TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
  test(
      'The outline covers every heading and the first read loads only its guide',
      () async {
    expect(const bool.fromEnvironment('TPR_SPLIT_GUIDES'), isTrue);
    const root = 'build/phase2-guides-literata/assets';
    final requests = <String>[];
    var legacyOnly = false;
    var missingOutline = false;
    messenger.setMockMessageHandler('flutter/assets', (message) async {
      final path = utf8.decode(Uint8List.sublistView(message!));
      requests.add(path);
      if (missingOutline && path == 'guide-outline.json.gz') return null;
      if (legacyOnly && path.startsWith('annya_')) return null;
      final file = File('$root/$path');
      return ByteData.sublistView(await file.readAsBytes());
    });
    addTearDown(() => messenger.setMockMessageHandler('flutter/assets', null));
    final original = jsonDecode(utf8.decode(
            gzip.decode(await File('assets/chanting.json.gz').readAsBytes())))
        as Map;
    final corpus = Corpus(null);
    await corpus.loadChanting();
    expect(corpus.books.keys, original.keys);
    for (final book in original.keys.cast<String>()) {
      final headings = await corpus.tree(book);
      expect(headings.first.label, original[book][1][0][1]);
      expect(
          headings.length,
          (original[book][1] as List)
              .whereType<List>()
              .where((r) => r[0] > 0)
              .length);
      expect(corpus.chantPassages(book), isNull);
    }
    expect(requests, ['guide-outline.json.gz']);
    for (final book in original.keys.cast<String>()) {
      final p = corpus.books[book]!.place!;
      final rows = await corpus.read(p, language: 'en', count: 10000);
      expect(requests.last, '$book.json.gz');
      final lines = original[book][1] as List;
      expect(rows.length, lines.whereType<List>().length);
      for (final row in rows) {
        final line = lines[row.place.para - 1];
        expect(row.pali, line[1]);
        expect(row.translation, line[2]);
      }
      await corpus.fromPage(book, 1);
    }
    expect(requests.length, original.length + 1);

    // The previous worker precached the whole bundle. A browser upgrading
    // offline must still be able to read those same guides.
    legacyOnly = true;
    final restored = Corpus(null);
    await restored.loadChanting();
    final start = restored.books.values.first.place!;
    final results =
        await Future.wait([restored.read(start), restored.read(start)]);
    expect(results.first.first.place.key, start.key);
    expect(results.last.first.place.key, start.key);
    expect(requests.where((p) => p == 'assets/chanting.json.gz'), hasLength(1));
    missingOutline = true;
    final previous = Corpus(null);
    await previous.loadChanting();
    expect(previous.books.keys, original.keys);
    expect(previous.chantPassages(start.book)!.first.place.key, start.key);
  });
}
